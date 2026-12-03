import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type CaseHandle,
  type MinimalRecipe,
  MinimalRecipeSchema,
  PinpointError,
  TraceSchema,
} from '@pinpoint/core';
import { exportHttpTest } from './export-http-test';
import { exportPlaywrightTest } from './export-playwright-test';

/**
 * Writes the case's regression test into its folder and returns the file's path: repro.test.ts
 * (Vitest, HTTP steps) or repro.spec.ts (Playwright, UI steps). Uses minimal.json when it has steps
 * of that kind, and the full recorded trace otherwise.
 */
export async function writeRepro(handle: CaseHandle, kind: 'http' | 'playwright'): Promise<string> {
  const stepKind = kind === 'http' ? 'http' : 'ui';
  const trace = await handle.read('trace.json', TraceSchema);
  const signature = (await handle.meta()).signature ?? trace.failure;
  if (signature === undefined) {
    throw new PinpointError('E_NO_FAILURE', `case ${handle.id} has no failure signature`);
  }
  const minimal = (await hasMinimal(handle))
    ? await handle.read('minimal.json', MinimalRecipeSchema)
    : undefined;
  const source =
    minimal?.steps.some((step) => step.kind === stepKind) === true
      ? minimal
      : { steps: trace.steps, from: trace.steps.length };
  const steps = source.steps.filter((step) => step.kind === stepKind);
  const recipe: MinimalRecipe = { ...source, stepIds: steps.map((step) => step.id), steps };

  const opts = { caseId: handle.id, signature };
  const [name, code] =
    kind === 'http'
      ? ['repro.test.ts', exportHttpTest(recipe, opts)]
      : ['repro.spec.ts', exportPlaywrightTest(recipe, opts)];
  const file = join(handle.dir, name);
  await writeFile(file, code, 'utf8');
  return file;
}

async function hasMinimal(handle: CaseHandle): Promise<boolean> {
  try {
    await readFile(join(handle.dir, 'minimal.json'));
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false;
    throw error;
  }
}
