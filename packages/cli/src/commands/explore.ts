import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { type CaseStore, PinpointError, type Trace, TraceSchema } from '@pinpoint/core';
import {
  type AccessViolation,
  crossUserCheck,
  importFailures,
  inferSpec,
  type OpenApiSpec,
  runSchemathesis,
  type UserSpec,
} from '@pinpoint/explore';
import { httpTarget } from '@pinpoint/replay';
import { z } from 'zod';
import type { CliIO } from '../main';

export type ExploreRun = {
  baseUrl: string;
  /** An OpenAPI file; without one the spec is inferred from the traces. */
  spec?: string | undefined;
  /** Extra trace.json files (sessions that did not fail, e.g. for the cross-user check). */
  traces?: readonly string[] | undefined;
  /** A JSON file listing users ([{ name, headers?, login? }]): runs the cross-user check. */
  users?: string | undefined;
  /** Skip Schemathesis (only the cross-user check). */
  skipFuzz?: boolean | undefined;
  /** The Schemathesis command, space-separated (default: .venv's, else PATH). */
  schemathesis?: string | undefined;
  seed?: number | undefined;
  maxExamples?: number | undefined;
};

const UsersSchema = z
  .array(
    z.object({
      name: z.string().min(1),
      headers: z.record(z.string(), z.string()).optional(),
      login: z
        .object({
          path: z.string(),
          body: z.unknown(),
          token: z.string(),
          header: z.string().optional(),
          prefix: z.string().optional(),
        })
        .optional(),
    }),
  )
  .min(2);

/**
 * `pinpoint explore`: runs Schemathesis against the app and imports every server error that
 * replays as a new case; with --users, also reads each session's resources as the other users.
 */
export async function exploreCommand(
  store: CaseStore,
  io: CliIO,
  run: ExploreRun,
): Promise<number> {
  const traces = [
    ...(await caseTraces(store)),
    ...(await Promise.all((run.traces ?? []).map((file) => readTrace(resolve(io.cwd, file))))),
  ];
  let spec: OpenApiSpec;
  if (run.spec !== undefined) {
    spec = JSON.parse(await readFile(resolve(io.cwd, run.spec), 'utf8')) as OpenApiSpec;
  } else if (traces.length > 0) {
    spec = inferSpec(traces);
  } else {
    throw new PinpointError(
      'E_NO_SPEC',
      'no recorded cases or --trace files to infer a spec from; record a session or pass --spec',
    );
  }
  const target = httpTarget(run.baseUrl);

  if (run.skipFuzz !== true) {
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
    const imported = await importFailures(store, failures, target);
    for (const id of imported.created) io.stdout.write(`new case ${id}\n`);
    io.stdout.write(
      `${failures.length} failure(s): ${imported.created.length} imported, ${imported.skipped.length} skipped\n`,
    );
  }

  if (run.users !== undefined) {
    const users: UserSpec[] = UsersSchema.parse(
      JSON.parse(await readFile(resolve(io.cwd, run.users), 'utf8')),
    ) as UserSpec[];
    const found = new Map<string, AccessViolation>();
    for (const trace of traces) {
      for (const v of await crossUserCheck(spec, target, users, { trace })) {
        found.set(`${v.route} ${v.owner} ${v.other}`, v);
      }
    }
    for (const v of found.values()) {
      io.stdout.write(`access\t${v.route}\t${v.other} read ${v.owner}'s ${v.path} (${v.status})\n`);
    }
    io.stdout.write(`${found.size} cross-user violation(s)\n`);
  }
  return 0;
}

async function caseTraces(store: CaseStore): Promise<Trace[]> {
  const metas = await store.list();
  return Promise.all(
    metas.map(async (meta) => (await store.get(meta.id)).read('trace.json', TraceSchema)),
  );
}

async function readTrace(file: string): Promise<Trace> {
  return TraceSchema.parse(JSON.parse(await readFile(file, 'utf8')));
}
