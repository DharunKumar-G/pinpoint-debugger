import { appendFile, cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVSIX } from '@vscode/vsce';
import { buildExtension, PACKAGE } from './build-extension';

const repo = join(PACKAGE, '../..');
const dist = join(repo, 'dist');
const stage = await mkdtemp(join(tmpdir(), 'pinpoint-vsix-'));
try {
  await buildExtension(stage);
  await cp(join(repo, 'LICENSE'), join(stage, 'LICENSE'));
  await cp(join(repo, 'THIRD_PARTY_NOTICES.md'), join(stage, 'THIRD_PARTY_NOTICES.md'));
  const zodLicense = await readFile(join(repo, 'packages/core/node_modules/zod/LICENSE'), 'utf8');
  await appendFile(join(stage, 'THIRD_PARTY_NOTICES.md'), `\n## Zod\n\n${zodLicense}\n`);
  await cp(join(PACKAGE, 'README.md'), join(stage, 'README.md'));
  await mkdir(dist, { recursive: true });
  await createVSIX({ cwd: stage, packagePath: join(dist, 'pinpoint.vsix'), dependencies: false });
} finally {
  await rm(stage, { recursive: true, force: true });
}
