import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { launchApp, loadProjectConfig, withWorkspace } from '../src/index';

/** A tiny app: prints its URL (or nothing, or exits), and writes its pid to pid.txt. */
const APP = `
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { greet } from 'fake-dep';
writeFileSync(process.argv[3] + '/pid.txt', String(process.pid));
const mode = process.argv[2];
if (mode === 'exit') process.exit(3);
const server = createServer((req, res) => {
  if (req.url === '/__pinpoint/reset') { res.statusCode = 204; res.end(); return; }
  res.end(greet());
});
server.listen(0, '127.0.0.1', () => {
  if (mode !== 'silent') console.log('ready on http://127.0.0.1:' + server.address().port);
});
`;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Each test creates and removes git worktrees and may start a process: slow under a parallel suite.
describe('workspace', { timeout: 60_000 }, () => {
  let repo: string;
  let scratch: string;

  beforeEach(async () => {
    repo = await mkdtemp(join(tmpdir(), 'repair-repo-'));
    scratch = await mkdtemp(join(tmpdir(), 'repair-scratch-'));
    await mkdir(join(repo, 'src'));
    await mkdir(join(repo, 'node_modules', 'fake-dep'), { recursive: true });
    await writeFile(
      join(repo, 'node_modules', 'fake-dep', 'package.json'),
      '{"type":"module","exports":"./index.js"}',
    );
    await writeFile(
      join(repo, 'node_modules', 'fake-dep', 'index.js'),
      "export const greet = () => 'hi';\n",
    );
    await writeFile(join(repo, '.gitignore'), 'node_modules/\n');
    await writeFile(join(repo, 'package.json'), '{"type":"module"}\n');
    await writeFile(join(repo, 'src', 'app.mjs'), APP);
    await writeFile(join(repo, 'src', 'a.txt'), 'one\ntwo\nthree\n');
    git(repo, 'init', '-q');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-qm', 'init');
  });
  afterEach(async () => {
    await rm(repo, { recursive: true, force: true, maxRetries: 3 });
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
  });

  it('withWorkspace: edits apply and the diff comes back; the base keeps uncommitted changes', async () => {
    await writeFile(join(repo, 'src', 'a.txt'), 'one\ntwo\nthree\nfour\n'); // uncommitted
    const diff = await withWorkspace(
      repo,
      {
        edits: [
          { file: 'src/a.txt', search: 'two\n', replace: 'TWO\n' },
          { file: 'src/new.txt', search: '', replace: 'fresh\n' },
        ],
      },
      async (ws) => {
        expect(await readFile(join(ws.dir, 'src', 'a.txt'), 'utf8')).toBe(
          'one\nTWO\nthree\nfour\n',
        );
        return ws.diff();
      },
    );
    expect(diff).toContain('--- a/src/a.txt');
    expect(diff).toContain('-two');
    expect(diff).toContain('+TWO');
    expect(diff).toContain('+++ b/src/new.txt');
    expect(diff).not.toContain('+four'); // the uncommitted change is the base, not the patch
    expect(diff).not.toContain('node_modules'); // linked folders (symlinks on Linux) stay out
  });

  it('withWorkspace: a unified diff applies with git apply', async () => {
    const diff = await withWorkspace(
      repo,
      { edits: [{ file: 'src/a.txt', search: 'three', replace: '3' }] },
      (ws) => ws.diff(),
    );
    await withWorkspace(repo, { diff }, async (ws) => {
      expect(await readFile(join(ws.dir, 'src', 'a.txt'), 'utf8')).toBe('one\ntwo\n3\n');
    });
    await expect(
      withWorkspace(repo, { diff: 'not a diff' }, async () => undefined),
    ).rejects.toMatchObject({ code: 'E_PATCH_APPLY' });
  });

  it('withWorkspace: missing, ambiguous and outside edits are rejected', async () => {
    const attempt = (edit: { file: string; search: string; replace: string }) =>
      withWorkspace(repo, { edits: [edit] }, async () => undefined);
    await expect(attempt({ file: 'src/a.txt', search: 'zzz', replace: '' })).rejects.toMatchObject({
      code: 'E_EDIT_NOT_FOUND',
    });
    await writeFile(join(repo, 'src', 'a.txt'), 'x\nx\n');
    await expect(attempt({ file: 'src/a.txt', search: 'x', replace: 'y' })).rejects.toMatchObject({
      code: 'E_EDIT_AMBIGUOUS',
    });
    await expect(
      attempt({ file: '../escape.txt', search: '', replace: 'y' }),
    ).rejects.toMatchObject({
      code: 'E_EDIT_PATH',
    });
  });

  it('withWorkspace: node_modules are linked in, and cleanup leaves the main checkout intact', async () => {
    let dir = '';
    let real = '';
    await withWorkspace(repo, undefined, async (ws) => {
      dir = ws.dir;
      real = realpathSync.native(ws.dir);
      expect(existsSync(join(ws.dir, 'node_modules', 'fake-dep', 'index.js'))).toBe(true);
    });
    expect(existsSync(dir)).toBe(false);
    // The worktree path is the long, real one: under an 8.3 temp folder (C:\Users\RUNNER~1 on
    // GitHub's Windows runners) Vitest's file filter matched nothing and gate 5 failed.
    expect(dir).toBe(real);
    expect(existsSync(join(repo, 'node_modules', 'fake-dep', 'index.js'))).toBe(true);
    expect(git(repo, 'worktree', 'list').trim().split('\n')).toHaveLength(1);
  });

  it('withWorkspace: the worktree and the app process are gone after a start failure', async () => {
    let dir = '';
    const command = ['src/app.mjs', 'silent', scratch];
    await expect(
      withWorkspace(repo, undefined, async (ws) => {
        dir = ws.dir;
        await launchApp(
          { command, ready: '^ready on (http://\\S+)', startTimeoutMs: 1_500 },
          ws.dir,
        );
      }),
    ).rejects.toMatchObject({ code: 'E_APP_START' });
    const pid = Number(await readFile(join(scratch, 'pid.txt'), 'utf8'));
    expect(alive(pid)).toBe(false);
    expect(existsSync(dir)).toBe(false);
    await expect(
      launchApp(
        { command: ['src/app.mjs', 'exit', scratch], ready: '^ready on (http://\\S+)' },
        repo,
      ),
    ).rejects.toThrow(/exited with code 3/);
  });

  it('launchApp: reads the URL from the ready line and stops the process', async () => {
    const app = await launchApp(
      { command: ['src/app.mjs', 'serve', '{tmp}'], ready: '^ready on (http://\\S+)' },
      repo,
    );
    expect(app.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(await (await fetch(app.url)).text()).toBe('hi');
    await app.target.reset();
    await app.stop();
    await expect(fetch(app.url)).rejects.toThrow();
  });

  it('loadProjectConfig: validates the file and names what is wrong', async () => {
    await expect(loadProjectConfig(repo)).rejects.toMatchObject({ code: 'E_NO_CONFIG' });
    await writeFile(join(repo, 'pinpoint.config.json'), '{"app":{"command":[]}}');
    await expect(loadProjectConfig(repo)).rejects.toMatchObject({ code: 'E_SCHEMA' });
    await writeFile(
      join(repo, 'pinpoint.config.json'),
      '{"app":{"command":["src/app.mjs"],"ready":"^ready on (http://\\\\S+)"}}',
    );
    expect((await loadProjectConfig(repo)).app.command).toEqual(['src/app.mjs']);
  });
});

describe('project config', () => {
  it("the repo's own pinpoint.config.json starts ShopZero", async () => {
    const config = await loadProjectConfig(fileURLToPath(new URL('../../../', import.meta.url)));
    expect(config.app.command).toContain('demo/shopzero/src/main.ts');
    expect(
      new RegExp(config.app.ready).exec('ShopZero on http://127.0.0.1:5000 (test mode)')?.[1],
    ).toBe('http://127.0.0.1:5000');
  });
});
