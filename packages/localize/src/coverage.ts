import { type LineHits, LineHitsSchema, PinpointError } from '@pinpoint/core';
import type { CoverageProbe, Target } from '@pinpoint/replay';

const TIMEOUT_MS = 30_000;

async function post(target: Target, path: string): Promise<Response> {
  const res = await fetch(`${target.baseUrl}${path}`, {
    method: 'POST',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new PinpointError(
      'E_TARGET',
      `POST ${path} answered ${res.status}; is the app in test mode with the Pinpoint recorder?`,
    );
  }
  return res;
}

/** Drops the app's coverage counts so far (POST /__pinpoint/coverage/start). */
export async function startCoverage(target: Target): Promise<void> {
  await (await post(target, '/__pinpoint/coverage/start')).body?.cancel();
}

/** The app's line hits since the last start or take (POST /__pinpoint/coverage/take). */
export async function takeCoverage(target: Target): Promise<LineHits> {
  const parsed = LineHitsSchema.safeParse(
    await (await post(target, '/__pinpoint/coverage/take')).json(),
  );
  if (!parsed.success) {
    throw new PinpointError('E_TARGET', 'POST /__pinpoint/coverage/take sent invalid line hits', {
      cause: parsed.error,
    });
  }
  return parsed.data;
}

/** A coverage probe for the tester and shrinkCase, over the recorder's coverage routes. */
export function coverageProbe(target: Target): CoverageProbe {
  return { start: () => startCoverage(target), take: () => takeCoverage(target) };
}
