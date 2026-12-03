// A model's reply -> search/replace edits. The reply is data: it is parsed, checked and then
// applied only inside a throwaway worktree, where the gates judge it.
import { PinpointError } from '@pinpoint/core';
import { z } from 'zod';
import { isPrivatePath } from './context';
import type { Edit } from './workspace/worktree';

const ReplySchema = z.object({
  edits: z
    .array(z.object({ file: z.string().min(1), search: z.string(), replace: z.string() }))
    .min(1),
});

/**
 * The edits in a reply of the form {"edits": [{"file", "search", "replace"}], ...}, which may be
 * wrapped in a code fence or prose. Throws E_REPLY_NOT_JSON, E_REPLY_SHAPE or E_EDIT_PATH.
 */
export function parseEdits(text: string): Edit[] {
  const json = jsonObjectIn(text);
  if (json === undefined) {
    throw new PinpointError('E_REPLY_NOT_JSON', 'the reply holds no JSON object');
  }
  const parsed = ReplySchema.safeParse(json);
  if (!parsed.success) {
    throw new PinpointError(
      'E_REPLY_SHAPE',
      'the reply is not {"edits": [{"file", "search", "replace"}, ...]} with at least one edit',
    );
  }
  for (const edit of parsed.data.edits) {
    if (isPrivatePath(edit.file) || edit.file.includes('\\')) {
      throw new PinpointError('E_EDIT_PATH', `${edit.file} is not a project source file`);
    }
  }
  return parsed.data.edits;
}

/** The first parseable JSON object: a fenced block first, else the widest {...} span. */
function jsonObjectIn(text: string): unknown {
  const candidates: string[] = [];
  for (const match of text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)) {
    if (match[1] !== undefined) candidates.push(match[1]);
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start !== -1 && end > start) candidates.push(text.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      const value: unknown = JSON.parse(candidate);
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {
      // try the next candidate
    }
  }
  return undefined;
}
