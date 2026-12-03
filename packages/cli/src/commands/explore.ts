import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { type CaseStore, PinpointError, TraceSchema } from '@pinpoint/core';
import { importFailures, inferSpec, type OpenApiSpec, runSchemathesis } from '@pinpoint/explore';
import { httpTarget } from '@pinpoint/replay';
import type { CliIO } from '../main';

export type ExploreRun = {
  baseUrl: string;
  /** An OpenAPI file; without one the spec is inferred from every recorded case's trace. */
  spec?: string | undefined;
  /** The Schemathesis command, space-separated (default: .venv's, else PATH). */
  schemathesis?: string | undefined;
  seed?: number | undefined;
  maxExamples?: number | undefined;
};

/**
 * `pinpoint explore`: runs Schemathesis against the app and imports every server error that
 * replays as a new case. Prints one line per failure and the ids of the cases it created.
 */
export async function exploreCommand(
  store: CaseStore,
  io: CliIO,
  run: ExploreRun,
): Promise<number> {
  const spec =
    run.spec === undefined
      ? await specFromCases(store)
      : await specFromFile(resolve(io.cwd, run.spec));
  const failures = await runSchemathesis(spec, run.baseUrl, {
    root: io.cwd,
    ...(run.schemathesis === undefined
      ? {}
      : { command: run.schemathesis.split(' ').filter(Boolean) }),
    ...(run.seed === undefined ? {} : { seed: run.seed }),
    ...(run.maxExamples === undefined ? {} : { maxExamples: run.maxExamples }),
  });
  for (const failure of failures) {
    const last = failure.requests.at(-1);
    io.stdout.write(
      `${failure.phase}\t${failure.operation}\t${last?.status ?? ''}\t${failure.requests.length} request(s)\n`,
    );
  }
  const imported = await importFailures(store, failures, httpTarget(run.baseUrl));
  for (const id of imported.created) io.stdout.write(`new case ${id}\n`);
  io.stdout.write(
    `${failures.length} failure(s): ${imported.created.length} imported, ${imported.skipped.length} skipped\n`,
  );
  return 0;
}

async function specFromCases(store: CaseStore): Promise<OpenApiSpec> {
  const metas = await store.list();
  if (metas.length === 0) {
    throw new PinpointError(
      'E_NO_SPEC',
      'no recorded cases to infer a spec from; record a session or pass --spec',
    );
  }
  const traces = await Promise.all(
    metas.map(async (meta) => (await store.get(meta.id)).read('trace.json', TraceSchema)),
  );
  return inferSpec(traces);
}

async function specFromFile(file: string): Promise<OpenApiSpec> {
  return JSON.parse(await readFile(file, 'utf8')) as OpenApiSpec;
}
