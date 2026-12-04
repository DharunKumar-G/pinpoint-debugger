import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { joinHunks, splitHunks } from '../src/index';

let repo: string;
let diff: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: repo, encoding: 'utf8' });
const lines = (n: number, tag: string) =>
  Array.from({ length: n }, (_, i) => `${tag} line ${i + 1}`).join('\n');

beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), 'pinpoint-hunks-'));
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  await writeFile(join(repo, 'a.txt'), `${lines(40, 'a')}\n`);
  await writeFile(join(repo, 'b.txt'), `${lines(10, 'b')}\n`);
  await writeFile(join(repo, 'gone.txt'), 'bye\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  // a.txt: an insertion near the top, a change in the middle, a deletion near the end.
  const a = lines(40, 'a').split('\n');
  a.splice(2, 0, 'inserted 1', 'inserted 2');
  a[21] = 'changed middle';
  a.splice(36, 2);
  await writeFile(join(repo, 'a.txt'), `${a.join('\n')}\n`);
  await writeFile(join(repo, 'b.txt'), `${lines(10, 'b').replace('b line 5', 'b five')}\n`);
  await writeFile(join(repo, 'new.txt'), 'brand\nnew\n');
  await rm(join(repo, 'gone.txt'));
  git('add', '-A');
  diff = git('diff', '--cached', '--no-color', '--no-ext-diff');
  git('reset', '-q', '--hard');
});
afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe('splitHunks / joinHunks', () => {
  it('splits a diff into one hunk per @@ block, tagged with its file', () => {
    const hunks = splitHunks(diff);
    expect(hunks.map((h) => h.file)).toEqual([
      'a.txt',
      'a.txt',
      'a.txt',
      'b.txt',
      'gone.txt',
      'new.txt',
    ]);
    for (const hunk of hunks) expect(hunk.header).toMatch(/^@@ -\d+(,\d+)? \+\d+(,\d+)? @@/);
  });

  it('round-trips the whole diff byte for byte', () => {
    expect(joinHunks(splitHunks(diff))).toBe(diff);
  });

  it('gives a patch that git applies for every subset of hunks', () => {
    const hunks = splitHunks(diff);
    for (let mask = 1; mask < 1 << hunks.length; mask += 1) {
      const subset = hunks.filter((_, i) => (mask & (1 << i)) !== 0);
      const patch = joinHunks(subset);
      expect(() =>
        execFileSync('git', ['apply', '--check', '-'], { cwd: repo, input: patch }),
      ).not.toThrow();
    }
  }, 30_000); // one git process per subset: slow on Windows when the machine is busy

  it('renumbers the new-side start of a hunk when an earlier hunk of its file is left out', () => {
    const [first, second] = splitHunks(diff);
    if (first === undefined || second === undefined) throw new Error('expected hunks');
    const alone = joinHunks([second])
      .split('\n')
      .find((line) => line.startsWith('@@'));
    const withFirst = joinHunks([first, second])
      .split('\n')
      .filter((line) => line.startsWith('@@'))[1];
    const newStart = (header: string | undefined) => Number(/\+(\d+)/.exec(header ?? '')?.[1]);
    expect(newStart(withFirst) - newStart(alone)).toBe(2); // the first hunk inserts two lines
  });

  it('rejects a binary diff', () => {
    const binary =
      'diff --git a/x.png b/x.png\nindex 1..2 100644\nBinary files a/x.png and b/x.png differ\n';
    expect(() => splitHunks(binary)).toThrow(/E_BINARY_DIFF|binary/i);
  });
});
