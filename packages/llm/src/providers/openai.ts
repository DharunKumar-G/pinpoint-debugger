import { PinpointError } from '@pinpoint/core';
import OpenAI, { AzureOpenAI } from 'openai';
import type { ModelProvider, ModelRequest } from '../types';

export type OpenAiOptions = {
  model: string;
  maxTokens?: number;
  /** Defaults to `new OpenAI()`, which reads OPENAI_API_KEY. */
  client?: OpenAI;
};

export type AzureOptions = {
  /** The Azure deployment name. */
  model: string;
  maxTokens?: number;
  /** Defaults to `new AzureOpenAI({ deployment })`: AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY, OPENAI_API_VERSION. */
  client?: OpenAI;
};

/** OpenAI's chat completions API. */
export function openaiProvider(opts: OpenAiOptions): ModelProvider {
  return chatProvider('openai', opts.model, opts.maxTokens, () => opts.client ?? new OpenAI());
}

/** Azure OpenAI: the same chat completions API on a deployment. */
export function azureProvider(opts: AzureOptions): ModelProvider {
  return chatProvider(
    'azure',
    opts.model,
    opts.maxTokens,
    () => opts.client ?? new AzureOpenAI({ deployment: opts.model }),
  );
}

function chatProvider(
  id: string,
  model: string,
  maxTokens: number | undefined,
  makeClient: () => OpenAI,
): ModelProvider {
  let client: OpenAI | undefined;
  return {
    id,
    model,
    async complete(req: ModelRequest) {
      client ??= makeClient();
      const completion = await client.chat.completions.create({
        model,
        max_completion_tokens: req.maxTokens ?? maxTokens ?? 16_000,
        messages: [
          ...(req.system === undefined ? [] : [{ role: 'system' as const, content: req.system }]),
          ...req.messages,
        ],
      });
      const message = completion.choices[0]?.message;
      if (message?.refusal) {
        throw new PinpointError('E_MODEL_REFUSAL', `${model} declined: ${message.refusal}`);
      }
      return message?.content ?? '';
    },
  };
}
