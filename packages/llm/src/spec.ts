import { PinpointError } from '@pinpoint/core';
import { ANTHROPIC_DEFAULT_MODEL, anthropicProvider } from './providers/anthropic';
import { CLAUDE_CODE_DEFAULT_MODEL, claudeCodeProvider } from './providers/claude-code';
import { ollamaProvider } from './providers/ollama';
import { azureProvider, openaiProvider } from './providers/openai';
import type { ModelProvider } from './types';

export const PROVIDERS = ['anthropic', 'openai', 'azure', 'ollama', 'claude-code'] as const;
export type ProviderName = (typeof PROVIDERS)[number];
export type ModelSpec = { provider: ProviderName; model: string };

const DEFAULT_MODELS: Partial<Record<ProviderName, string>> = {
  anthropic: ANTHROPIC_DEFAULT_MODEL,
  'claude-code': CLAUDE_CODE_DEFAULT_MODEL,
};

/** "provider" or "provider:model"; the model may itself contain colons ("ollama:qwen3:30b"). */
export function parseModelSpec(spec: string): ModelSpec {
  const at = spec.indexOf(':');
  const name = at === -1 ? spec : spec.slice(0, at);
  const model = at === -1 ? undefined : spec.slice(at + 1);
  if (!(PROVIDERS as readonly string[]).includes(name)) {
    throw new PinpointError(
      'E_MODEL_SPEC',
      `unknown model provider "${name}"; use one of ${PROVIDERS.join(', ')}`,
    );
  }
  const provider = name as ProviderName;
  const chosen = model || DEFAULT_MODELS[provider];
  if (chosen === undefined) {
    throw new PinpointError('E_MODEL_SPEC', `${provider} needs a model: ${provider}:<model>`);
  }
  return { provider, model: chosen };
}

/** The provider for a spec, with its default client (keys come from the environment at call time). */
export function providerFromSpec(spec: string): ModelProvider {
  const { provider, model } = parseModelSpec(spec);
  switch (provider) {
    case 'anthropic':
      return anthropicProvider({ model });
    case 'openai':
      return openaiProvider({ model });
    case 'azure':
      return azureProvider({ model });
    case 'ollama':
      return ollamaProvider({ model });
    case 'claude-code':
      return claudeCodeProvider({ model });
  }
}
