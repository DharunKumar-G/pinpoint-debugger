// JSON-RPC 2.0 over newline-delimited JSON (one object per line), as `pinpoint serve --stdio` speaks it.
import { PinpointError } from '@pinpoint/core';
import { z } from 'zod';

export type RpcId = string | number | null;

export type RpcResponse =
  | { jsonrpc: '2.0'; id: RpcId; result: unknown }
  | { jsonrpc: '2.0'; id: RpcId; error: { code: number; message: string; data?: unknown } };

export const RPC_ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  /** A PinpointError; `data.code` holds its code. */
  pinpoint: -32000,
} as const;

const RequestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string(),
  params: z.unknown().optional(),
});

export type RpcRequest = z.infer<typeof RequestSchema>;

/** Thrown by a method when its params don't match; becomes -32602. */
export class InvalidParams extends Error {}

/** Thrown when there is no such method; becomes -32601. */
export class MethodNotFound extends Error {}

/** One line of input: a request, or the error response to send instead. */
export function parseRequest(line: string): RpcRequest | RpcResponse {
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    return errorResponse(null, RPC_ERRORS.parse, 'Parse error');
  }
  const request = RequestSchema.safeParse(data);
  if (!request.success) {
    const id = (data as { id?: unknown } | null)?.id;
    const knownId = typeof id === 'string' || typeof id === 'number' ? id : null;
    return errorResponse(knownId, RPC_ERRORS.invalidRequest, 'Invalid Request');
  }
  return request.data;
}

export function isResponse(value: RpcRequest | RpcResponse): value is RpcResponse {
  return 'result' in value || 'error' in value;
}

export function resultResponse(id: RpcId, result: unknown): RpcResponse {
  return { jsonrpc: '2.0', id, result };
}

export function errorResponse(
  id: RpcId,
  code: number,
  message: string,
  data?: unknown,
): RpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } };
}

/** The response for an error a method threw. */
export function responseForError(id: RpcId, error: unknown): RpcResponse {
  if (error instanceof PinpointError) {
    return errorResponse(id, RPC_ERRORS.pinpoint, error.message, { code: error.code });
  }
  if (error instanceof MethodNotFound) {
    return errorResponse(id, RPC_ERRORS.methodNotFound, error.message);
  }
  if (error instanceof InvalidParams) {
    return errorResponse(id, RPC_ERRORS.invalidParams, error.message);
  }
  return errorResponse(
    id,
    RPC_ERRORS.internal,
    error instanceof Error ? error.message : String(error),
  );
}

/** Validates params with a schema; a mismatch throws InvalidParams. */
export function paramsOf<T>(schema: z.ZodType<T>, params: unknown): T {
  const parsed = schema.safeParse(params ?? {});
  if (!parsed.success) {
    throw new InvalidParams(
      `Invalid params: ${parsed.error.issues.map((issue) => `${issue.path.join('.') || 'params'} ${issue.message}`).join('; ')}`,
    );
  }
  return parsed.data;
}
