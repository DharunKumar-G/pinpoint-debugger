import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import {
  type CaseHandle,
  type CaseStore,
  GateReportSchema,
  MinimalRecipeSchema,
  openCaseStore,
  PatchSchema,
  PinpointError,
  RankedLineSchema,
  TraceSchema,
} from '@pinpoint/core';
import { changedFiles, patchIdOf } from '@pinpoint/repair/gates';
import { z } from 'zod';
import type { CliIO } from '../main';
import {
  isResponse,
  MethodNotFound,
  paramsOf,
  parseRequest,
  type RpcResponse,
  responseForError,
  resultResponse,
} from '../rpc';
import { GUARDS, runGuards } from './guard';
import { localizeStored } from './localize';

const CaseParams = z.object({ id: z.string() });
const ApplyParams = z.object({ id: z.string(), patchId: z.string().regex(/^[A-Za-z0-9_-]+$/) });
const LocalizeParams = z.object({
  id: z.string(),
  baseUrl: z.string(),
  mode: z.enum(['http', 'ui']).optional(),
  root: z.string().optional(),
});
const GuardParams = z.object({
  paths: z.array(z.string()),
  only: z.array(z.enum(GUARDS)).optional(),
});

/**
 * The engine server: JSON-RPC 2.0, one JSON object per line in and out, over the cases in
 * `<cwd>/.pinpoint`. Methods: cases.list, case.get { id }, case.localize { id, baseUrl, mode?,
 * root? }, guard.run { paths, only? }, case.patches { id }, patch.apply { id, patchId }. Requests run concurrently; a request without an id is a
 * notification and gets no reply. Resolves when the input ends and every request has answered.
 */
export async function serve(
  input: NodeJS.ReadableStream,
  output: { write(text: string): unknown },
  io: CliIO,
): Promise<void> {
  const store = openCaseStore(join(io.cwd, '.pinpoint'));
  const send = (response: RpcResponse) => output.write(`${JSON.stringify(response)}\n`);
  const pending = new Set<Promise<void>>();
  for await (const line of createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })) {
    if (line.trim() === '') continue;
    const request = parseRequest(line);
    if (isResponse(request)) {
      send(request);
      continue;
    }
    const { id } = request;
    const task = call(store, io, request.method, request.params).then(
      (result) => {
        if (id !== undefined) send(resultResponse(id, result));
      },
      (error: unknown) => {
        if (id !== undefined) send(responseForError(id, error));
      },
    );
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }
  await Promise.all(pending);
}

async function call(
  store: CaseStore,
  io: CliIO,
  method: string,
  params: unknown,
): Promise<unknown> {
  switch (method) {
    case 'cases.list':
      return store.list();
    case 'case.get': {
      const handle = await store.get(paramsOf(CaseParams, params).id);
      const has = (name: string) => existsSync(join(handle.dir, name));
      return {
        meta: await handle.meta(),
        trace: await handle.read('trace.json', TraceSchema),
        ...(has('minimal.json')
          ? { minimal: await handle.read('minimal.json', MinimalRecipeSchema) }
          : {}),
        ...(has('ranked.json')
          ? { ranked: await handle.read('ranked.json', RankedLineSchema.array()) }
          : {}),
      };
    }
    case 'case.localize': {
      const { id, ...run } = paramsOf(LocalizeParams, params);
      return localizeStored(store, id, io.cwd, run);
    }
    case 'guard.run': {
      const { paths, only } = paramsOf(GuardParams, params);
      return runGuards(paths, only ?? GUARDS, io.cwd);
    }
    case 'case.patches':
      return patchesOf(await store.get(paramsOf(CaseParams, params).id));
    case 'patch.apply': {
      const { id, patchId } = paramsOf(ApplyParams, params);
      return applyPatch(await store.get(id), patchId, io.cwd);
    }
    default:
      throw new MethodNotFound(`Method not found: ${method}`);
  }
}

/** Every saved patch of a case with its gate report, in patch id order. */
async function patchesOf(handle: CaseHandle) {
  const names = await readdir(join(handle.dir, 'patches')).catch(() => [] as string[]);
  const ids = names
    .filter((name) => name.endsWith('.gates.json'))
    .map((name) => name.slice(0, -11));
  return Promise.all(
    ids.sort().map(async (patchId) => ({
      patch: await handle.read(`patches/${patchId}.json`, PatchSchema),
      report: await handle.read(`patches/${patchId}.gates.json`, GateReportSchema),
    })),
  );
}

/**
 * Applies a saved patch to the working tree with `git apply`, only if every gate passed and the
 * diff is still the one the gates checked (its id is a hash of the diff). The case becomes fixed.
 */
async function applyPatch(handle: CaseHandle, patchId: string, cwd: string) {
  const patch = await handle.read(`patches/${patchId}.json`, PatchSchema);
  const report = await handle.read(`patches/${patchId}.gates.json`, GateReportSchema);
  if (!report.allGreen || report.patchId !== patchId) {
    throw new PinpointError('E_PATCH_NOT_GREEN', `patch ${patchId} did not pass every gate`);
  }
  if (patchIdOf(patch.diff) !== patchId) {
    throw new PinpointError(
      'E_PATCH_CHANGED',
      `patch ${patchId} is not the diff the gates checked`,
    );
  }
  await gitApply(cwd, patch.diff);
  await handle.setStatus('fixed');
  return { applied: patchId, files: changedFiles(patch.diff) };
}

function gitApply(cwd: string, diff: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      ['-c', 'core.autocrlf=false', 'apply', '--whitespace=nowarn', '-'],
      // Paths are relative to the project folder even when it sits inside another repository.
      { cwd, windowsHide: true, env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(cwd) } },
      (error, _stdout, stderr) => {
        if (error) reject(new PinpointError('E_PATCH_APPLY', `git apply failed: ${stderr.trim()}`));
        else resolve();
      },
    );
    child.stdin?.end(diff, 'utf8');
  });
}
