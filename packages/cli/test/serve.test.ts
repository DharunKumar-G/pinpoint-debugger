import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { type CaseStore, openCaseStore } from '@pinpoint/core';
import { pinpointRecorder } from '@pinpoint/recorder';
import { patchIdOf } from '@pinpoint/repair/gates';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startShopZero } from '../../../demo/shopzero/src/app';
import { serve } from '../src/commands/serve';
import type { CliIO } from '../src/main';

const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const NEWLINE = String.fromCharCode(10);

type Reply = Record<string, unknown>;
type Server = {
  rpc(request: unknown): Promise<Reply>;
  waitFor(id: unknown): Promise<Reply>;
  send(line: string): void;
  close(): Promise<void>;
};

/** serve() over in-memory streams; replies are matched to requests by id. */
function startServer(cwd: string): Server {
  const input = new PassThrough();
  const output = new PassThrough();
  const io: CliIO = { stdout: { write: () => undefined }, stderr: { write: () => undefined }, cwd };
  const done = serve(input, output, io);
  const waiting = new Map<unknown, (reply: Record<string, unknown>) => void>();
  let buffered = '';
  output.setEncoding('utf8').on('data', (chunk: string) => {
    buffered += chunk;
    let at = buffered.indexOf(NEWLINE);
    while (at !== -1) {
      const reply = JSON.parse(buffered.slice(0, at)) as Record<string, unknown>;
      buffered = buffered.slice(at + 1);
      waiting.get(reply.id)?.(reply);
      waiting.delete(reply.id);
      at = buffered.indexOf(NEWLINE);
    }
  });
  const waitFor = (id: unknown) => new Promise<Reply>((resolve) => waiting.set(id, resolve));
  return {
    rpc(request) {
      const reply = waitFor((request as { id?: unknown }).id ?? null);
      input.write(`${JSON.stringify(request)}${NEWLINE}`);
      return reply;
    },
    waitFor,
    send(line) {
      input.write(`${line}${NEWLINE}`);
    },
    async close() {
      input.end();
      await done;
    },
  };
}

let cwd: string;
let store: CaseStore;
let server: Server;

beforeAll(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'pinpoint-serve-'));
  store = openCaseStore(join(cwd, '.pinpoint'));
  const recorder = pinpointRecorder({
    store,
    projectRoot: PROJECT_ROOT,
    appName: 'shopzero',
    testMode: true,
  });
  const app = await startShopZero({ testMode: true, port: 0, recorder });
  const post = async (path: string, body?: unknown) =>
    (
      await fetch(`${app.url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    ).json();
  const { cartId } = await post('/api/cart');
  await post(`/api/cart/${cartId}/items`, { productId: 'p1', qty: 2 });
  await fetch(`${app.url}/api/cart/${cartId}/items/p1`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ qty: 0 }),
  });
  await post('/api/checkout', { cartId });
  await app.close();
  server = startServer(cwd);
});
afterAll(async () => {
  await server?.close();
  await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
});

describe('pinpoint serve', () => {
  it('answers cases.list', async () => {
    const reply = await server.rpc({ jsonrpc: '2.0', id: 1, method: 'cases.list' });
    expect(reply).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: [expect.objectContaining({ status: 'recorded' })],
    });
  });

  it('answers case.get with the case files there are', async () => {
    const [meta] = await store.list();
    const reply = await server.rpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'case.get',
      params: { id: meta?.id },
    });
    const result = reply.result as Record<string, unknown>;
    expect(result.meta).toMatchObject({ id: meta?.id, status: 'recorded' });
    expect(result.trace).toMatchObject({ steps: expect.any(Array) });
    expect(result).not.toHaveProperty('minimal');
    expect(result).not.toHaveProperty('ranked');
  });

  it('maps PinpointError and unknown methods to JSON-RPC errors', async () => {
    const missing = await server.rpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'case.get',
      params: { id: 'nope' },
    });
    expect(missing).toMatchObject({
      id: 3,
      error: { code: -32000, data: { code: 'E_CASE_NOT_FOUND' } },
    });
    const unknown = await server.rpc({ jsonrpc: '2.0', id: 4, method: 'case.delete' });
    expect(unknown).toMatchObject({ id: 4, error: { code: -32601 } });
    const badParams = await server.rpc({ jsonrpc: '2.0', id: 5, method: 'case.get', params: {} });
    expect(badParams).toMatchObject({ id: 5, error: { code: -32602 } });
  });

  it('answers bad JSON with -32700 and keeps serving', async () => {
    const parseError = server.waitFor(null); // a parse error has no request id to answer
    server.send('{not json');
    expect(await parseError).toMatchObject({ id: null, error: { code: -32700 } });
    const reply = await server.rpc({ jsonrpc: '2.0', id: 6, method: 'cases.list' });
    expect(reply).toMatchObject({ id: 6, result: expect.any(Array) });
  });

  it('runs guards', async () => {
    const repo = startServer(PROJECT_ROOT);
    try {
      const reply = await repo.rpc({
        jsonrpc: '2.0',
        id: 7,
        method: 'guard.run',
        params: { paths: ['demo/shopzero/fixtures/ai-diff/orders.ts'], only: ['api'] },
      });
      expect(reply.result).toEqual([
        expect.objectContaining({ guard: 'api', line: 8 }),
        expect.objectContaining({ guard: 'api', line: 16 }),
      ]);
      const bad = await repo.rpc({
        jsonrpc: '2.0',
        id: 8,
        method: 'guard.run',
        params: { paths: [], only: ['x'] },
      });
      expect(bad).toMatchObject({ error: { code: -32602 } });
    } finally {
      await repo.close();
    }
  }, 60_000);
});

describe('pinpoint serve: verified fixes', () => {
  const ORIGINAL = 'one\ntwo\n';
  const DIFF = [
    'diff --git a/src/a.txt b/src/a.txt',
    '--- a/src/a.txt',
    '+++ b/src/a.txt',
    '@@ -1,2 +1,2 @@',
    ' one',
    '-two',
    '+TWO',
    '',
  ].join(NEWLINE);
  let dir: string;
  let caseId: string;

  async function writePatchFiles(id: string, diff: string, allGreen: boolean) {
    const handle = await openCaseStore(join(dir, '.pinpoint')).get(caseId);
    await handle.write(`patches/${id}.json`, { id, diff, origin: 'rsa', round: 1 });
    await handle.write(`patches/${id}.gates.json`, {
      patchId: id,
      allGreen,
      results: [{ gate: 1, name: 'applies and type-checks', pass: allGreen }],
    });
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'serve-fix-'));
    const store = openCaseStore(join(dir, '.pinpoint'));
    const trace = {
      schemaVersion: 1 as const,
      sessionId: 's',
      app: { name: 'a', baseUrl: 'x' },
      steps: [],
      deps: {},
    };
    caseId = (await store.create(trace)).id;
    await mkdir(join(dir, 'src'), { recursive: true });
    await writeFile(join(dir, 'src', 'a.txt'), ORIGINAL);
    await writePatchFiles(patchIdOf(DIFF), DIFF, true);
    await writePatchFiles('pred', DIFF, false);
    await writePatchFiles('ptampered', DIFF, true);
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('case.patches lists each patch with its gate report', async () => {
    const server = startServer(dir);
    try {
      const reply = await server.rpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'case.patches',
        params: { id: caseId },
      });
      const list = reply.result as { patch: { id: string }; report: { allGreen: boolean } }[];
      expect(list.map((p) => [p.patch.id, p.report.allGreen]).sort()).toEqual(
        [
          [patchIdOf(DIFF), true],
          ['pred', false],
          ['ptampered', true],
        ].sort(),
      );
    } finally {
      await server.close();
    }
  });

  it('patch.apply refuses a red or changed patch, applies an all-green one and marks the case fixed', async () => {
    const server = startServer(dir);
    try {
      const apply = (id: number, patchId: string) =>
        server.rpc({ jsonrpc: '2.0', id, method: 'patch.apply', params: { id: caseId, patchId } });
      expect(await apply(2, 'pred')).toMatchObject({
        error: { data: { code: 'E_PATCH_NOT_GREEN' } },
      });
      expect(await apply(3, 'ptampered')).toMatchObject({
        error: { data: { code: 'E_PATCH_CHANGED' } },
      });
      expect(await readFile(join(dir, 'src', 'a.txt'), 'utf8')).toBe(ORIGINAL);
      const ok = await apply(4, patchIdOf(DIFF));
      expect(ok.result).toEqual({ applied: patchIdOf(DIFF), files: ['src/a.txt'] });
      expect(await readFile(join(dir, 'src', 'a.txt'), 'utf8')).toBe('one\nTWO\n');
      const meta = await (await openCaseStore(join(dir, '.pinpoint')).get(caseId)).meta();
      expect(meta.status).toBe('fixed');
    } finally {
      await server.close();
    }
  });
});
