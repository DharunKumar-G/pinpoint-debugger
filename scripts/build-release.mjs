import { cp, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'tsup';

const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const manifest = JSON.parse(await readFile('packages/cli/package.json', 'utf8'));
const dependencies = { ...manifest.dependencies };
const workspace = new Set(
  Object.keys(manifest.devDependencies).filter((name) => name.startsWith('@pinpoint/')),
);
// A Set iterator visits new entries too, so shared workspace dependencies are read once.
for (const name of workspace) {
  const path = `packages/${name.slice('@pinpoint/'.length)}/package.json`;
  const pkg = JSON.parse(await readFile(path, 'utf8'));
  for (const [dependency, version] of Object.entries(pkg.dependencies ?? {})) {
    if (version === 'workspace:*') workspace.add(dependency);
    else {
      if (dependencies[dependency] && dependencies[dependency] !== version) {
        throw new Error(`Conflicting pins for ${dependency} in ${path}`);
      }
      dependencies[dependency] = version;
    }
  }
}
const stage = 'packages/cli/dist';
await build({
  entry: { main: 'packages/cli/src/bin.ts' },
  outDir: `${stage}/dist/lib/bin`,
  format: ['esm'],
  target: 'node22',
  splitting: false,
  clean: true,
  dts: false,
  config: false,
  noExternal: [/^@pinpoint\//],
  external: [...Object.keys(dependencies), 'playwright'],
  banner: { js: '#!/usr/bin/env node' },
  outExtension: () => ({ js: '.js' }),
});
await cp('packages/guards/data/popular-npm.json', `${stage}/dist/data/popular-npm.json`);
await cp('packages/dashboard/public', `${stage}/dist/lib/public`, { recursive: true });
await cp('packages/recorder/browser', `${stage}/dist/lib/browser`, { recursive: true });
await cp('THIRD_PARTY_NOTICES.md', `${stage}/dist/THIRD_PARTY_NOTICES.md`);
await cp('LICENSE', `${stage}/LICENSE`);
await cp('README.md', `${stage}/README.md`);
const {
  name,
  version,
  description,
  license,
  repository,
  type,
  engines,
  bin,
  files,
  optionalDependencies,
} = manifest;
await writeFile(
  `${stage}/package.json`,
  `${JSON.stringify(
    {
      name,
      version,
      description,
      license,
      repository,
      type,
      engines,
      bin: { pinpoint: bin.pinpoint.slice('dist/'.length) },
      files,
      dependencies,
      optionalDependencies,
    },
    null,
    2,
  )}\n`,
);
