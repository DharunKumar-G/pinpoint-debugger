import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BisectResultSchema,
  type CaseHandle,
  makeSignature,
  openCaseStore,
  type ProjectConfig,
  type Trace,
} from '@pinpoint/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bisectCase } from '../src/workspace/index';

// A tiny node:http app in a throwaway git repository with five commits. Commit 4 is an "AI edit"
// touching three files in six hunks; one of them (sum without an initial value) crashes
// POST /api/sum on an empty list.
const APP = (extra: string) => `import { createServer } from 'node:http';
import { sum } from './math.mjs';
import { format } from './format.mjs';
${extra}
const server = createServer((req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  if (req.url === '/__pinpoint/reset') return send(204);
  if (req.url === '/__pinpoint/last-failure') return send(204);
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    if (req.method !== 'POST' || req.url !== '/api/sum') return send(404, { error: 'NOT_FOUND' });
    try {
      send(200, { total: format(sum(JSON.parse(raw).values)) });
    } catch {
      send(500, { error: 'INTERNAL' });
    }
  });
});
server.listen(0, '127.0.0.1', () => console.log('sum app on http://127.0.0.1:' + server.address().port));
`;
const FILLER = Array.from({ length: 12 }, (_, i) => `// note ${i + 1}`).join('\n');
const MATH = (reduce: string, more: string) =>
  `export function sum(values) {\n  return ${reduce};\n}\n${FILLER}\n${more}\n`;
const FORMAT = (head: string, tail: string) =>
  `${head}\nexport function format(n) {\n  return String(n);\n}\n${FILLER}\n${tail}\n`;
const CONFIG: ProjectConfig = {
  app: { command: ['app.mjs'], ready: '^sum app on (http://\\S+)' },
};
const CASE_TRACE: Trace = {
  schemaVersion: 1,
  sessionId: 'bisect',
  app: { name: 'sum', baseUrl: 'http://127.0.0.1' },
  steps: [
    { id: 's0001', kind: 'http', t: 0, method: 'POST', path: '/api/sum', body: { values: [] } },
  ],
  deps: {},
};

let repo: string;
let shas: string[];
let handle: CaseHandle;
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'core.autocrlf=false', ...args], {
    cwd: repo,
    encoding: 'utf8',
  }).trim();
async function commit(message: string, files: Record<string, string>): Promise<string> {
  for (const [name, text] of Object.entries(files)) await writeFile(join(repo, name), text);
  git('add', '-A');
  git('commit', '-q', '-m', message);
  return git('rev-parse', 'HEAD');
}

beforeAll(async () => {
  repo = await realpath(await mkdtemp(join(tmpdir(), 'pinpoint-bisect-')));
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  shas = [
    await commit('base', {
      '.gitignore': '.pinpoint/\n',
      'app.mjs': APP(''),
      'math.mjs': MATH('values.reduce((a, b) => a + b, 0)', ''),
      'format.mjs': FORMAT('', ''),
    }),
    await commit('docs', { 'README.md': 'Sum app\n' }),
    await commit('format tweak', { 'format.mjs': FORMAT('// formats totals', '') }),
    await commit('ai edit', {
      'app.mjs': APP('const VERSION = 2;'),
      'math.mjs': MATH(
        'values.reduce((a, b) => a + b)',
        'export function mean(values) {\n  return values.length ? sum(values) / values.length : 0;\n}',
      ),
      'format.mjs': FORMAT('// formats totals as text', '// end of format.mjs'),
    }),
    await commit('more docs', { 'README.md': 'Sum app\n\nPOST /api/sum\n' }),
  ];
  // A case recorded on the bad version: the empty list crashes with a 500.
  const store = openCaseStore(join(repo, '.pinpoint'));
  handle = await store.create(
    CASE_TRACE,
    makeSignature(
      { kind: 'http5xx', message: 'HTTP 500', route: 'POST /api/sum', status: 500 },
      '',
    ),
  );
  await handle.write('minimal.json', { stepIds: ['s0001'], steps: CASE_TRACE.steps, from: 1 });
}, 60_000);
afterAll(async () => {
  await rm(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe('bisectCase', () => {
  it('names the AI-edit commit and the one hunk in it that breaks the recipe', async () => {
    const before = git('status', '--porcelain');
    const result = await bisectCase(handle, {
      root: repo,
      good: shas[0] as string,
      config: CONFIG,
    });
    BisectResultSchema.parse(result);
    expect(result.firstBad).toBe(shas[3]);
    expect(result.good).toBe(shas[0]);
    expect(result.bad).toBe(shas[4]);
    expect(result.commitsTested.length).toBeLessThanOrEqual(4);
    expect(result.hunks).toEqual([{ file: 'math.mjs', header: expect.stringMatching(/^@@ -1,/) }]);
    expect(result.diff).toContain('+  return values.reduce((a, b) => a + b);');
    expect(git('status', '--porcelain')).toBe(before);
    expect(git('worktree', 'list').split('\n')).toHaveLength(1);

    const written = await readFile(join(handle.dir, 'bisect.json'), 'utf8');
    const again = await bisectCase(handle, { root: repo, good: shas[0] as string, config: CONFIG });
    expect(again).toEqual(result);
    expect(await readFile(join(handle.dir, 'bisect.json'), 'utf8')).toBe(written);
  }, 180_000);

  it('rejects a good ref that is not an ancestor of the bad one', async () => {
    await expect(
      bisectCase(handle, {
        root: repo,
        good: shas[4] as string,
        bad: shas[1] as string,
        config: CONFIG,
      }),
    ).rejects.toMatchObject({ code: 'E_BAD_RANGE' });
  });

  it('rejects a range whose good end already fails', async () => {
    await expect(
      bisectCase(handle, { root: repo, good: shas[3] as string, config: CONFIG }),
    ).rejects.toMatchObject({ code: 'E_GOOD_FAILS' });
  }, 60_000);
});

describe('@pinpoint/repair/workspace', () => {
  it('never loads @pinpoint/llm or a model SDK, directly or through its own imports', async () => {
    const { dirname, resolve } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const start = fileURLToPath(new URL('../src/workspace/index.ts', import.meta.url));
    const seen = new Set<string>();
    const external = new Set<string>();
    const visit = async (file: string): Promise<void> => {
      if (seen.has(file)) return;
      seen.add(file);
      const text = await readFile(file, 'utf8');
      for (const [, spec] of text.matchAll(/from '([^']+)'/g)) {
        if (spec === undefined) continue;
        if (spec.startsWith('.')) await visit(`${resolve(dirname(file), spec)}.ts`);
        else external.add(spec);
      }
    };
    await visit(start);
    expect([...external].filter((spec) => /llm|anthropic|openai/.test(spec))).toEqual([]);
    expect(seen.size).toBeGreaterThan(3);
  });
});
