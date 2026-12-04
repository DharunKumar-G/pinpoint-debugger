import { type CrashSite, CrashSiteSchema, PinpointError } from '@pinpoint/core';
import type { Target } from '@pinpoint/replay';

export { crashSites } from '@pinpoint/core';

const TIMEOUT_MS = 10_000;

/**
 * The crash sites (in-app frames with lines, innermost first) of the app's most recent failure
 * with this signature hash, from the recorder's test-mode route; [] when it has seen none.
 */
export async function fetchCrashSites(target: Target, hash: string): Promise<CrashSite[]> {
  const path = `/__pinpoint/last-crash-site?hash=${encodeURIComponent(hash)}`;
  const res = await fetch(`${target.baseUrl}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) {
    await res.body?.cancel();
    throw new PinpointError(
      'E_TARGET',
      `GET ${path} answered ${res.status}; is the app in test mode with the Pinpoint recorder?`,
    );
  }
  const parsed = CrashSiteSchema.array().safeParse(await res.json());
  if (!parsed.success) {
    throw new PinpointError('E_TARGET', `GET ${path} sent invalid crash sites`, {
      cause: parsed.error,
    });
  }
  return parsed.data;
}
