import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchApp } from '@pinpoint/repair';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const MAIN = join(REPO_ROOT, 'demo', 'shopzero', 'src', 'main.ts');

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
  const command = ['--import', 'tsx', MAIN, '--test-mode', '--record', '--port', '0'];
  command.push('--cases', opts.casesDir, ...(opts.fixed ? ['--fixed'] : []));
  const app = await launchApp({ command, ready: '^ShopZero on (http://\\S+)' }, REPO_ROOT);
  return { url: app.url, stop: app.stop };
}
