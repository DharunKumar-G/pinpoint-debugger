import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type CaseStore,
  type FailureSignature,
  openCaseStore,
  type Trace,
  TraceSchema,
} from '@pinpoint/core';
import { pinpointRecorder } from '@pinpoint/recorder';
import { type Browser, chromium, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type RunningApp, startShopZero } from '../../../demo/shopzero/src/app';
import { makeTester, runUiSteps, type UiTarget, uiTarget } from '../src/index';

const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

let browser: Browser;
let dir: string;
let store: CaseStore;
let app: RunningApp;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
}, 60_000);
afterAll(async () => {
  await browser.close();
}, 60_000);
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pinpoint-ui-'));
  store = openCaseStore(dir);
  const recorder = pinpointRecorder({
    store,
    projectRoot: PROJECT_ROOT,
    appName: 'shopzero',
    testMode: true,
  });
  app = await startShopZero({ testMode: true, port: 0, recorder });
  page = await browser.newPage();
});
afterEach(async () => {
  await page.context().close();
  await app.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

async function onlyCaseTrace(cases: CaseStore): Promise<Trace> {
  const list = await cases.list();
  expect(list).toHaveLength(1);
  return (await cases.get(list[0]?.id ?? '')).read('trace.json', TraceSchema);
}

/** Add the mug, set it to 0, check out, and wait until the page shows the failure. */
async function recordUiSession(): Promise<Trace> {
  await page.goto(`${app.url}/?pinpointSession=ui-1`);
  await page.getByTestId('add-p1').click();
  await page.getByTestId('qty-p1').fill('0');
  await page.getByTestId('qty-p1').dispatchEvent('change');
  await page.getByTestId('checkout-button').click();
  await page.getByTestId('status').filter({ hasText: 'Checkout failed' }).waitFor();
  return onlyCaseTrace(store);
}

describe('UI mode', () => {
  it('records UI steps into the case', async () => {
    const trace = await recordUiSession();
    expect(
      trace.steps.filter((s) => s.kind === 'ui').map((s) => `${s.action} ${s.target ?? s.value}`),
    ).toEqual([
      'goto /',
      'click testid=add-p1',
      'fill testid=qty-p1',
      'click testid=checkout-button',
    ]);
    // UI and HTTP steps interleave in time order: the page load comes first, the checkout last.
    expect(trace.steps[0]).toMatchObject({ kind: 'ui', action: 'goto' });
    expect(trace.steps.at(-1)).toMatchObject({
      kind: 'http',
      method: 'POST',
      path: '/api/checkout',
    });
    expect(trace.sessionId).toBe('ui-1');
  }, 60_000);

  it('replays UI steps: full FAIL, without fill PASS, without add UNRESOLVED', async () => {
    const trace = await recordUiSession();
    const allUiIds = trace.steps.filter((s) => s.kind === 'ui').map((s) => s.id);
    const [, addId, fillId] = allUiIds;
    const withoutFill = allUiIds.filter((id) => id !== fillId);
    const withoutAdd = allUiIds.filter((id) => id !== addId);
    const uiTester = makeTester(trace, uiTarget(app.url, browser), { mode: 'ui', timeoutMs: 5000 });

    expect(await uiTester.test(allUiIds)).toBe('FAIL');
    expect(await uiTester.test(withoutFill)).toBe('PASS');
    expect(await uiTester.test(withoutAdd)).toBe('UNRESOLVED');
    expect(uiTester.runs.at(-1)?.reason).toBe('locator:testid=qty-p1');
    // Replays never record: still the one case from the real session.
    expect(await store.list()).toHaveLength(1);
  }, 120_000);
});

describe('runUiSteps settling', () => {
  it('waits for a request the last step starts before reading the last failure', async () => {
    // The button appears 700 ms after load, so the page has already been "network idle" (500 ms
    // with no request) when the click starts a request that fails 300 ms later. Reading the last
    // failure before that request ends would see nothing.
    let failed = false;
    const page = [
      '<script>setTimeout(() => {',
      '  const button = document.createElement("button");',
      '  button.dataset.testid = "go";',
      '  button.textContent = "go";',
      '  button.onclick = () => fetch("/slow-fail");',
      '  document.body.append(button);',
      '}, 700);</script>',
    ].join('');
    const server = createServer((req, res) => {
      if (req.url === '/slow-fail') {
        setTimeout(() => {
          failed = true;
          res.statusCode = 500;
          res.end();
        }, 300);
        return;
      }
      res.setHeader('content-type', 'text/html');
      res.end(page);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const crash: FailureSignature = { kind: 'http5xx', message: 'slow', frames: [], hash: 'x' };
    const fake: UiTarget = {
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      reset: async () => {},
      lastFailure: async () => (failed ? crash : undefined),
      newPage: async () => (await browser.newContext()).newPage(),
    };
    try {
      const outcome = await runUiSteps(
        [
          { id: 's0001', kind: 'ui', t: 0, action: 'goto', value: '/' },
          { id: 's0002', kind: 'ui', t: 1, action: 'click', target: 'testid=go' },
        ],
        fake,
        { timeoutMs: 5000 },
      );
      expect(outcome).toMatchObject({ completed: true, failure: crash });
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }, 60_000);
});
