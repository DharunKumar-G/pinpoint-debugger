import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main } from '../src/main';

describe('pinpoint explore', () => {
  let dir: string;
  const err: string[] = [];
  const io = () => ({
    cwd: dir,
    stdout: { write: () => undefined },
    stderr: { write: (s: string) => err.push(s) },
  });
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cli-explore-'));
    err.length = 0;
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('needs --base-url, and a spec or recorded cases to infer one from', async () => {
    expect(await main(['explore'], io())).toBe(2);
    expect(err.join('')).toContain('explore needs --base-url');
    err.length = 0;
    expect(await main(['explore', '--base-url', 'http://127.0.0.1:9'], io())).toBe(1);
    expect(err.join('')).toMatch(/^E_NO_SPEC: /);
  });
});
