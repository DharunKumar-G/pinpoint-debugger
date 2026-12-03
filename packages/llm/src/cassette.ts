// LLM cassettes: model calls recorded once by a developer and replayed in tests and CI, so no test
// ever calls a live model. A cassette is one JSON file written with writeJson (sorted keys).
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PinpointError, stableStringify, writeJson } from '@pinpoint/core';
import { z } from 'zod';
import type { ModelProvider, ModelRequest } from './types';

export type CassetteMode = 'replay' | 'record' | 'auto';

const CassetteSchema = z.object({
  version: z.literal(1),
  entries: z.record(
    z.string(),
    z.object({
      provider: z.string(),
      model: z.string(),
      request: z.unknown(),
      response: z.string(),
    }),
  ),
});
type Cassette = z.infer<typeof CassetteSchema>;

/** CRLF and LF prompts are the same request, so a cassette recorded on Windows replays on Linux. */
function normalized(req: ModelRequest): ModelRequest {
  return JSON.parse(JSON.stringify(req).replaceAll('\\r\\n', '\\n')) as ModelRequest;
}

/** The first 16 hex chars of sha256 over the provider, the model and the request (key order free). */
export function cassetteKey(provider: string, model: string, req: ModelRequest): string {
  const text = stableStringify({ model, provider, request: normalized(req) });
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/**
 * Wraps a provider with a cassette file. `replay` answers only from the file and throws
 * E_CASSETTE_MISS otherwise; `record` always calls the provider and stores the answer; `auto`
 * replays a hit and records a miss.
 */
export function withCassette(
  provider: ModelProvider,
  file: string,
  mode: CassetteMode,
): ModelProvider {
  let loaded: Promise<Cassette> | undefined;
  let writes: Promise<void> = Promise.resolve();

  const load = () => {
    loaded ??= readCassette(file);
    return loaded;
  };

  return {
    id: provider.id,
    model: provider.model,
    async complete(req) {
      const key = cassetteKey(provider.id, provider.model, req);
      const cassette = await load();
      const hit = cassette.entries[key];
      if (hit !== undefined && mode !== 'record') return hit.response;
      if (mode === 'replay') {
        throw new PinpointError(
          'E_CASSETTE_MISS',
          `no recorded answer for request ${key} (${provider.id}:${provider.model}) in ${file}; ` +
            're-record it with a model (pinpoint fix ... --cassette <file> --record)',
        );
      }
      const response = await provider.complete(req);
      cassette.entries[key] = {
        provider: provider.id,
        model: provider.model,
        request: normalized(req),
        response,
      };
      // Calls may run in parallel; write one at a time, each with every entry so far.
      writes = writes.then(() => writeJson(file, cassette));
      await writes;
      return response;
    },
  };
}

async function readCassette(file: string): Promise<Cassette> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { version: 1, entries: {} };
    }
    throw error;
  }
  const parsed = CassetteSchema.safeParse(JSON.parse(text));
  if (!parsed.success) {
    throw new PinpointError('E_SCHEMA', `${file} is not a Pinpoint cassette`, {
      cause: parsed.error,
    });
  }
  return parsed.data;
}
