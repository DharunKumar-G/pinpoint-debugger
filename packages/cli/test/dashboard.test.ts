import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dashboardCommand } from '../src/commands/dashboard';
import { main } from '../src/main';

let dir: string;
const out: string[] = [];
const err: string[] = [];
const io = () => ({
  cwd: dir,
  stdout: { write: (s: string) => out.push(s) },
  stderr: { write: (s: string) => err.push(s) },
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pinpoint-cli-dashboard-'));
  out.length = 0;
  err.length = 0;
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('pinpoint dashboard', () => {
  it('prints a 127.0.0.1 URL that serves the case list, then stops', async () => {
    let stop = () => {};
    const until = new Promise<void>((resolve) => {
      stop = resolve;
    });
    const running = dashboardCommand(io(), { port: 0, until });
    await expect.poll(() => out.join('')).toMatch(/http:\/\/127\.0\.0\.1:\d+/);
    const url = /http:\/\/127\.0\.0\.1:\d+/.exec(out.join(''))?.[0] ?? '';
    const res = await fetch(`${url}/api/cases`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
    stop();
    expect(await running).toBe(0);
  });

  it('rejects a bad port as a usage error', async () => {
    expect(await main(['dashboard', '--port', 'x'], io())).toBe(2);
    expect(err.join('')).toContain('--port must be a whole number');
  });
});
