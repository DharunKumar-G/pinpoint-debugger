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

/**
 * Writes the case's regression test into its folder and returns the file's path. Uses minimal.json
 * when the case has been shrunk, and the full recorded trace otherwise.
 */
export async function writeRepro(handle: CaseHandle, kind: 'http' | 'playwright'): Promise<string> {
  if (kind !== 'http') {
    throw new PinpointError('E_NOT_SUPPORTED', 'Playwright export is not available yet');
  }
  const trace = await handle.read('trace.json', TraceSchema);
  const signature = (await handle.meta()).signature ?? trace.failure;
  if (signature === undefined) {
    throw new PinpointError('E_NO_FAILURE', `case ${handle.id} has no failure signature`);
  }
  const recipe: MinimalRecipe = (await hasMinimal(handle))
    ? await handle.read('minimal.json', MinimalRecipeSchema)
    : { stepIds: trace.steps.map((step) => step.id), steps: trace.steps, from: trace.steps.length };

  const file = join(handle.dir, 'repro.test.ts');
  await writeFile(file, exportHttpTest(recipe, { caseId: handle.id, signature }), 'utf8');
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
