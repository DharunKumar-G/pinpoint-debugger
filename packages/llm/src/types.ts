/** One turn of a conversation with a model. */
export type ModelMessage = { role: 'user' | 'assistant'; content: string };

/** What Pinpoint asks a model: plain text in, plain text out. */
export type ModelRequest = {
  system?: string;
  messages: ModelMessage[];
  /** Upper bound on the reply's length in tokens (each provider has its own default). */
  maxTokens?: number;
};

/**
 * A model behind one interface. Only `packages/repair` and `packages/report` may use one; the
 * deterministic gates decide what happens to its output.
 */
export interface ModelProvider {
  /** "anthropic", "openai", "azure", "ollama" or "claude-code" (cassettes key on it). */
  readonly id: string;
  readonly model: string;
  complete(req: ModelRequest): Promise<string>;
}
