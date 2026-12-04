import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type CaseStore, openCaseStore } from '@pinpoint/core';
import { type Browser, chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type RunningApp, startShopZero } from '../../../demo/shopzero/src/app';
import { DEMO_EMAIL, DEMO_PASSWORD } from '../../../demo/shopzero/src/auth';
import { pinpointRecorder, rrwebAssets } from '../src/index';

const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

let dir: string;
let store: CaseStore;
let app: RunningApp;
let browser: Browser;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pinpoint-rrweb-'));
  store = openCaseStore(dir);
  const recorder = pinpointRecorder({
    store,
    projectRoot: PROJECT_ROOT,
    appName: 'shopzero',
    testMode: true,
  });
  app = await startShopZero({ testMode: true, port: 0, recorder });
  browser = await chromium.launch();
}, 60_000);
afterAll(async () => {
  await browser?.close();
  await app?.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}, 60_000);

describe('rrweb capture', () => {
  it('serves the rrweb browser bundle in test mode', async () => {
    const res = await fetch(`${app.url}/__pinpoint/rrweb.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('javascript');
    expect(await res.text()).toContain('rrweb');
    expect(rrwebAssets().css.endsWith('style.css')).toBe(true);
  });

  it('a UI session that crashes leaves rrweb.json next to its trace', async () => {
    const page = await browser.newPage({ baseURL: app.url });
    try {
      await page.goto('/?pinpointSession=rrweb-ui');
      await page.getByTestId('login-email').fill(DEMO_EMAIL);
      await page.getByTestId('login-password').fill(DEMO_PASSWORD);
      await page.getByTestId('login-button').click();
      await expect.poll(() => page.getByTestId('status').textContent()).toContain('Signed in');
      await page.getByTestId('add-p1').click();
      await page.getByTestId('qty-p1').waitFor();
      await page.getByTestId('qty-p1').fill('0');
      await page.getByTestId('qty-p1').dispatchEvent('change');
      await expect
        .poll(() => page.getByTestId('status').textContent())
        .toContain('quantity set to 0');
      await page.getByTestId('checkout-button').click();
      await expect.poll(async () => (await store.list()).length).toBe(1);
    } finally {
      await page.close();
    }
    const [meta] = await store.list();
    const handle = await store.get(meta?.id ?? '');
    const text = await readFile(join(handle.dir, 'rrweb.json'), 'utf8');
    const { events } = JSON.parse(text) as { events: { type: number }[] };
    expect(events.some((event) => event.type === 2)).toBe(true); // full snapshot
    expect(events.some((event) => event.type === 3)).toBe(true); // incremental
    // rrweb.json holds no typed password
    expect(text).not.toContain(DEMO_PASSWORD);
  });
});
