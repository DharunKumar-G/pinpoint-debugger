// Gate M1: a long recorded session (HTTP, then UI) shrinks to at most 5 steps, and the exported
// regression test fails on the buggy ShopZero and passes on the fixed one.
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type CaseHandle, type CaseStore, openCaseStore, seededRng } from '@pinpoint/core';
import { type RunningApp, startShopZero } from '@pinpoint/demo-shopzero';
import { pinpointRecorder } from '@pinpoint/recorder';
import { httpTarget, uiTarget } from '@pinpoint/replay';
import { writeRepro } from '@pinpoint/report';
import { shrinkCase } from '@pinpoint/shrink';
import { type Browser, chromium } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { scriptedHttpSession, scriptedUiSession } from './helpers/session';
import { runExported } from './helpers/spawn';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

let browser: Browser;
let root: string;
let store: CaseStore;
let app: RunningApp;
let buggy: RunningApp;
let fixed: RunningApp;

beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
});

// A fresh store (inside the repo, so exported tests resolve vitest and @playwright/test) and a fresh
// ShopZero with the recorder per test; `buggy` and `fixed` run without the recorder.
beforeEach(async () => {
  const tmp = join(REPO_ROOT, '.pinpoint', 'e2e-tmp');
  await mkdir(tmp, { recursive: true });
  root = await mkdtemp(join(tmp, 'spine-'));
  store = openCaseStore(root);
  const recorder = pinpointRecorder({
    store,
    projectRoot: REPO_ROOT,
    appName: 'shopzero',
    testMode: true,
  });
  app = await startShopZero({ testMode: true, port: 0, recorder });
  buggy = await startShopZero({ testMode: true, port: 0 });
  fixed = await startShopZero({ testMode: true, fixed: true, port: 0 });
});
afterEach(async () => {
  await Promise.all([app, buggy, fixed].map((running) => running.close()));
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

async function onlyCase(cases: CaseStore): Promise<CaseHandle> {
  const list = await cases.list();
  expect(list).toHaveLength(1);
  return cases.get(list[0]?.id ?? '');
}

describe('gate M1: spine', () => {
  it('M1 (HTTP): a 60-request session shrinks to a short, working regression test', async () => {
    const requests = await scriptedHttpSession(app.url, 'e2e-http', seededRng(7), 60);
    expect(requests).toBeGreaterThanOrEqual(60);
    const handle = await onlyCase(store);
    const result = await shrinkCase(handle, httpTarget(app.url));
    expect(result.recipe.steps.length).toBeLessThanOrEqual(5);
    expect(result.recipe.steps.some((s) => s.kind === 'http' && s.method === 'PATCH')).toBe(true);
    expect(result.recipe.steps.at(-1)).toMatchObject({ method: 'POST', path: '/api/checkout' });
    const file = await writeRepro(handle, 'http');
    expect(await runExported(file, buggy.url)).not.toBe(0);
    expect(await runExported(file, fixed.url)).toBe(0);
    console.info(
      `M1 http: ${requests} requests -> ${result.recipe.steps.length} steps in ${result.replays} replays`,
    );
  });

  it('M1 (UI): a 60-action session shrinks to a short Playwright test', async () => {
    const page = await browser.newPage({ baseURL: app.url });
    try {
      const actions = await scriptedUiSession(page, seededRng(11), 60);
      expect(actions).toBeGreaterThanOrEqual(60);
      const handle = await onlyCase(store);
      const result = await shrinkCase(handle, uiTarget(app.url, browser), { mode: 'ui' });
      const ui = result.recipe.steps.filter((s) => s.kind === 'ui');
      expect(ui.length).toBeLessThanOrEqual(5);
      expect(ui.some((s) => s.action === 'fill' && s.value === '0')).toBe(true);
      expect(ui.at(-1)?.target).toBe('testid=checkout-button');
      const file = await writeRepro(handle, 'playwright');
      expect(await runExported(file, buggy.url)).not.toBe(0);
      expect(await runExported(file, fixed.url)).toBe(0);
      console.info(`M1 ui: ${actions} actions -> ${ui.length} steps in ${result.replays} replays`);
    } finally {
      await page.context().close();
    }
  });
});
