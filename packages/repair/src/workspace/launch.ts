// Starts the app under test from pinpoint.config.json: `node <command...>` in a project (or
// worktree) root, waiting for the ready line that carries its URL.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { PinpointError, type ProjectConfig } from '@pinpoint/core';
import { httpTarget, type Target } from '@pinpoint/replay';

export type RunningAppProcess = { url: string; target: Target; stop(): Promise<void> };

const DEFAULT_START_TIMEOUT_MS = 30_000;

/**
 * Spawns `process.execPath` with the configured arguments ("{tmp}" becomes a fresh scratch folder,
 * removed on stop) and resolves once a stdout line matches `ready`, whose first group is the URL.
 * A process that exits or stays silent past the timeout is killed and E_APP_START is thrown.
 */
export async function launchApp(
  app: ProjectConfig['app'],
  cwd: string,
): Promise<RunningAppProcess> {
  const scratch = await mkdtemp(join(tmpdir(), 'pinpoint-app-'));
  const args = app.command.map((arg) => arg.replaceAll('{tmp}', scratch));
  const child = spawn(process.execPath, args, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const stderr: string[] = [];
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => stderr.push(chunk));
  const stop = async () => {
    await kill(child);
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  try {
    const url = await readyUrl(child, new RegExp(app.ready), app.startTimeoutMs);
    return { url, target: httpTarget(url), stop };
  } catch (error) {
    await stop();
    throw new PinpointError(
      'E_APP_START',
      `the app did not start: ${(error as Error).message}\n${stderr.join('').trim().slice(-2_000)}`,
    );
  }
}

function readyUrl(child: ChildProcess, ready: RegExp, timeoutMs?: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const limit = timeoutMs ?? DEFAULT_START_TIMEOUT_MS;
    const timer = setTimeout(() => reject(new Error(`no ready line in ${limit} ms`)), limit);
    const lines = createInterface({ input: child.stdout as NodeJS.ReadableStream });
    lines.on('line', (line) => {
      const url = ready.exec(line)?.[1];
      if (url === undefined) return;
      clearTimeout(timer);
      resolve(url.replace(/\/+$/, ''));
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`exited with code ${code}`));
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function kill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', () => resolve());
    child.kill();
  });
}
