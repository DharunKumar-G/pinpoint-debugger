import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { PinpointError } from './errors';

/**
 * JSON with keys sorted at every level, 2-space indent, LF line endings and a trailing newline,
 * so the same data always gives the same bytes. (As in any JS object, integer-like keys such as
 * line numbers come first, in numeric order.)
 */
export function stableStringify(data: unknown): string {
  const text = JSON.stringify(data, sortKeys, 2);
  if (text === undefined) {
    throw new PinpointError('E_NOT_JSON', `a ${typeof data} cannot be written as JSON`);
  }
  return `${text}\n`;
}

function sortKeys(_key: string, value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The only way Pinpoint persists JSON. Creates the parent folder if needed. */
export async function writeJson(file: string, data: unknown): Promise<void> {
  const text = stableStringify(data);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, 'utf8');
}

/** U+FEFF, which some Windows editors put at the start of a UTF-8 file. */
const BYTE_ORDER_MARK = 0xfeff;

/** Reads and validates a JSON file; malformed or off-schema data throws PinpointError E_SCHEMA. */
export async function readJson<T>(file: string, schema: z.ZodType<T>): Promise<T> {
  const text = await readFile(file, 'utf8');
  let data: unknown;
  try {
    data = JSON.parse(text.charCodeAt(0) === BYTE_ORDER_MARK ? text.slice(1) : text);
  } catch (error) {
    throw new PinpointError('E_SCHEMA', `${file} is not valid JSON`, { cause: error });
  }
  const result = schema.safeParse(data);
  if (!result.success) {
    const detail = z.prettifyError(result.error);
    throw new PinpointError('E_SCHEMA', `${file} does not match its schema:\n${detail}`, {
      cause: result.error,
    });
  }
  return result.data;
}
