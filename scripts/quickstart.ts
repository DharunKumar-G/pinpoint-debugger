import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openCaseStore, seededRng } from '@pinpoint/core';
import { coverageProbe, localizeCase } from '@pinpoint/localize';
import {
  buildContext,
  loadProjectConfig,
  providerFromSpec,
  verifiedRsa,
  withCassette,
} from '@pinpoint/repair';
import { runGates, writePatch } from '@pinpoint/repair/gates';
import { httpTarget } from '@pinpoint/replay';
import { shrinkCase } from '@pinpoint/shrink';
import { startShopZeroProcess } from '../e2e/helpers/app-process';
import { scriptedHttpSession } from '../e2e/helpers/session';
import { startDashboard } from '../packages/dashboard/src/server';

const root = fileURLToPath(new URL('../', import.meta.url));
const storeRoot = join(root, '.pinpoint');
await mkdir(join(storeRoot, 'cases'), { recursive: true });
const scratch = await mkdtemp(join(storeRoot, 'quickstart-'));
try {
  const app = await startShopZeroProcess({ casesDir: scratch });
  try {
    await scriptedHttpSession(app.url, 'e2e-repair', seededRng(7), 60);
    const store = openCaseStore(scratch);
    const [recorded] = await store.list();
    assert.ok(recorded, 'the checkout session must create a case');
    const handle = await store.get(recorded.id);
    const target = httpTarget(app.url);
    const { recipe } = await shrinkCase(handle, target, { coverage: coverageProbe(target) });
    console.log('Shrink:', recipe.from, 'requests to', recipe.steps.length);
    const ranked = await localizeCase(handle, { root, target });
    assert.ok(ranked[0], 'localization must return a suspect');
    console.log('First suspect:', ranked[0].file, 'line', ranked[0].line);
    const provider = withCassette(
      providerFromSpec('claude-code:claude-opus-5-5'),
      join(root, 'e2e/cassettes/m3.json'),
      'replay',
    );
    const config = await loadProjectConfig(root);
    const result = await verifiedRsa(
      await buildContext(handle, root),
      provider,
      (edits) => runGates({ edits }, { root, handle, config }),
      {
        N: 4,
        K: 2,
        T: 2,
        rng: seededRng(1),
        onCandidate: (c) => writePatch(handle, c.patch, c.report),
      },
    );
    assert.ok(result.best?.report.allGreen, 'the recorded repair must pass all eight gates');
    await rename(handle.dir, join(storeRoot, 'cases', handle.id));
    const dashboard = await startDashboard({ root: storeRoot, port: 0 });
    try {
      assert.ok((await fetch(dashboard.url)).ok);
      assert.ok((await fetch(`${dashboard.url}/api/cases/${handle.id}`)).ok);
    } finally {
      await dashboard.close();
    }
    console.log('Verified patch:', result.best.patch.id, 'in case', handle.id);
    console.log('Run pnpm pinpoint dashboard to inspect this case.');
  } finally {
    await app.stop();
  }
} finally {
  await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
}
