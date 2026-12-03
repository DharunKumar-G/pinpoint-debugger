import { type GateReport, seededRng } from '@pinpoint/core';
import type { ModelProvider, ModelRequest } from '@pinpoint/llm';
import { describe, expect, it } from 'vitest';
import {
  type Edit,
  type GateFn,
  mergePrompt,
  parseEdits,
  type RepairContext,
  repairLadder,
  verifiedRsa,
} from '../src/index';

const CTX: RepairContext = {
  caseId: 'c-1',
  signature: {
    kind: 'exception',
    type: 'TypeError',
    message: 'Reduce of empty array with no initial value',
    frames: ['src/checkout.ts:checkout'],
    route: 'POST /api/checkout',
    hash: '0123456789abcdef',
  },
  recipe: [],
  suspects: [
    { file: 'src/checkout.ts', line: 3, fn: 'checkout', snippet: 'const x = xs.reduce(f);' },
  ],
  findings: [],
};

/** A reply proposing one edit whose replacement text is `tag`. */
const reply = (tag: string) =>
  JSON.stringify({ edits: [{ file: 'src/checkout.ts', search: 'xs.reduce(f)', replace: tag }] });

/** Answers from `script` in call order (the last answer repeats); records every request. */
function scripted(script: string[]): ModelProvider & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  return {
    id: 'fake',
    model: 'm',
    requests,
    async complete(req) {
      requests.push(req);
      return script[Math.min(requests.length - 1, script.length - 1)] ?? '';
    },
  };
}

/** Green only for edits whose replacement says GOOD; gate 2 fails otherwise with a detail. */
const gates: GateFn = async (edits: readonly Edit[]) => {
  const good = edits.some((edit) => edit.replace.includes('GOOD'));
  const diff = `diff ${edits.map((e) => e.replace).join(',')}\n`;
  const report: GateReport = {
    patchId: `p${Buffer.from(diff).toString('hex').slice(0, 8)}`,
    allGreen: good,
    results: [
      { gate: 1, name: 'applies and type-checks', pass: true },
      {
        gate: 2,
        name: 'minimal recipe passes',
        pass: good,
        ...(good ? {} : { detail: `FAIL: still crashes with ${edits[0]?.replace}` }),
      },
    ],
  };
  return { diff, report };
};

describe('parseEdits', () => {
  it('parseEdits: fenced JSON, prose around it, and bad replies with reasons', () => {
    expect(parseEdits(`Here you go:\n\`\`\`json\n${reply('a')}\n\`\`\`\nDone.`)).toEqual([
      { file: 'src/checkout.ts', search: 'xs.reduce(f)', replace: 'a' },
    ]);
    expect(() => parseEdits('I cannot help with that.')).toThrow(
      expect.objectContaining({ code: 'E_REPLY_NOT_JSON' }),
    );
    expect(() => parseEdits('{"fix": "x"}')).toThrow(
      expect.objectContaining({ code: 'E_REPLY_SHAPE' }),
    );
    for (const file of ['../escape.ts', '/etc/passwd', 'C:/x.ts', 'demo/shopzero/BUGS.md']) {
      expect(() =>
        parseEdits(JSON.stringify({ edits: [{ file, search: 'a', replace: 'b' }] })),
      ).toThrow(expect.objectContaining({ code: 'E_EDIT_PATH' }));
    }
  });
});

describe('verifiedRsa', () => {
  it('makes N + N*T calls when nothing goes green, merging K parents sampled with the seeded Rng', async () => {
    const provider = scripted(['x', reply('b1'), reply('b2'), reply('b3')]);
    const result = await verifiedRsa(CTX, provider, gates, { N: 3, K: 2, T: 2, rng: seededRng(7) });
    expect(provider.requests).toHaveLength(3 + 3 * 2);
    expect(result.best?.report.allGreen ?? false).toBe(false);
    const merged = result.candidates.filter((c) => (c.patch.round ?? 0) > 0);
    expect(merged).toHaveLength(6);
    for (const candidate of merged) expect(candidate.patch.parents).toHaveLength(2);
    // The first reply was not JSON: it is a gate-1 failure, not a crash.
    expect(result.candidates[0]?.report.results[0]).toMatchObject({
      gate: 1,
      pass: false,
      detail: expect.stringContaining('E_REPLY_NOT_JSON'),
    });
    const again = await verifiedRsa(
      CTX,
      scripted(['x', reply('b1'), reply('b2'), reply('b3')]),
      gates,
      {
        N: 3,
        K: 2,
        T: 2,
        rng: seededRng(7),
      },
    );
    expect(again.candidates.map((c) => c.patch.parents)).toEqual(
      result.candidates.map((c) => c.patch.parents),
    );
  });

  it('stops at the first all-green patch', async () => {
    const provider = scripted([reply('b1'), reply('b2'), reply('b3'), reply('b4'), reply('GOOD')]);
    const result = await verifiedRsa(CTX, provider, gates, { N: 3, K: 2, T: 3, rng: seededRng(1) });
    expect(provider.requests).toHaveLength(5);
    expect(result.best).toMatchObject({
      patch: { origin: 'rsa', round: 1 },
      report: { allGreen: true },
    });
  });

  it("the merge prompt contains the parents' gate failures", () => {
    const report: GateReport = {
      patchId: 'p1',
      allGreen: false,
      results: [
        { gate: 4, name: 'passing runs unchanged', pass: false, detail: 'run r0003: body differs' },
      ],
    };
    const prompt = mergePrompt(CTX, [
      { patch: { id: 'p1', diff: '--- a\n+++ b\n', origin: 'single' }, report },
    ]);
    const text = prompt.messages.map((m) => m.content).join('\n');
    expect(text).toContain('run r0003: body differs');
    expect(text).toContain('--- a');
    expect(prompt.system).toContain('"edits"');
  });
});

describe('repairLadder', () => {
  it('escalates single -> best of N -> Verified RSA and records where each patch came from', async () => {
    const provider = scripted([reply('s'), reply('n1'), reply('n2'), reply('GOOD')]);
    const seen: string[] = [];
    const result = await repairLadder(CTX, provider, gates, {
      strategy: 'rsa',
      N: 2,
      K: 2,
      T: 2,
      rng: seededRng(3),
      onCandidate: (c) => {
        seen.push(`${c.patch.origin}${c.patch.round === undefined ? '' : `:${c.patch.round}`}`);
      },
    });
    expect(seen).toEqual(['single', 'best-of-n', 'best-of-n', 'rsa:1']);
    expect(result.best?.report.allGreen).toBe(true);
    expect(result.best?.patch.parents).toHaveLength(2);
  });

  it('stops after the single shot when the strategy is single', async () => {
    const provider = scripted([reply('s')]);
    const result = await repairLadder(CTX, provider, gates, {
      strategy: 'single',
      N: 4,
      K: 2,
      T: 2,
      rng: seededRng(1),
    });
    expect(provider.requests).toHaveLength(1);
    expect(result.candidates).toHaveLength(1);
  });
});
