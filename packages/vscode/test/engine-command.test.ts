import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { installedEngine } from '../src/engine-command';

it('launches the npm-installed Windows CLI without a command shell', async () => {
  const prefix = await mkdtemp(join(tmpdir(), 'pinpoint npm '));
  try {
    const dir = join(prefix, 'node_modules/pinpoint-debugger/dist/lib/bin');
    await mkdir(dir, { recursive: true });
    const entry = join(dir, 'main.js');
    await writeFile(entry, '');
    expect(installedEngine('win32', [prefix])).toEqual(['node', entry, 'serve', '--stdio']);
  } finally {
    await rm(prefix, { recursive: true, force: true });
  }
});

it('resolves a POSIX executable from PATH and explains a missing CLI', async () => {
  const bin = await mkdtemp(join(tmpdir(), 'pinpoint-bin-'));
  try {
    const command = join(bin, 'pinpoint');
    await writeFile(command, '');
    expect(installedEngine('linux', [bin])).toEqual([command, 'serve', '--stdio']);
  } finally {
    await rm(bin, { recursive: true, force: true });
  }
  expect(() => installedEngine('win32', [])).toThrow('pinpoint.serverCommand');
});
