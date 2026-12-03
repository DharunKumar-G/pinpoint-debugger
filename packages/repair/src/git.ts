import { execFile } from 'node:child_process';
import { PinpointError } from '@pinpoint/core';

/** Runs git in `cwd` (optionally feeding `input` on stdin) and returns stdout; throws E_GIT on failure. */
export function runGit(
  cwd: string,
  args: readonly string[],
  opts: { input?: string; code?: string } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      ['-c', 'core.autocrlf=false', ...args],
      { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          reject(
            new PinpointError(
              opts.code ?? 'E_GIT',
              `git ${args[0]} failed: ${(stderr || error.message).trim().slice(0, 1_000)}`,
            ),
          );
          return;
        }
        resolve(stdout);
      },
    );
    if (opts.input !== undefined) child.stdin?.end(opts.input, 'utf8');
  });
}
