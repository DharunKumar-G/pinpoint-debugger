import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const VITEST_CLI = join(REPO_ROOT, 'node_modules', 'vitest', 'vitest.mjs');

/**
 * Runs an exported test folder with Vitest in a child process (process.execPath, so it works on
 * Windows) against `baseUrl`, and returns the exit code. The folder must sit inside the repo so the
 * generated file's `import 'vitest'` resolves.
 */
export function runExported(dir: string, baseUrl: string): Promise<number> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('VITEST')) env[key] = value;
  }
  env.PINPOINT_BASE_URL = baseUrl;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [VITEST_CLI, 'run', '--root', dir], {
      cwd: dir,
      env,
      stdio: 'ignore',
    });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
}
