import { describe, expect, it } from 'vitest';
import { parseModelSpec, providerFromSpec } from '../src/index';

describe('model specs', () => {
  it('parses provider:model, with defaults for anthropic and claude-code', () => {
    expect(parseModelSpec('anthropic')).toEqual({
      provider: 'anthropic',
      model: 'claude-opus-5-5',
    });
    expect(parseModelSpec('claude-code:claude-sonnet-5-5')).toEqual({
      provider: 'claude-code',
      model: 'claude-sonnet-5-5',
    });
    expect(parseModelSpec('ollama:qwen3-coder:30b')).toEqual({
      provider: 'ollama',
      model: 'qwen3-coder:30b',
    });
  });

  it('rejects unknown providers and a missing model where there is no default', () => {
    expect(() => parseModelSpec('gemini:x')).toThrow(
      expect.objectContaining({ code: 'E_MODEL_SPEC' }),
    );
    expect(() => parseModelSpec('openai')).toThrow(/needs a model/);
  });

  it('builds the provider the spec names', () => {
    expect(providerFromSpec('ollama:qwen').id).toBe('ollama');
    expect(providerFromSpec('claude-code').model).toBe('claude-opus-5-5');
  });
});
