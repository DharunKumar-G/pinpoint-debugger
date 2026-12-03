// Builds the extension and its test suite with esbuild, then runs the suite inside VS Code
// (@vscode/test-electron downloads a pinned VS Code into <repo>/.vscode-test on first use).
// The workspace package is named @pinpoint/vscode; .build/package.json gives VS Code a plain name.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTests } from '@vscode/test-electron';
import { type BuildOptions, build } from 'esbuild';

const PACKAGE = fileURLToPath(new URL('../../', import.meta.url));
const REPO = join(PACKAGE, '..', '..');
const OUT = join(PACKAGE, '.build');
const VSCODE_VERSION = '1.146.0';

const bundle: BuildOptions = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['vscode'],
  logLevel: 'warning',
};

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
await build({
  ...bundle,
  entryPoints: [join(PACKAGE, 'src', 'extension.ts')],
  outfile: join(OUT, 'extension.cjs'),
});
await build({
  ...bundle,
  entryPoints: [join(PACKAGE, 'test', 'vscode', 'suite', 'extension.test.ts')],
  outfile: join(OUT, 'suite.cjs'),
});

const manifest = JSON.parse(await readFile(join(PACKAGE, 'package.json'), 'utf8')) as Record<
  string,
  unknown
>;
const {
  name: _name,
  exports: _exports,
  type: _type,
  scripts: _scripts,
  dependencies: _deps,
  devDependencies: _devDeps,
  private: _private,
  ...extension
} = manifest;
await writeFile(
  join(OUT, 'package.json'),
  `${JSON.stringify({ ...extension, name: 'pinpoint', publisher: 'pinpoint', main: './extension.cjs' }, null, 2)}\n`,
);

try {
  await runTests({
    version: VSCODE_VERSION,
    cachePath: join(REPO, '.vscode-test'),
    extensionDevelopmentPath: OUT,
    extensionTestsPath: join(OUT, 'suite.cjs'),
    launchArgs: [
      join(PACKAGE, 'test', 'fixtures', 'workspace'),
      '--disable-extensions',
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
    ],
  });
} catch (error) {
  console.error(`VS Code tests failed: ${(error as Error).message}`);
  process.exitCode = 1;
}
