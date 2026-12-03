import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type CaseStore, openCaseStore } from '@pinpoint/core';
import { pinpointRecorder } from '@pinpoint/recorder';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type RunningApp, startShopZero } from '../../../demo/shopzero/src/app';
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
async function recordPaddedSession(running: RunningApp): Promise<void> {
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${running.url}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-pinpoint-session': 'cli' },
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

  it('rejects unknown commands with usage', async () => {
    expect(await main(['nope'], io)).toBe(2);
    expect(err()).toMatch(/^usage: pinpoint <cases\|show\|shrink\|export>/);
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
});
