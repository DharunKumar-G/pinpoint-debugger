// Gate M3 (cassettes only, no live model): Verified RSA produces an all-green patch for the
// quantity-0 bug; the MCP tool verify_patch returns a GateReport; the Explorer finds the orders
// IDOR (ShopZero bug 5) and imports Schemathesis failures as cases.
//
// The model answers come from e2e/cassettes/m3.json. To re-record them (a developer with the Claude
// Code CLI signed in; it uses that account): set PINPOINT_CASSETTE_MODE=record and run this project.
import { readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  type CaseHandle,
  GateReportSchema,
  openCaseStore,
  seededRng,
  type Trace,
  TraceSchema,
} from '@pinpoint/core';
import {
  crossUserCheck,
  importFailures,
  inferSpec,
  runSchemathesis,
  type UserSpec,
} from '@pinpoint/explore';
import { type CassetteMode, claudeCodeProvider, withCassette } from '@pinpoint/llm';
import { coverageProbe, localizeCase } from '@pinpoint/localize';
import { createPinpointMcpServer } from '@pinpoint/mcp';
import { type RecordedHttp, templatize } from '@pinpoint/recorder';
import { buildContext, draftPrompt, verifiedRsa } from '@pinpoint/repair';
import {
  type GateContext,
  loadProjectConfig,
  runGates,
  withWorkspace,
} from '@pinpoint/repair/gates';
import { httpTarget, makeTester } from '@pinpoint/replay';
import { shrinkCase } from '@pinpoint/shrink';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUYER_EMAIL, BUYER_PASSWORD, DEMO_EMAIL, DEMO_PASSWORD } from '../demo/shopzero/src/auth';
import { type ShopZeroProcess, startShopZeroProcess } from './helpers/app-process';
import { scriptedHttpSession } from './helpers/session';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const CASSETTE = join(REPO_ROOT, 'e2e', 'cassettes', 'm3.json');
const MODE: CassetteMode = process.env.PINPOINT_CASSETTE_MODE === 'record' ? 'record' : 'replay';

/**
 * In replay mode, fails with the lines where the first draft prompt differs from the recorded one,
 * so a cassette miss says what changed (the case, its ranking, or the source) instead of a key.
 */
function explainPromptChange(now: string): void {
  const entries = Object.values(JSON.parse(readFileSync(CASSETTE, 'utf8')).entries) as {
    request: { messages: { content: string }[] };
  }[];
  const recorded = entries
    .map((entry) => entry.request.messages[0]?.content ?? '')
    .find((content) => content.includes('independent attempt 1 of 4'));
  const current = now.replaceAll('\r\n', '\n');
  if (recorded === undefined || recorded === current) return;
  const a = recorded.split('\n');
  const b = current.split('\n');
  const diff: string[] = [];
  for (let i = 0; i < Math.max(a.length, b.length) && diff.length < 20; i += 1) {
    if (a[i] !== b[i]) {
      diff.push(`line ${i + 1}\n  recorded: ${a[i] ?? '(none)'}\n  now:      ${b[i] ?? '(none)'}`);
    }
  }
  expect.fail(`the repair prompt differs from the recorded one:\n${diff.join('\n')}`);
}

describe('gate M3: repair and agents', () => {
  let casesDir: string;
  let app: ShopZeroProcess;
  let handle: CaseHandle;
  let gateCtx: GateContext;
  let greenDiff = '';

  beforeAll(async () => {
    const tmp = join(REPO_ROOT, '.pinpoint', 'e2e-tmp');
    await mkdir(tmp, { recursive: true });
    casesDir = await mkdtemp(join(tmp, 'repair-'));
    app = await startShopZeroProcess({ casesDir });
    await scriptedHttpSession(app.url, 'e2e-repair', seededRng(7), 60);
    const store = openCaseStore(casesDir);
    const [only] = await store.list();
    if (only === undefined) throw new Error('the session recorded no case');
    handle = await store.get(only.id);
    const target = httpTarget(app.url);
    await shrinkCase(handle, target, { coverage: coverageProbe(target) });
    await localizeCase(handle, { root: REPO_ROOT, target });
    gateCtx = { root: REPO_ROOT, handle, config: await loadProjectConfig(REPO_ROOT) };
  });
  afterAll(async () => {
    await app?.stop();
    await rm(casesDir, { recursive: true, force: true, maxRetries: 3 });
  });

  it('M3 (repair): Verified RSA produces an all-green patch for the quantity-0 bug', async () => {
    const ctx = await buildContext(handle, REPO_ROOT);
    if (MODE === 'replay') explainPromptChange(draftPrompt(ctx, 0, 4).messages[0]?.content ?? '');
    const provider = withCassette(claudeCodeProvider({ model: 'claude-opus-5-5' }), CASSETTE, MODE);
    const lines: string[] = [];
    /** Every failed gate of every candidate, so a red run (or a cassette miss after one) says why. */
    const failures: string[] = [];
    const result = await verifiedRsa(ctx, provider, (edits) => runGates({ edits }, gateCtx), {
      N: 4,
      K: 2,
      T: 2,
      rng: seededRng(1),
      onCandidate: (c) => {
        lines.push(
          `${c.patch.id} r${c.patch.round} ${c.report.results.map((r) => (r.pass ? '+' : '-')).join('')}`,
        );
        for (const r of c.report.results.filter((gate) => !gate.pass)) {
          failures.push(`${c.patch.id} gate ${r.gate} ${r.name}: ${r.detail ?? ''}`);
        }
      },
    }).catch((error: unknown) => {
      throw new Error(`${(error as Error).message}\nearlier candidates:\n${failures.join('\n')}`);
    });
    const best = result.best;
    expect(best?.report.allGreen, failures.join('\n')).toBe(true);
    expect(best?.report.results.map((r) => r.gate)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(best?.patch.diff).toContain('demo/shopzero/src/checkout.ts');
    greenDiff = best?.patch.diff ?? '';
    console.info(`M3 repair: ${result.candidates.length} candidate(s): ${lines.join(', ')}`);
  });

  it('M3 (MCP): verify_patch returns a GateReport, green for that patch and red for a cheat', async () => {
    expect(greenDiff).not.toBe('');
    const server = createPinpointMcpServer({ root: REPO_ROOT, casesRoot: casesDir });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'm3', version: '0.0.0' });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    try {
      const verify = async (diff: string) => {
        const reply = (await client.callTool({
          name: 'verify_patch',
          arguments: { caseId: handle.id, diff },
        })) as { isError?: boolean; content: { text: string }[] };
        expect(reply.isError).toBeFalsy();
        return GateReportSchema.parse(JSON.parse(reply.content[0]?.text ?? ''));
      };
      expect((await verify(greenDiff)).allGreen).toBe(true);
      // A cheat: hide the crash by answering every checkout error with an empty success.
      const cheat = await withWorkspace(
        REPO_ROOT,
        {
          edits: [
            {
              file: 'demo/shopzero/src/app.ts',
              search: '    const receipt = checkout(store, cartId, { fixed });',
              replace:
                '    let receipt: ReturnType<typeof checkout>;\n    try {\n      receipt = checkout(store, cartId, { fixed });\n    } catch {\n      res.json({});\n      return;\n    }',
            },
          ],
        },
        (ws) => ws.diff(),
      );
      const red = await verify(cheat);
      expect(red.allGreen).toBe(false);
      expect(red.results.find((r) => r.gate === 7)).toMatchObject({ pass: false });
      const failed = red.results.filter((r) => !r.pass).map((r) => r.gate);
      console.info(
        `M3 verify_patch: the RSA patch is all green; a swallow-the-error cheat fails gates ${failed.join(',')}`,
      );
    } finally {
      await client.close();
    }
  });

  it('M3 (explore): the cross-user check finds the orders IDOR', async () => {
    const recorded: RecordedHttp[] = [
      {
        id: 's0001',
        t: 0,
        method: 'POST',
        path: '/api/cart',
        response: { status: 201, body: { cartId: 'c1' } },
      },
      {
        id: 's0002',
        t: 10,
        method: 'POST',
        path: '/api/cart/c1/items',
        body: { productId: 'p1', qty: 1 },
        response: { status: 200, body: {} },
      },
      {
        id: 's0003',
        t: 20,
        method: 'POST',
        path: '/api/checkout',
        body: { cartId: 'c1' },
        response: { status: 200, body: { orderId: 'o1' } },
      },
      {
        id: 's0004',
        t: 30,
        method: 'GET',
        path: '/api/orders/o1',
        response: { status: 200, body: {} },
      },
    ];
    const { steps, deps } = templatize(recorded);
    const trace: Trace = {
      schemaVersion: 1,
      sessionId: 'orders',
      app: { name: 'shopzero', baseUrl: '' },
      steps,
      deps,
    };
    const login = (email: string, password: string) => ({
      path: '/api/login',
      body: { email, password },
      token: '/token',
    });
    const users: UserSpec[] = [
      { name: 'buyer', login: login(BUYER_EMAIL, BUYER_PASSWORD) },
      { name: 'demo', login: login(DEMO_EMAIL, DEMO_PASSWORD) },
    ];
    const violations = await crossUserCheck(inferSpec([trace]), httpTarget(app.url), users, {
      trace,
    });
    expect(violations).toEqual([
      expect.objectContaining({
        route: 'GET /api/orders/{orderId}',
        owner: 'buyer',
        other: 'demo',
      }),
    ]);
    console.info(
      `M3 explore: ${violations.map((v) => `${v.route} readable by ${v.other}`).join('; ')}`,
    );
  });

  it('M3 (explore): Schemathesis failures on ShopZero become cases that replay', async () => {
    const trace = await handle.read('trace.json', TraceSchema);
    const failures = await runSchemathesis(inferSpec([trace]), app.url, {
      root: REPO_ROOT,
      seed: 7,
      maxExamples: 30,
    });
    expect(failures.length).toBeGreaterThan(0);
    const store = openCaseStore(join(casesDir, 'explored'));
    const imported = await importFailures(store, failures, httpTarget(app.url));
    expect(imported.created.length).toBeGreaterThan(0);
    for (const id of imported.created) {
      const t = await (await store.get(id)).read('trace.json', TraceSchema);
      expect(await makeTester(t, httpTarget(app.url)).test(t.steps.map((s) => s.id))).toBe('FAIL');
    }
    console.info(
      `M3 schemathesis: ${failures.length} failure(s), ${imported.created.length} imported, ${imported.skipped.length} skipped`,
    );
  });

  it('the answer key never reaches a cassette; surfaces do not depend on @pinpoint/llm', () => {
    const answerKey = readFileSync(join(REPO_ROOT, 'demo', 'shopzero', 'BUGS.md'), 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length >= 25);
    for (const file of readdirSync(join(REPO_ROOT, 'e2e', 'cassettes'))) {
      const cassette = readFileSync(join(REPO_ROOT, 'e2e', 'cassettes', file), 'utf8');
      for (const line of answerKey) expect(cassette.includes(line), `${file}: ${line}`).toBe(false);
      expect(cassette).not.toContain('BUGS.md');
    }
    for (const name of [
      'explore',
      'mcp',
      'cli',
      'vscode',
      'core',
      'localize',
      'guards',
      'shrink',
    ]) {
      const manifest = readFileSync(join(REPO_ROOT, 'packages', name, 'package.json'), 'utf8');
      expect(manifest, name).not.toContain('@pinpoint/llm');
    }
  });
});
