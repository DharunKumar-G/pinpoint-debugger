import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';

const root = import.meta.dirname;
const dist = join(root, 'dist');
const stage = join(dist, 'extension');
await mkdir(stage, { recursive: true });
const source = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const manifest = {
  name: 'pinpoint',
  publisher: 'pinpoint',
  main: './extension.cjs',
  repository: 'https://github.com/DharunKumar-G/pinpoint-debugger',
};
for (const key of [
  'displayName',
  'description',
  'version',
  'engines',
  'capabilities',
  'activationEvents',
  'contributes',
]) {
  manifest[key] = source[key];
}
await writeFile(join(stage, 'package.json'), JSON.stringify(manifest, null, 2));
await copyFile(join(root, 'README.md'), join(stage, 'README.md'));
await writeFile(join(stage, '.vscodeignore'), '**/*\n!package.json\n!extension.cjs\n!README.md\n');
await build({
  entryPoints: [join(root, 'src', 'extension.ts')],
  outfile: join(stage, 'extension.cjs'),
  bundle: true,
  external: ['vscode'],
  platform: 'node',
  target: 'node22',
  format: 'cjs',
});
const filename = `../pinpoint-${source.version}.vsix`;
execFileSync(
  'npm',
  [
    'exec',
    '--yes',
    '--package=@vscode/vsce@4.1.1',
    '--',
    'vsce',
    'package',
    '--no-dependencies',
    '--skip-license',
    '--out',
    filename,
  ],
  {
    cwd: stage,
    shell: process.platform === 'win32',
    stdio: 'inherit',
  },
);
