import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type BuildOptions, build } from 'esbuild';

export const PACKAGE = fileURLToPath(new URL('../', import.meta.url));
export const bundle: BuildOptions = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['vscode'],
};

export async function buildExtension(out: string): Promise<void> {
  await mkdir(out, { recursive: true });
  await build({
    ...bundle,
    entryPoints: [join(PACKAGE, 'src/extension.ts')],
    outfile: join(out, 'extension.cjs'),
  });
  const { displayName, version, description, engines, activationEvents, contributes } = JSON.parse(
    await readFile(join(PACKAGE, 'package.json'), 'utf8'),
  );
  await writeFile(
    join(out, 'package.json'),
    JSON.stringify(
      {
        name: 'pinpoint',
        publisher: 'pinpoint',
        main: './extension.cjs',
        displayName,
        version,
        description,
        engines,
        activationEvents,
        contributes,
        license: 'MIT',
        repository: 'https://github.com/DharunKumar-G/pinpoint-debugger',
        files: ['extension.cjs', 'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md'],
      },
      null,
      2,
    ) + '\n',
  );
}
