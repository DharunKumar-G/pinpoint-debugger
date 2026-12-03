import { type FailureSignature, FailureSignatureSchema, PinpointError } from '@pinpoint/core';

/** An app under test: where to send requests, how to reset it, and how to read its last failure. */
export interface Target {
  readonly baseUrl: string;
  reset(): Promise<void>;
  lastFailure(): Promise<FailureSignature | undefined>;
}

/**
 * A target driven over HTTP through the recorder's test-mode routes. Its own calls time out too
 * (`timeoutMs`, default 10 s), so a hung app fails the run instead of stalling it.
 */
export function httpTarget(baseUrl: string, opts: { timeoutMs?: number } = {}): Target {
  const base = baseUrl.replace(/\/+$/, '');
  const timeoutMs = opts.timeoutMs ?? 10_000;

  async function call(method: string, path: string): Promise<Response> {
    const res = await fetch(`${base}${path}`, { method, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      await res.body?.cancel();
      throw new PinpointError(
        'E_TARGET',
        `${method} ${path} answered ${res.status}; is the app in test mode with the Pinpoint recorder?`,
      );
    }
    return res;
  }

  return {
    baseUrl: base,
    async reset() {
      await (await call('POST', '/__pinpoint/reset')).body?.cancel();
    },
    async lastFailure() {
      const res = await call('GET', '/__pinpoint/last-failure');
      if (res.status === 204) return undefined;
      const parsed = FailureSignatureSchema.safeParse(await res.json());
      if (!parsed.success) {
        throw new PinpointError(
          'E_TARGET',
          'GET /__pinpoint/last-failure sent an invalid signature',
          {
            cause: parsed.error,
          },
        );
      }
      return parsed.data;
    },
  };
}
