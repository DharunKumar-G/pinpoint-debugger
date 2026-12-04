import type { Rng } from '@pinpoint/core';

/** One user's requests, tagged with a recorder session id. */
export type SessionClient = {
  send(method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown }>;
  /** Sends and expects a 2xx answer; returns the JSON body. */
  ok<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<T>;
  /** Sends the request that should fail, and checks that the app answered 500. */
  crash(method: string, path: string, body?: unknown): Promise<void>;
  readonly requests: number;
};

/** A recorded session: realistic traffic that ends with one bug's trigger. */
export type Session = (client: SessionClient, rng: Rng) => Promise<void>;

export function sessionClient(baseUrl: string, sessionId: string): SessionClient {
  let requests = 0;
  async function send(method: string, path: string, body?: unknown) {
    requests += 1;
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-pinpoint-session': sessionId },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    let json: unknown;
    try {
      json = text === '' ? undefined : JSON.parse(text);
    } catch {
      json = text;
    }
    return { status: res.status, json };
  }
  return {
    send,
    async ok<T>(method: string, path: string, body?: unknown) {
      const res = await send(method, path, body);
      if (res.status >= 300) throw new Error(`${method} ${path} answered ${res.status}`);
      return res.json as T;
    },
    async crash(method: string, path: string, body?: unknown) {
      const res = await send(method, path, body);
      if (res.status !== 500) throw new Error(`${method} ${path} answered ${res.status}, not 500`);
    },
    get requests() {
      return requests;
    },
  };
}

export function pick<T>(rng: Rng, items: readonly T[]): T {
  const item = items[Math.floor(rng.next() * items.length)];
  if (item === undefined) throw new Error('pick from an empty list');
  return item;
}

export const between = (rng: Rng, low: number, high: number): number =>
  low + Math.floor(rng.next() * (high - low + 1));

/** Requests per recorded session before the trigger: 40 to 70, so with it 41 to 80. */
export const sessionLength = (rng: Rng): number => between(rng, 40, 70);
