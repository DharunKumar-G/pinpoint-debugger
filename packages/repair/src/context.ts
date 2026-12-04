// The repair context pack: the evidence a model sees when it drafts a patch. Only evidence from the
// case folder and the suspect source lines go in. The answer key (BUGS.md), env files, the case
// store and anything outside the project root never do, and secret-looking fields are redacted.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type CaseHandle,
  type FailureSignature,
  type Finding,
  FindingSchema,
  type HttpStep,
  type Isolation,
  IsolationSchema,
  isSecretKey,
  MinimalRecipeSchema,
  PinpointError,
  type Predicate,
  PredicateSchema,
  RankedLineSchema,
  type Step,
  stableStringify,
  TraceSchema,
  type UiStep,
} from '@pinpoint/core';
import { type ContextEntry, contextPack } from '@pinpoint/localize';
import type { z } from 'zod';

/** A recipe step without its time: `t` is wall-clock dependent and means nothing to a model. */
export type ContextStep = Omit<HttpStep, 't'> | Omit<UiStep, 't'>;

/**
 * The evidence a model sees. Nothing in it depends on when or where the case was recorded (no
 * case id, no step times), so the same case always gives the same prompt and cassettes replay.
 */
export type RepairContext = {
  signature: FailureSignature;
  /** The minimal recipe (or the whole trace before a shrink), secrets redacted. */
  recipe: ContextStep[];
  /** Top suspects with their code, most suspicious first. */
  suspects: ContextEntry[];
  isolation?: Isolation;
  findings: Finding[];
  /** Values at the failure: the top input predicates (predicates.json), as sentences. */
  values?: string[];
};

export const REDACTED = '<redacted>';
const DEFAULT_BUDGET = 24_000;
const SUSPECTS = 5;
const VALUES = 3;
const OP_TEXT: Record<Predicate['op'], string> = {
  '==0': '== 0',
  '<0': '< 0',
  '>0': '> 0',
  empty: 'is empty',
  nonempty: 'is not empty',
};
/** Lines kept around a suspect line when its whole function does not fit the budget. */
const TRIM_RADII = [10, 5, 2];

/** Paths that must never reach a model, whatever ranks them. */
export function isPrivatePath(file: string): boolean {
  const posix = file.replaceAll('\\', '/');
  if (posix.startsWith('/') || /^[A-Za-z]:/.test(posix)) return true;
  const parts = posix.split('/');
  if (parts.includes('..') || parts.includes('.pinpoint') || parts.includes('node_modules')) {
    return true;
  }
  const name = parts.at(-1) ?? '';
  return /^bugs\.md$/i.test(name) || /^\.env/i.test(name);
}

/**
 * Builds the context for a case. The serialised context stays within `budgetChars` where it can:
 * lower suspects go first, then findings, then the top suspect's code shrinks to the lines around
 * it. The same case always gives the same context.
 */
export async function buildContext(
  handle: CaseHandle,
  root: string,
  opts: { budgetChars?: number } = {},
): Promise<RepairContext> {
  const budget = opts.budgetChars ?? DEFAULT_BUDGET;
  const meta = await handle.meta();
  const trace = await handle.read('trace.json', TraceSchema);
  const signature = meta.signature ?? trace.failure;
  if (signature === undefined) {
    throw new PinpointError('E_NO_FAILURE', `case ${handle.id} has no failure signature`);
  }
  const minimal = await optional(handle, 'minimal.json', MinimalRecipeSchema);
  const ranked = (await optional(handle, 'ranked.json', RankedLineSchema.array())) ?? [];
  const isolation = await optional(handle, 'isolation.json', IsolationSchema);
  const findings = ((await optional(handle, 'findings.json', FindingSchema.array())) ?? []).filter(
    (finding) => !isPrivatePath(finding.file),
  );
  const values = ((await optional(handle, 'predicates.json', PredicateSchema.array())) ?? [])
    .filter((predicate) => !isSecretKey(predicate.pointer.split('/').at(-1) ?? ''))
    .slice(0, VALUES)
    .map(describePredicate);
  const suspects = await contextPack(
    ranked.filter((line) => !isPrivatePath(line.file)),
    root,
    SUSPECTS,
  );

  const ctx: RepairContext = {
    signature,
    recipe: (minimal?.steps ?? trace.steps).map(redactStep),
    suspects,
    ...(isolation === undefined ? {} : { isolation }),
    findings,
    ...(values.length === 0 ? {} : { values }),
  };
  return fitBudget(ctx, root, budget);
}

async function fitBudget(ctx: RepairContext, root: string, budget: number): Promise<RepairContext> {
  const size = (c: RepairContext) => stableStringify(c).length;
  const fitted = { ...ctx, suspects: [...ctx.suspects], findings: [...ctx.findings] };
  while (size(fitted) > budget && fitted.suspects.length > 1) fitted.suspects.pop();
  while (size(fitted) > budget && fitted.findings.length > 0) fitted.findings.pop();
  const top = fitted.suspects[0];
  if (top === undefined || size(fitted) <= budget) return fitted;
  const lines = (await readFile(join(root, top.file), 'utf8')).split(/\r?\n/);
  for (const radius of TRIM_RADII) {
    const from = Math.max(1, top.line - radius);
    const to = Math.min(lines.length, top.line + radius);
    fitted.suspects[0] = { ...top, snippet: lines.slice(from - 1, to).join('\n') };
    if (size(fitted) <= budget) break;
  }
  return fitted;
}

/** "PATCH /api/cart/{cartId}/items/{id} body /qty == 0: true in 4 of 4 failing runs, ...". */
function describePredicate(p: Predicate): string {
  return `${p.stepRoute} body ${p.pointer} ${OP_TEXT[p.op]}: true in ${p.failTrue} of ${p.failObserved} failing runs, ${p.passTrue} of ${p.passObserved} passing runs`;
}

function redactStep(step: Step): ContextStep {
  const { t: _t, ...rest } = step;
  if (rest.kind !== 'http') return rest;
  return {
    ...rest,
    ...(rest.body === undefined ? {} : { body: redact(rest.body) }),
    ...(rest.response === undefined
      ? {}
      : {
          response: {
            ...rest.response,
            ...(rest.response.body === undefined ? {} : { body: redact(rest.response.body) }),
          },
        }),
  };
}

/** Replaces the value of every secret-looking key (password, token, apiKey...) at any depth. */
function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [key, isSecretKey(key) ? REDACTED : redact(inner)]),
  );
}

async function optional<T>(
  handle: CaseHandle,
  name: string,
  schema: z.ZodType<T>,
): Promise<T | undefined> {
  try {
    return await handle.read(name, schema);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}
