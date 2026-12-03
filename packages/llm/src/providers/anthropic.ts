import Anthropic from '@anthropic-ai/sdk';
import { PinpointError } from '@pinpoint/core';
import type { ModelProvider } from '../types';

export const ANTHROPIC_DEFAULT_MODEL = 'claude-opus-5-5';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export type AnthropicOptions = {
  model?: string;
  /** Thinking depth; set explicitly because claude-opus-5-5 defaults to medium. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  maxTokens?: number;
  /** Defaults to `new Anthropic()`, which reads ANTHROPIC_API_KEY or an `ant auth login` profile. */
  client?: Anthropic;
};

/**
 * Claude through the official SDK. A policy decline is re-run server side on a fallback model
 * (`fallbacks: "default"`); a refusal that still comes back throws E_MODEL_REFUSAL.
 */
export function anthropicProvider(opts: AnthropicOptions = {}): ModelProvider {
  const model = opts.model ?? ANTHROPIC_DEFAULT_MODEL;
  let client = opts.client;
  return {
    id: 'anthropic',
    model,
    async complete(req) {
      client ??= new Anthropic();
      const response = await client.beta.messages.create({
        model,
        max_tokens: req.maxTokens ?? opts.maxTokens ?? 16_000,
        ...(req.system === undefined ? {} : { system: req.system }),
        messages: req.messages,
        output_config: { effort: opts.effort ?? 'high' },
        betas: [FALLBACK_BETA],
        fallbacks: 'default',
      });
      if (response.stop_reason === 'refusal') {
        throw new PinpointError('E_MODEL_REFUSAL', `${model} declined the request`);
      }
      return response.content
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('');
    },
  };
}
