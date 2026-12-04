import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type CaseStore, openCaseStore } from '@pinpoint/core';
import { pinpointRecorder } from '@pinpoint/recorder';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type RunningApp, startShopZero } from '../../../demo/shopzero/src/app';
import { startShopZeroProcess } from '../../../e2e/helpers/app-process';
import { type CliIO, main } from '../src/main';

const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

let cwd: string;
let store: CaseStore;
let app: RunningApp;
let id: string;
let stdout = '';
let stderr = '';
const out = () => stdout;
const err = () => stderr;
let io: CliIO;

/** The 13-request session from Task 7: padding, a first cart, then the failing quantity-0 cart. */
async function recordPaddedSession(running: { url: string }, session = 'cli'): Promise<void> {
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${running.url}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-pinpoint-session': session },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return res.json();
  };
  for (let i = 0; i < 3; i += 1) await send('GET', '/api/products');
  const first = (await send('POST', '/api/cart')).cartId;
  await send('POST', `/api/cart/${first}/items`, { productId: 'p2', qty: 1 });
  await send('POST', `/api/cart/${first}/items`, { productId: 'p3', qty: 2 });
  await send('PATCH', `/api/cart/${first}/items/p2`, { qty: 3 });
  const second = (await send('POST', '/api/cart')).cartId;
  await send('POST', `/api/cart/${second}/items`, { productId: 'p1', qty: 2 });
  await send('PATCH', `/api/cart/${second}/items/p1`, { qty: 0 });
  for (let i = 0; i < 2; i += 1) await send('GET', '/api/products');
  await send('POST', '/api/checkout', { cartId: second });
}

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'pinpoint-cli-'));
  store = openCaseStore(join(cwd, '.pinpoint'));
  const recorder = pinpointRecorder({
    store,
    projectRoot: PROJECT_ROOT,
    appName: 'shopzero',
    testMode: true,
  });
  app = await startShopZero({ testMode: true, port: 0, recorder });
  await recordPaddedSession(app);
  id = (await store.list())[0]?.id ?? '';
  stdout = '';
  stderr = '';
  io = {
    stdout: {
      write: (s) => {
        stdout += s;
      },
    },
    stderr: {
      write: (s) => {
        stderr += s;
      },
    },
    cwd,
  };
});
afterEach(async () => {
  await app.close();
  await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
});

describe('pinpoint CLI', () => {
  it('lists cases', async () => {
    expect(await main(['cases'], io)).toBe(0);
    const [header, row] = out().trim().split('\n');
    expect(header).toBe('ID\tSTATUS\tSTEPS\tSIGNATURE');
    expect(row).toMatch(
      /^c-\S+\trecorded\t13\tTypeError: Reduce of empty array with no initial value$/,
    );
  });

  it('shows a case', async () => {
    expect(await main(['show', id], io)).toBe(0);
    expect(out().trim().split('\n')).toEqual([
      `id: ${id}`,
      'status: recorded',
      'steps: 13',
      'signature: TypeError: Reduce of empty array with no initial value',
      'frames: demo/shopzero/src/checkout.ts:checkout, demo/shopzero/src/app.ts:<anonymous>',
    ]);
  });

  it('shrinks a case', async () => {
    expect(await main(['shrink', id, '--base-url', app.url], io)).toBe(0);
    expect(out()).toMatch(/^shrunk c-\S+: 4 steps \(from 13\) in \d+ replays$/m);
  });

  it('exports a regression test', async () => {
    expect(await main(['export', id], io)).toBe(0);
    expect(out().trim()).toMatch(/repro\.test\.ts$/);
  });

  it('prints --help to stdout successfully', async () => {
    expect(await main(['--help'], io)).toBe(0);
    expect(out()).toMatch(/^usage: pinpoint/);
    expect(err()).toBe('');
  });

  it('rejects unknown commands with usage', async () => {
    expect(await main(['nope'], io)).toBe(2);
    expect(err()).toMatch(
      /^usage: pinpoint <cases\|show\|shrink\|export\|localize\|guard\|serve\|fix\|mcp\|explore\|bisect\|dashboard>/,
    );
  });

  it('rejects shrink without --base-url as a usage error', async () => {
    expect(await main(['shrink', id], io)).toBe(2);
    expect(err()).toMatch(/^usage: pinpoint/);
    expect(err()).toContain('--base-url');
  });

  it('reports unknown cases', async () => {
    expect(await main(['show', 'missing'], io)).toBe(1);
    expect(err()).toContain('E_CASE_NOT_FOUND');
  });

  it('rejects an unknown --mode as a usage error', async () => {
    expect(await main(['shrink', id, '--base-url', app.url, '--mode', 'browser'], io)).toBe(2);
    expect(err()).toContain('--mode must be http or ui');
  });

  it('localize prints the faulty function first', async () => {
    const proc = await startShopZeroProcess({ casesDir: join(cwd, '.pinpoint') });
    try {
      await recordPaddedSession(proc, 'cli-process');
      const recorded = (await store.list()).find((meta) => meta.sessionId === 'cli-process');
      const args = ['localize', recorded?.id ?? '', '--base-url', proc.url, '--root', PROJECT_ROOT];
      expect(await main(args, io)).toBe(0);
    } finally {
      await proc.stop();
    }
    const lines = out().trim().split(String.fromCharCode(10));
    expect(lines[0]).toBe('RANK\tSCORE\tLINE\tFUNCTION\tWHY');
    expect(lines[1]).toMatch(/^1\t[0-9.]+\tdemo\/shopzero\/src\/checkout\.ts:[0-9]+\tcheckout\t/);
    expect(lines).toHaveLength(6);
  }, 120_000);

  it('guard prints the login regex finding', async () => {
    const repo = { ...io, cwd: PROJECT_ROOT };
    expect(await main(['guard', 'demo/shopzero/src', '--only', 'redos'], repo)).toBe(0);
    expect(out().trim().split(String.fromCharCode(10))).toEqual([
      expect.stringMatching(
        /^high\tredos\tdemo\/shopzero\/src\/auth\.ts:[0-9]+\t\/\^\(\[a-zA-Z0-9_\.-\]\+\)\+@/,
      ),
    ]);
  }, 60_000);

  it('guard reads files and folders, and api findings stay on one line', async () => {
    const repo = { ...io, cwd: PROJECT_ROOT };
    const args = ['guard', 'demo/shopzero/fixtures/ai-diff/orders.ts', '--only', 'api'];
    expect(await main(args, repo)).toBe(0);
    const lines = out().trim().split(String.fromCharCode(10));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(
      /^high\tapi\tdemo\/shopzero\/fixtures\/ai-diff\/orders\.ts:8\t.*caseSensitive/,
    );
  }, 60_000);

  it('guard --only crypto,secret prints the Math.random reset token', async () => {
    const repo = { ...io, cwd: PROJECT_ROOT };
    expect(await main(['guard', 'demo/shopzero/src', '--only', 'crypto,secret'], repo)).toBe(0);
    expect(out().trim().split(String.fromCharCode(10))).toEqual([
      expect.stringMatching(/^high\tcrypto\tdemo\/shopzero\/src\/account\.ts:[0-9]+\tMath\.random/),
    ]);
  }, 60_000);

  it('rejects an unknown --only value as a usage error', async () => {
    expect(await main(['guard', 'src', '--only', 'redos,chaos'], io)).toBe(2);
    expect(err()).toContain('--only');
  });
});
