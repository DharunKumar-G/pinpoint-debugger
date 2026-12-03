// Cases live in <root>/cases/<id>/. A case exists once its case.json does; create() writes it last.
import { mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { z } from 'zod';
import { type Clock, type Rng, seededRng, systemClock } from './deps';
import { PinpointError } from './errors';
import { readJson, writeJson } from './json';
import {
  type CaseFile,
  CaseFileSchema,
  type CaseStatus,
  type FailureSignature,
  SCHEMA_VERSION,
  type Trace,
} from './schema';

export interface CaseHandle {
  readonly id: string;
  readonly dir: string;
  meta(): Promise<CaseFile>;
  read<T>(name: string, schema: z.ZodType<T>): Promise<T>;
  write(name: string, data: unknown): Promise<void>;
  setStatus(status: CaseStatus): Promise<void>;
}

export interface CaseStore {
  create(trace: Trace, signature?: FailureSignature): Promise<CaseHandle>;
  get(id: string): Promise<CaseHandle>;
  list(): Promise<CaseFile[]>;
}

const CASE_FILE = 'case.json';
const TRACE_FILE = 'trace.json';
/** A case id is one plain folder name, so get() can never reach outside cases/. */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_ID_ATTEMPTS = 16;

export function openCaseStore(root: string, deps: { clock?: Clock; rng?: Rng } = {}): CaseStore {
  const clock = deps.clock ?? systemClock;
  let rng = deps.rng;
  const casesDir = join(root, 'cases');

  return {
    async create(trace, signature) {
      const now = clock.now();
      // With no injected Rng, seed one from the first case's time rather than use Math.random.
      if (rng === undefined) rng = seededRng(now);
      const random = rng;
      const createdAt = new Date(now).toISOString();
      const stamp = `${createdAt.slice(0, 10).replaceAll('-', '')}-${createdAt.slice(11, 19).replaceAll(':', '')}`;
      await mkdir(casesDir, { recursive: true });
      for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt += 1) {
        const suffix = Math.floor(random.next() * 0x1000000)
          .toString(16)
          .padStart(6, '0');
        const id = `c-${stamp}-${suffix}`;
        const dir = join(casesDir, id);
        if (!(await makeFreshDir(dir))) continue; // id taken: draw another suffix
        const meta: CaseFile = {
          schemaVersion: SCHEMA_VERSION,
          id,
          createdAt,
          sessionId: trace.sessionId,
          status: 'recorded',
          ...(signature ? { signature } : {}),
        };
        await writeJson(join(dir, TRACE_FILE), trace);
        await writeJson(join(dir, CASE_FILE), meta);
        return caseHandle(id, dir);
      }
      throw new PinpointError('E_CASE_EXISTS', `no free case id for ${stamp}`);
    },

    async get(id) {
      const dir = join(casesDir, id);
      if (!SAFE_ID.test(id) || !(await isFile(join(dir, CASE_FILE)))) {
        throw new PinpointError('E_CASE_NOT_FOUND', `no case with id ${id}`);
      }
      return caseHandle(id, dir);
    },

    async list() {
      const files = (await subfolders(casesDir)).map((id) => join(casesDir, id, CASE_FILE));
      const complete = await Promise.all(files.map(isFile));
      return Promise.all(
        files.filter((_, i) => complete[i]).map((file) => readJson(file, CaseFileSchema)),
      );
    },
  };
}

function caseHandle(id: string, dir: string): CaseHandle {
  const meta = () => readJson(join(dir, CASE_FILE), CaseFileSchema);
  return {
    id,
    dir,
    meta,
    read: (name, schema) => readJson(join(dir, name), schema),
    write: (name, data) => writeJson(join(dir, name), data),
    async setStatus(status) {
      await writeJson(join(dir, CASE_FILE), { ...(await meta()), status });
    },
  };
}

/** Folder names in sorted order (readdir order differs between platforms); none if `dir` is missing. */
async function subfolders(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return [];
    throw error;
  }
}

/** Creates `dir`, or returns false if it already exists. */
async function makeFreshDir(dir: string): Promise<boolean> {
  try {
    await mkdir(dir);
    return true;
  } catch (error) {
    if (hasCode(error, 'EEXIST')) return false;
    throw error;
  }
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if (hasCode(error, 'ENOENT') || hasCode(error, 'ENOTDIR')) return false;
    throw error;
  }
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}
