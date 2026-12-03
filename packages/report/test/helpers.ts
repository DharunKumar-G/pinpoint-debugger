import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const VITEST_CLI = join(REPO_ROOT, 'node_modules', 'vitest', 'vitest.mjs');
const PLAYWRIGHT_CLI = join(REPO_ROOT, 'node_modules', '@playwright', 'test', 'cli.js');

/** process.env without the parent Vitest's own variables, plus PINPOINT_BASE_URL. */
function childEnv(baseUrl: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('VITEST')) env[key] = value;
  }
  env.PINPOINT_BASE_URL = baseUrl;
  return env;
}

/** Runs node with `args` in `cwd` (process.execPath, so it works on Windows); resolves the exit code. */
function runNode(args: string[], cwd: string, baseUrl: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env: childEnv(baseUrl), stdio: 'ignore' });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

/**
 * Runs an exported repro.test.ts with Vitest against `baseUrl` and returns the exit code. The
 * folder must sit inside the repo so the generated file's `import 'vitest'` resolves.
 */
export function runExported(dir: string, baseUrl: string): Promise<number> {
  return runNode([VITEST_CLI, 'run', '--root', dir, 'repro.test.ts'], dir, baseUrl);
}

/** Runs an exported repro.spec.ts with the Playwright test runner against `baseUrl`. */
export function runPlaywright(dir: string, baseUrl: string): Promise<number> {
  return runNode([PLAYWRIGHT_CLI, 'test', 'repro.spec.ts'], dir, baseUrl);
}
