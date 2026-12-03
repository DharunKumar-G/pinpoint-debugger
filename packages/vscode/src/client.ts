// A JSON-RPC 2.0 client for `pinpoint serve --stdio` (one JSON object per line).
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export type RpcClient = {
  request<T>(method: string, params?: unknown): Promise<T>;
  dispose(): void;
};

/** A failed request: `code` is the PinpointError code when the engine sent one. */
export class RpcError extends Error {
  readonly rpcCode: number;
  readonly code: string | undefined;

  constructor(rpcCode: number, message: string, code?: string) {
    super(message);
    this.name = 'RpcError';
    this.rpcCode = rpcCode;
    this.code = code;
  }
}

type Pending = { resolve(value: unknown): void; reject(error: Error): void };
type Reply = {
  id?: unknown;
  result?: unknown;
  error?: { code: number; message: string; data?: { code?: unknown } };
};

/**
 * A client over two streams: requests go to `input` (the server's stdin), replies come from
 * `output` (its stdout) and are matched to requests by id. When `output` ends, pending requests fail.
 */
export function rpcClient(
  input: { write(text: string): unknown },
  output: NodeJS.ReadableStream,
  onDispose: () => void = () => undefined,
): RpcClient {
  const pending = new Map<number, Pending>();
  let nextId = 1;
  let closed = false;

  const lines = createInterface({ input: output, crlfDelay: Number.POSITIVE_INFINITY });
  lines.on('line', (line) => {
    let reply: Reply;
    try {
      reply = JSON.parse(line) as Reply;
    } catch {
      return; // not a protocol line
    }
    if (typeof reply.id !== 'number') return;
    const waiting = pending.get(reply.id);
    if (waiting === undefined) return;
    pending.delete(reply.id);
    if (reply.error !== undefined) {
      const code = typeof reply.error.data?.code === 'string' ? reply.error.data.code : undefined;
      waiting.reject(new RpcError(reply.error.code, reply.error.message, code));
    } else {
      waiting.resolve(reply.result);
    }
  });
  const close = () => {
    closed = true;
    for (const waiting of pending.values()) waiting.reject(new Error('the engine server closed'));
    pending.clear();
  };
  lines.on('close', close);

  return {
    request<T>(method: string, params?: unknown): Promise<T> {
      if (closed) return Promise.reject(new Error('the engine server closed'));
      const id = nextId;
      nextId += 1;
      return new Promise<T>((resolve, reject) => {
        pending.set(id, { resolve: (value) => resolve(value as T), reject });
        const message = { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) };
        input.write(`${JSON.stringify(message)}\n`);
      });
    },
    dispose() {
      lines.close();
      onDispose();
    },
  };
}

/** Spawns the engine server (`command` with `args`, in `cwd`) and returns a client for it. */
export function connect(command: string, args: readonly string[], cwd: string): RpcClient {
  const child = spawn(command, [...args], { cwd, stdio: ['pipe', 'pipe', 'inherit'] });
  return rpcClient(child.stdin, child.stdout, () => {
    child.stdin.end();
    child.kill();
  });
}
