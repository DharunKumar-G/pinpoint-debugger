import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { openCaseStore, seededRng } from '@pinpoint/core';
import { TOOL_NAMES } from '@pinpoint/mcp';
import { startShopZeroProcess } from '../e2e/helpers/app-process.ts';
import { scriptedHttpSession } from '../e2e/helpers/session.ts';

const release = fileURLToPath(new URL('../packages/cli/dist/', import.meta.url));
const cwd = await mkdtemp(join(tmpdir(), 'pinpoint-release-'));
try {
  const npm = (...args) =>
    execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, encoding: 'utf8' });
  const [archive] = JSON.parse(npm('pack', release, '--json'));
  assert.equal(archive.name, 'pinpoint-debugger');
  for (const { path } of archive.files) {
    assert.ok(
      !/(^|\/)(BUGS\.md|zoo\.ts|bench|demo|cassettes?|tests?|__tests__)(\/|$)|\.(test|spec)\./i.test(
        path,
      ),
      path,
    );
  }
  npm(
    'install',
    '--offline',
    '--omit=optional',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    join(cwd, archive.filename),
  );
  const manifest = JSON.parse(
    await readFile(join(cwd, 'node_modules/pinpoint-debugger/package.json'), 'utf8'),
  );
  const entry = join(cwd, 'node_modules/pinpoint-debugger', manifest.bin.pinpoint);
  const cli = (...args) =>
    execFileSync(process.execPath, [entry, ...args], { cwd, encoding: 'utf8' });
  // Exercise npm's installed executable shim as well as the JS entry used over stdio.
  const help = npm('exec', '--offline', '--', 'pinpoint', '--help');
  assert.match(help, /^usage: pinpoint/);
  const list = execFileSync(process.execPath, [entry, 'serve', '--stdio'], {
    cwd,
    encoding: 'utf8',
    input: '{"jsonrpc":"2.0","id":1,"method":"cases.list"}\n',
  });
  assert.deepEqual(JSON.parse(list), { jsonrpc: '2.0', id: 1, result: [] });
  const cases = join(cwd, '.pinpoint');
  const app = await startShopZeroProcess({ casesDir: cases });
  try {
    await scriptedHttpSession(app.url, 'release-smoke', seededRng(7), 12);
    const [recorded] = await openCaseStore(cases).list();
    assert.ok(recorded);
    assert.match(cli('shrink', recorded.id, '--base-url', app.url), /: 4 steps/);
  } finally {
    await app.stop();
  }
  const client = new Client({ name: 'release-smoke', version: '1' });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [entry, 'mcp'],
        cwd,
      }),
    );
    assert.deepEqual(
      (await client.listTools()).tools.map((tool) => tool.name).sort(),
      [...TOOL_NAMES].sort(),
    );
  } finally {
    await client.close();
  }
} finally {
  await rm(cwd, { recursive: true, force: true });
}
