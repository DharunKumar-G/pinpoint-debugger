import { systemClock, type UiStep } from '@pinpoint/core';
import type { Browser, Locator, Page } from 'playwright';
import type { RunOptions, RunOutcome } from './http-runner';
import { httpTarget, type Target } from './target';

/** A target that can also open a fresh browser page for each UI run. */
export type UiTarget = Target & { newPage(): Promise<Page> };

const REPLAY_HEADERS = { 'x-pinpoint-replay': '1' };
const CLOCK_START = new Date('2026-01-01T00:00:00Z');
/** How long a step waits for its element before the run counts it as missing. */
const LOCATOR_WAIT_MS = 1500;

/**
 * A UI target over a Playwright browser. Each page gets a fresh context whose requests all carry
 * `x-pinpoint-replay: 1` (so a replay is never recorded) and a clock pinned to 2026-01-01.
 */
export function uiTarget(baseUrl: string, browser: Browser): UiTarget {
  const http = httpTarget(baseUrl);
  return {
    baseUrl: http.baseUrl,
    reset: () => http.reset(),
    lastFailure: () => http.lastFailure(),
    async newPage() {
      const context = await browser.newContext({ extraHTTPHeaders: REPLAY_HEADERS });
      const page = await context.newPage();
      await page.clock.install({ time: CLOCK_START });
      return page;
    },
  };
}

type StepResult = 'ok' | 'missing' | 'timeout';

/**
 * Replays UI steps in a fresh page: goto, click and fill (fill also dispatches `change`, as a user
 * leaving the field would). A step whose element never appears stops the run (`missingLocator`).
 * Waits for the network to go idle before reading the target's last failure.
 */
export async function runUiSteps(
  steps: readonly UiStep[],
  target: UiTarget,
  opts: RunOptions,
): Promise<RunOutcome> {
  const clock = opts.clock ?? systemClock;
  const started = clock.now();
  const elapsed = () => clock.now() - started;
  const page = await target.newPage();
  try {
    for (const step of steps) {
      const result = await perform(page, step, target.baseUrl, opts.timeoutMs);
      if (result === 'timeout') {
        return { completed: false, timedOut: true, statuses: {}, durationMs: elapsed() };
      }
      if (result === 'missing') {
        return {
          completed: false,
          missingLocator: step.target ?? '',
          statuses: {},
          durationMs: elapsed(),
        };
      }
    }
    try {
      await page.waitForLoadState('networkidle', { timeout: opts.timeoutMs });
    } catch (error) {
      if (!isTimeout(error)) throw error;
      return { completed: false, timedOut: true, statuses: {}, durationMs: elapsed() };
    }
    const failure = await target.lastFailure();
    return {
      completed: true,
      statuses: {},
      durationMs: elapsed(),
      ...(failure === undefined ? {} : { failure }),
    };
  } finally {
    await page.context().close();
  }
}

async function perform(
  page: Page,
  step: UiStep,
  baseUrl: string,
  timeoutMs: number,
): Promise<StepResult> {
  try {
    if (step.action === 'goto') {
      await page.goto(`${baseUrl}${step.value ?? '/'}`, { timeout: timeoutMs });
      return 'ok';
    }
    if (step.action === 'press' && step.target === undefined) {
      await page.keyboard.press(step.value ?? '');
      return 'ok';
    }
    const locator = locate(page, step.target ?? '');
    try {
      await locator.waitFor({ state: 'visible', timeout: Math.min(LOCATOR_WAIT_MS, timeoutMs) });
    } catch (error) {
      if (isTimeout(error)) return 'missing';
      throw error;
    }
    if (step.action === 'click') {
      await locator.click({ timeout: timeoutMs });
    } else if (step.action === 'fill') {
      await locator.fill(step.value ?? '', { timeout: timeoutMs });
      await locator.dispatchEvent('change');
    } else {
      await locator.press(step.value ?? '', { timeout: timeoutMs });
    }
    return 'ok';
  } catch (error) {
    if (isTimeout(error)) return 'timeout';
    throw error;
  }
}

/** "testid=x" uses getByTestId; anything else is a Playwright selector. */
function locate(page: Page, target: string): Locator {
  const locator = target.startsWith('testid=')
    ? page.getByTestId(target.slice('testid='.length))
    : page.locator(target);
  return locator.first();
}

function isTimeout(error: unknown): boolean {
  return (error as { name?: unknown } | null)?.name === 'TimeoutError';
}
