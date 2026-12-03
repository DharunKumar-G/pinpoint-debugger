// Explorer failures -> Pinpoint cases. Each chain is replayed once as sent (keeping the responses,
// so ids can be bound), templatized like a recording, and replayed again; only a chain that fails
// again becomes a case, with the failure signature its replay produced.
import type { CaseStore, HttpStep, Trace } from '@pinpoint/core';
import { type RecordedHttp, templatize } from '@pinpoint/recorder';
import { runSteps, type Target } from '@pinpoint/replay';
import type { ExploreFailure } from './schemathesis';

export type ImportResult = {
  created: string[];
  skipped: { operation: string; reason: string }[];
};

const TIMEOUT_MS = 5_000;

export async function importFailures(
  store: CaseStore,
  failures: readonly ExploreFailure[],
  target: Target,
): Promise<ImportResult> {
  const result: ImportResult = { created: [], skipped: [] };
  for (const [index, failure] of failures.entries()) {
    const skip = (reason: string) => result.skipped.push({ operation: failure.operation, reason });
    if (failure.requests.some((request) => request.rawBody)) {
      skip('a request body is not JSON');
      continue;
    }
    const concrete: HttpStep[] = failure.requests.map((request, i) => ({
      id: `s${String(i + 1).padStart(4, '0')}`,
      kind: 'http',
      t: i * 10,
      method: request.method,
      path: request.path,
      ...(request.body === undefined ? {} : { body: request.body }),
    }));
    await target.reset();
    const sent = await runSteps(concrete, target, { timeoutMs: TIMEOUT_MS, keepResponses: true });
    const recorded: RecordedHttp[] = concrete.map((step) => ({
      id: step.id,
      t: step.t,
      method: step.method,
      path: step.path,
      ...(step.body === undefined ? {} : { body: step.body }),
      response: sent.responses?.[step.id] ?? { status: 0 },
    }));
    const { steps, deps } = templatize(recorded);
    await target.reset();
    const again = await runSteps(steps, target, { timeoutMs: TIMEOUT_MS });
    if (again.failure === undefined) {
      skip('did not reproduce');
      continue;
    }
    const trace: Trace = {
      schemaVersion: 1,
      sessionId: `explore-${index + 1}`,
      app: { name: 'explore', baseUrl: target.baseUrl },
      steps,
      deps,
      failure: again.failure,
    };
    result.created.push((await store.create(trace, again.failure)).id);
  }
  return result;
}
