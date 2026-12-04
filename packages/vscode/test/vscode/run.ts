// Builds the extension and its test suite with esbuild, then runs the suite inside VS Code
// (@vscode/test-electron downloads a pinned VS Code into <repo>/.vscode-test on first use).
// The workspace package is named @pinpoint/vscode; .build/package.json gives VS Code a plain name.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { runTests } from '@vscode/test-electron';
import { build } from 'esbuild';
import { buildExtension, bundle, PACKAGE } from '../../scripts/build-extension';

const REPO = join(PACKAGE, '..', '..');
const OUT = join(PACKAGE, '.build');
const VSCODE_VERSION = '1.146.0';

await rm(OUT, { recursive: true, force: true });
await buildExtension(OUT);
await build({
  ...bundle,
  entryPoints: [join(PACKAGE, 'test', 'vscode', 'suite', 'extension.test.ts')],
  outfile: join(OUT, 'suite.cjs'),
});

try {
  await runTests({
    version: VSCODE_VERSION,
    cachePath: join(REPO, '.vscode-test'),
    extensionDevelopmentPath: process.env.PINPOINT_TEST_EXTENSION ?? OUT,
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
