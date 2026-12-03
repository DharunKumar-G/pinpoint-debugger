import type Anthropic from '@anthropic-ai/sdk';
import type OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';
import {
  anthropicProvider,
  azureProvider,
  claudeCodeProvider,
  type ModelRequest,
  ollamaProvider,
  openaiProvider,
  type ProcessResult,
} from '../src/index';

const REQ: ModelRequest = {
  system: 'You fix bugs.',
  messages: [{ role: 'user', content: 'Fix it.' }],
  maxTokens: 100,
};

describe('providers (no live calls)', () => {
  it('anthropic: sends effort, fallbacks and the beta, and joins the text blocks', async () => {
    const create = vi.fn(async () => ({
      stop_reason: 'end_turn',
      content: [
        { type: 'thinking', thinking: '' },
        { type: 'text', text: 'a' },
        { type: 'text', text: 'b' },
      ],
    }));
    const client = { beta: { messages: { create } } } as unknown as Anthropic;
    const provider = anthropicProvider({ client });
    expect(provider.model).toBe('claude-opus-5-5');
    expect(await provider.complete(REQ)).toBe('ab');
    expect(create).toHaveBeenCalledWith({
      model: 'claude-opus-5-5',
      max_tokens: 100,
      system: 'You fix bugs.',
      messages: REQ.messages,
      output_config: { effort: 'high' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
  });

  it('anthropic: a refusal throws E_MODEL_REFUSAL', async () => {
    const create = async () => ({ stop_reason: 'refusal', content: [] });
    const client = { beta: { messages: { create } } } as unknown as Anthropic;
    await expect(anthropicProvider({ client }).complete(REQ)).rejects.toMatchObject({
      code: 'E_MODEL_REFUSAL',
    });
  });

  it('openai and azure: system first, reply content back', async () => {
    for (const make of [openaiProvider, azureProvider]) {
      const create = vi.fn(async () => ({ choices: [{ message: { content: 'patched' } }] }));
      const client = { chat: { completions: { create } } } as unknown as OpenAI;
      expect(await make({ model: 'm1', client }).complete(REQ)).toBe('patched');
      expect(create).toHaveBeenCalledWith({
        model: 'm1',
        max_completion_tokens: 100,
        messages: [
          { role: 'system', content: 'You fix bugs.' },
          { role: 'user', content: 'Fix it.' },
        ],
      });
    }
  });

  it('ollama: posts to /api/chat without streaming', async () => {
    const fake = vi.fn(async () => Response.json({ message: { content: 'ok' } }));
    const provider = ollamaProvider({ model: 'qwen', fetch: fake as unknown as typeof fetch });
    expect(await provider.complete(REQ)).toBe('ok');
    const [url, init] = fake.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:11434/api/chat');
    expect(JSON.parse(String(init.body))).toMatchObject({ model: 'qwen', stream: false });
  });

  it('claude-code: runs claude -p with no tools and reads result', async () => {
    const run = vi.fn(
      async (): Promise<ProcessResult> => ({
        code: 0,
        stdout: JSON.stringify({ type: 'result', is_error: false, result: 'done' }),
        stderr: '',
      }),
    );
    const provider = claudeCodeProvider({ run });
    expect(provider.model).toBe('claude-opus-5-5');
    expect(await provider.complete(REQ)).toBe('done');
    const [command, args, opts] = run.mock.calls[0] as unknown as [
      string,
      string[],
      { input: string; env: Record<string, string | undefined> },
    ];
    expect(command).toBe('claude');
    expect(args).toEqual(
      expect.arrayContaining(['-p', '--output-format', 'json', '--model', 'claude-opus-5-5']),
    );
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(opts.input).toBe('Fix it.');
    expect(opts.env.CLAUDECODE).toBeUndefined();
  });

  it('claude-code: a failed run throws with its stderr', async () => {
    const run = async (): Promise<ProcessResult> => ({
      code: 1,
      stdout: '',
      stderr: 'not logged in',
    });
    await expect(claudeCodeProvider({ run }).complete(REQ)).rejects.toThrow(/not logged in/);
  });

  it('claude-code: a multi-turn request becomes one transcript', async () => {
    const run = vi.fn(
      async (): Promise<ProcessResult> => ({
        code: 0,
        stdout: JSON.stringify({ is_error: false, result: 'x' }),
        stderr: '',
      }),
    );
    await claudeCodeProvider({ run }).complete({
      messages: [
        { role: 'user', content: 'one' },
        { role: 'assistant', content: 'two' },
        { role: 'user', content: 'three' },
      ],
    });
    const opts = (run.mock.calls[0] as unknown as [string, string[], { input: string }])[2];
    expect(opts.input).toBe('User:\none\n\nAssistant:\ntwo\n\nUser:\nthree');
  });
});
