import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import {
  type CaseStore,
  MinimalRecipeSchema,
  openCaseStore,
  RankedLineSchema,
  TraceSchema,
} from '@pinpoint/core';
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
 * root? }, guard.run { paths, only? }. Requests run concurrently; a request without an id is a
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
    default:
      throw new MethodNotFound(`Method not found: ${method}`);
  }
}
