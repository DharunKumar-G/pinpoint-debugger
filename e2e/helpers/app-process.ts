import { type ChildProcess, spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const MAIN = join(REPO_ROOT, 'demo', 'shopzero', 'src', 'main.ts');
const URL_LINE = /^ShopZero on (http:\/\/\S+)/;
const START_TIMEOUT_MS = 30_000;

export type ShopZeroProcess = { url: string; stop(): Promise<void> };

/**
 * ShopZero in test mode with the recorder, in its own tsx process (as a user's app would run), on a
 * free port. The working directory is the repo root, so paths are relative to it; cases go to
 * `casesDir`. Coverage needs this: Vitest's module runner does not keep source maps in the
 * scripts V8 sees, so in-process apps can't be mapped back to TypeScript lines.
 */
export async function startShopZeroProcess(opts: {
  casesDir: string;
  fixed?: boolean;
}): Promise<ShopZeroProcess> {
  const args = ['--import', 'tsx', MAIN, '--test-mode', '--record', '--port', '0'];
  args.push('--cases', opts.casesDir, ...(opts.fixed ? ['--fixed'] : []));
  const child = spawn(process.execPath, args, {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stderr: string[] = [];
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => stderr.push(chunk));
  try {
    const url = await firstUrl(child);
    return { url, stop: () => stop(child) };
  } catch (error) {
    await stop(child);
    throw new Error(`ShopZero did not start: ${String(error)}\n${stderr.join('')}`);
  }
}

function firstUrl(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out')), START_TIMEOUT_MS);
    const lines = createInterface({ input: child.stdout as NodeJS.ReadableStream });
    lines.on('line', (line) => {
      const url = URL_LINE.exec(line)?.[1];
      if (url === undefined) return;
      clearTimeout(timer);
      resolve(url);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`exited with code ${code}`));
    });
    child.once('error', reject);
  });
}

function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', () => resolve());
    child.kill();
  });
}
