import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CaseHandle,
  type CaseStore,
  fixedClock,
  openCaseStore,
  seededRng,
} from '@pinpoint/core';
import type { GateFn, ModelProvider } from '@pinpoint/repair';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixCommand } from '../src/commands/fix';
import { main } from '../src/main';

const SIGNATURE = {
  kind: 'exception' as const,
  type: 'TypeError',
  message: 'boom',
  frames: [],
  hash: '0123456789abcdef',
};

function io(cwd: string) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      cwd,
      stdout: { write: (s: string) => out.push(s) },
      stderr: { write: (s: string) => err.push(s) },
    },
  };
}

const provider = (replies: string[]): ModelProvider => {
  let call = 0;
  return {
    id: 'fake',
    model: 'm',
    complete: async () => replies[Math.min(call++, replies.length - 1)] ?? '',
  };
};
const edit = (replace: string) =>
  JSON.stringify({ edits: [{ file: 'src/a.ts', search: 'x', replace }] });
const gates: GateFn = async (edits) => {
  const good = edits[0]?.replace === 'GOOD';
  const diff = `+${edits[0]?.replace}\n`;
  return {
    diff,
    report: {
      patchId: `p-${edits[0]?.replace}`,
      allGreen: good,
      results: [{ gate: 1, name: 'applies and type-checks', pass: good }],
    },
  };
};

describe('pinpoint fix', () => {
  let dir: string;
  let store: CaseStore;
  let handle: CaseHandle;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cli-fix-'));
    store = openCaseStore(join(dir, '.pinpoint'), { clock: fixedClock(0), rng: seededRng(1) });
    handle = await store.create(
      {
        schemaVersion: 1,
        sessionId: 's',
        app: { name: 'a', baseUrl: 'http://127.0.0.1:1' },
        steps: [],
        deps: {},
        failure: SIGNATURE,
      },
      SIGNATURE,
    );
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('prints each candidate with its gate checklist and saves it; exit 0 on an all-green patch', async () => {
    const t = io(dir);
    const code = await fixCommand(
      store,
      handle.id,
      t.io,
      { strategy: 'rsa', N: 2 },
      {
        provider: provider([edit('one'), edit('two'), edit('GOOD')]),
        gates,
      },
    );
    expect(code).toBe(0);
    expect(t.out.join('')).toContain('p-one\tsingle\t1✗');
    expect(t.out.join('')).toContain('p-GOOD\tbest-of-n\t1✓');
    expect(t.out.join('')).toContain('all green: p-GOOD');
    expect(existsSync(join(handle.dir, 'patches', 'p-GOOD.gates.json'))).toBe(true);
  });

  it('E_NO_FIX when nothing goes green', async () => {
    const t = io(dir);
    await expect(
      fixCommand(
        store,
        handle.id,
        t.io,
        { strategy: 'single' },
        { provider: provider([edit('no')]), gates },
      ),
    ).rejects.toMatchObject({ code: 'E_NO_FIX' });
  });

  it('usage errors: --record without --cassette, a bad strategy', async () => {
    const t = io(dir);
    expect(await main(['fix', handle.id, '--record'], t.io)).toBe(2);
    expect(await main(['fix', handle.id, '--strategy', 'magic'], t.io)).toBe(2);
    expect(t.err.join('')).toContain('--record and --replay need --cassette');
  });
});
