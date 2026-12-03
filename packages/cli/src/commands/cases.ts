import { type CaseStore, type FailureSignature, TraceSchema } from '@pinpoint/core';
import type { CliIO } from '../main';

/** `<type>: <message>` on one line, safe for a tab-separated table. */
export function signatureText(signature: FailureSignature | undefined): string {
  if (signature === undefined) return '-';
  return `${signature.type ?? signature.kind}: ${signature.message}`.replace(/\s+/g, ' ');
}

/** One line per case, newest first: ID, STATUS, STEPS, SIGNATURE. */
export async function casesCommand(store: CaseStore, io: CliIO): Promise<number> {
  const rows = await Promise.all(
    (await store.list()).map(async (meta) => {
      const trace = await (await store.get(meta.id)).read('trace.json', TraceSchema);
      return { meta, steps: trace.steps.length };
    }),
  );
  const newestFirst = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
  rows.sort(
    (a, b) => newestFirst(a.meta.createdAt, b.meta.createdAt) || newestFirst(a.meta.id, b.meta.id),
  );
  io.stdout.write('ID\tSTATUS\tSTEPS\tSIGNATURE\n');
  for (const { meta, steps } of rows) {
    io.stdout.write(`${meta.id}\t${meta.status}\t${steps}\t${signatureText(meta.signature)}\n`);
  }
  return 0;
}
