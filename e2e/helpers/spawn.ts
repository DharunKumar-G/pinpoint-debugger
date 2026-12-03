import { spawn } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const VITEST_CLI = join(REPO_ROOT, 'node_modules', 'vitest', 'vitest.mjs');
const PLAYWRIGHT_CLI = join(REPO_ROOT, 'node_modules', '@playwright', 'test', 'cli.js');

/** Spawns process.execPath (so it works on Windows) with `args`; resolves the exit code. */
export function runNode(
  args: string[],
  opts: { cwd: string; env: Record<string, string> },
): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: opts.cwd, env: opts.env, stdio: 'ignore' });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

/**
 * Runs an exported regression test against `baseUrl`: repro.test.ts with Vitest, repro.spec.ts
 * with the Playwright test runner. Returns the exit code (0 means the app no longer fails).
 */
export function runExported(file: string, baseUrl: string): Promise<number> {
  const dir = dirname(file);
  const name = basename(file);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('VITEST')) env[key] = value;
  }
  env.PINPOINT_BASE_URL = baseUrl;
  const args = name.endsWith('.spec.ts')
    ? [PLAYWRIGHT_CLI, 'test', name]
    : [VITEST_CLI, 'run', '--root', dir, name];
  return runNode(args, { cwd: dir, env });
}
