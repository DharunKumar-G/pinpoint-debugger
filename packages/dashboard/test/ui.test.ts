import { rm } from 'node:fs/promises';
import type { CaseHandle } from '@pinpoint/core';
import { type Browser, chromium, type Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type Dashboard, startDashboard } from '../src/index';
import { fixtureRoot, RUNS } from './fixture';

let root: string;
let full: CaseHandle;
let bare: CaseHandle;
let dash: Dashboard;
let browser: Browser;
let page: Page;
const errors: string[] = [];

beforeAll(async () => {
  ({ root, full, bare } = await fixtureRoot());
  dash = await startDashboard({ root, port: 0 });
  browser = await chromium.launch();
}, 60_000);
afterAll(async () => {
  await browser?.close();
  await dash?.close();
  await rm(root, { recursive: true, force: true });
}, 60_000);
beforeEach(async () => {
  page = await browser.newPage({ baseURL: dash.url });
  errors.length = 0;
  page.on('pageerror', (error) => errors.push(error.message));
  return () => page.close();
});

describe('dashboard UI', () => {
  it('opens the newest case and filters the case list by ID', async () => {
    await page.goto('/');
    await expect.poll(() => page.locator('[data-case][aria-current="page"]').count()).toBe(1);
    const search = page.getByRole('searchbox', { name: 'Search cases' });
    await search.fill(full.id);
    await expect.poll(() => page.getByTestId('case-link').count()).toBe(1);
    await search.fill('nothing-matches-this');
    expect(await page.getByText('No matching cases').isVisible()).toBe(true);
    await search.fill('');
    await expect.poll(() => page.getByTestId('case-link').count()).toBe(2);
  });

  it('the list shows the fixture cases and opens one', async () => {
    await page.goto('/');
    await expect.poll(() => page.getByTestId('case-link').count()).toBe(2);
    await page.locator(`[data-case="${full.id}"]`).click();
    await expect
      .poll(() => page.getByTestId('failure-message').textContent())
      .toContain('Reduce of empty array');
    expect(errors).toEqual([]);
  });

  it('browses cases on mobile and jumps to the requested evidence', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Browse cases' }).click();
    await page.locator(`[data-case="${full.id}"]`).click();
    await page
      .getByRole('navigation', { name: 'Case evidence' })
      .getByRole('button', { name: 'Suspect lines' })
      .click();
    expect(
      await page.locator('#suspects-title').evaluate((el) => el === document.activeElement),
    ).toBe(true);
    expect(await page.getByRole('searchbox').isVisible()).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });

  it('shows one strip per run; play advances the strip', async () => {
    await page.goto(`/#/cases/${full.id}`);
    await expect.poll(() => page.getByTestId('run-strip').count()).toBe(RUNS.length);
    const current = () => page.getByTestId('run-strip').and(page.locator('[aria-current="step"]'));
    await expect.poll(() => current().getAttribute('data-run')).toBe('r0001');
    await page.getByTestId('shrink-play').click();
    await expect
      .poll(() => current().getAttribute('data-run'), { timeout: 5_000 })
      .not.toBe('r0001');
    await page.getByTestId('shrink-step').click(); // pauses and steps once
    expect(errors).toEqual([]);
  });

  it('the rrweb player mounts an iframe when rrweb.json exists', async () => {
    await page.goto(`/#/cases/${full.id}`);
    await expect
      .poll(() => page.locator('[data-testid="replay"] iframe').count())
      .toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  it('shows "no recording" otherwise', async () => {
    await page.goto(`/#/cases/${bare.id}`);
    await expect.poll(() => page.getByTestId('replay').textContent()).toContain('No recording');
    expect(await page.locator('[data-testid="replay"] iframe').count()).toBe(0);
  });
});
