import { PinpointError } from '@pinpoint/core';
import { z } from 'zod';
import type { ModelProvider } from '../types';

export type OllamaOptions = {
  model: string;
  /** Default http://127.0.0.1:11434. */
  baseUrl?: string;
  maxTokens?: number;
  fetch?: typeof fetch;
};

const ChatReply = z.object({ message: z.object({ content: z.string() }) });

/** A local model through Ollama's /api/chat (no key, works offline). */
export function ollamaProvider(opts: OllamaOptions): ModelProvider {
  const base = (opts.baseUrl ?? 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const doFetch = opts.fetch ?? fetch;
  return {
    id: 'ollama',
    model: opts.model,
    async complete(req) {
      const res = await doFetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: opts.model,
          stream: false,
          messages: [
            ...(req.system === undefined ? [] : [{ role: 'system', content: req.system }]),
            ...req.messages,
          ],
          options: { num_predict: req.maxTokens ?? opts.maxTokens ?? 8_192 },
        }),
      });
      if (!res.ok) {
        throw new PinpointError(
          'E_MODEL',
          `ollama answered ${res.status}: ${(await res.text()).slice(0, 200)}`,
        );
      }
      const parsed = ChatReply.safeParse(await res.json());
      if (!parsed.success) {
        throw new PinpointError('E_MODEL', 'ollama sent a reply without message.content');
      }
      return parsed.data.message.content;
    },
  };
}
