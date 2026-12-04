// The dashboard's read-only JSON API over a case store (`.pinpoint/`). Cases are reached only
// through the store's id check, and a case folder that resolves outside `cases/` (a symlink) is
// treated as missing.
import { readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import {
  BisectResultSchema,
  type CaseFile,
  type CaseHandle,
  type CaseStore,
  CrashSiteSchema,
  FindingSchema,
  GateReportSchema,
  IsolationSchema,
  MinimalRecipeSchema,
  openCaseStore,
  PatchSchema,
  PredicateSchema,
  RankedLineSchema,
  readRuns,
  TraceSchema,
} from '@pinpoint/core';
import { z } from 'zod';

export type ApiAnswer = { status: number; body: unknown };

const RrwebFileSchema = z.object({ events: z.array(z.unknown()) });
const NOT_FOUND: ApiAnswer = { status: 404, body: { error: 'NOT_FOUND' } };

export function caseApi(root: string) {
  const store: CaseStore = openCaseStore(root);

  /** The case, or undefined when the id is unknown, unsafe, or its folder leaves `cases/`. */
  async function open(id: string): Promise<CaseHandle | undefined> {
    let handle: CaseHandle;
    try {
      handle = await store.get(id);
    } catch {
      return undefined;
    }
    const casesDir = await realpath(join(root, 'cases')).catch(() => undefined);
    const dir = await realpath(handle.dir).catch(() => undefined);
    if (casesDir === undefined || dir === undefined || !dir.startsWith(casesDir + sep)) {
      return undefined;
    }
    return handle;
  }

  return {
    /** Every case, newest first. */
    async list(): Promise<ApiAnswer> {
      const cases: CaseFile[] = await store.list();
      return {
        status: 200,
        body: [...cases].sort(
          (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
        ),
      };
    },

    /** One case with every evidence file it has. */
    async detail(id: string): Promise<ApiAnswer> {
      const handle = await open(id);
      if (handle === undefined) return NOT_FOUND;
      const [meta, trace, runs] = await Promise.all([
        handle.meta(),
        handle.read('trace.json', TraceSchema),
        readRuns(handle),
      ]);
      const body = {
        case: meta,
        trace,
        runs,
        minimal: await optional(handle, 'minimal.json', MinimalRecipeSchema),
        isolation: await optional(handle, 'isolation.json', IsolationSchema),
        ranked: await optional(handle, 'ranked.json', RankedLineSchema.array()),
        crash: await optional(handle, 'crash.json', CrashSiteSchema.array()),
        predicates: await optional(handle, 'predicates.json', PredicateSchema.array()),
        findings: await optional(handle, 'findings.json', FindingSchema.array()),
        bisect: await optional(handle, 'bisect.json', BisectResultSchema),
        patches: await patches(handle),
        rrweb: (await optional(handle, 'rrweb.json', RrwebFileSchema)) !== undefined,
      };
      return { status: 200, body };
    },

    /** The case's rrweb events. */
    async rrweb(id: string): Promise<ApiAnswer> {
      const handle = await open(id);
      const file = handle && (await optional(handle, 'rrweb.json', RrwebFileSchema));
      return file === undefined ? NOT_FOUND : { status: 200, body: file };
    },
  };
}

/** Saved patches with their gate reports, by patch id. */
async function patches(handle: CaseHandle) {
  const names = await readdir(join(handle.dir, 'patches')).catch(() => [] as string[]);
  const ids = names
    .filter((name) => /^p[0-9a-f]+\.json$/.test(name))
    .map((name) => name.slice(0, -'.json'.length))
    .sort();
  return Promise.all(
    ids.map(async (id) => ({
      patch: await handle.read(`patches/${id}.json`, PatchSchema),
      report: await optional(handle, `patches/${id}.gates.json`, GateReportSchema),
    })),
  );
}

async function optional<T>(
  handle: CaseHandle,
  name: string,
  schema: z.ZodType<T>,
): Promise<T | undefined> {
  try {
    return await handle.read(name, schema);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}
