import { type CaseStore, TraceSchema } from '@pinpoint/core';
import type { CliIO } from '../main';
import { signatureText } from './cases';

/** One case as `key: value` lines: id, status, steps, signature, frames. */
export async function showCommand(store: CaseStore, id: string, io: CliIO): Promise<number> {
  const handle = await store.get(id);
  const meta = await handle.meta();
  const trace = await handle.read('trace.json', TraceSchema);
  const signature = meta.signature ?? trace.failure;
  const lines = [
    `id: ${meta.id}`,
    `status: ${meta.status}`,
    `steps: ${trace.steps.length}`,
    `signature: ${signatureText(signature)}`,
    `frames: ${signature?.frames.join(', ') || '-'}`,
  ];
  io.stdout.write(`${lines.join('\n')}\n`);
  return 0;
}
