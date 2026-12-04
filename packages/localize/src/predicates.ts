// Input value predicates scored with statistical debugging.
//
// Paper: B. Liblit, M. Naik, A. X. Zheng, A. Aiken and M. I. Jordan, "Scalable Statistical Bug
//        Isolation", PLDI 2005, section 3: Failure(P) = F(P) / (S(P) + F(P)),
//        Context(P) = F(P observed) / (S(P observed) + F(P observed)), Increase(P) = Failure - Context,
//        Importance(P) = 2 / (1 / Increase(P) + 1 / (log F(P) / log NumF)).
// Reimplemented (research/registry.yaml `stat-predicates`). Liblit instruments the program; here the
// predicates are over the request bodies the runs sent (plan correction 3): for each route and JSON
// Pointer, numbers give ==0, <0 and >0, strings and arrays give empty and nonempty. One change from
// the paper: a run's truth is decided by the LAST value it sent at that route and pointer, not by
// "true at least once". ddmin's first runs are long, so "at least once" made qty > 0 true in every
// failing run that also set another item, and the state the failing request saw is the last write.
import type { Predicate, RunRecord, Step, Trace } from '@pinpoint/core';
import { compareText } from './spectrum';

type Op = Predicate['op'];
type Counts = { failTrue: number; passTrue: number; failObserved: number; passObserved: number };

const NUMBER_OPS: readonly Op[] = ['==0', '<0', '>0'];
const SIZE_OPS: readonly Op[] = ['empty', 'nonempty'];
const TEMPLATE = /^\{\{[A-Za-z_$][\w$]*\}\}$/;
const BOUND_VAR = /^\{\{([A-Za-z_$][\w$]*)\}\}$/;
const ID_LIKE = /\d/;
/** Templatize numbers repeated vars: cartId, cartId_2, ... are one route. */
const VAR_SUFFIX = /_\d+$/;

/**
 * The predicates whose Increase is positive, most important first (then by route, pointer, op).
 * Runs that are UNRESOLVED do not count. A run's values come from `replayed` when it holds the
 * run's steps (value shrinking changes values but keeps step ids), else from the trace.
 */
export function valuePredicates(
  trace: Trace,
  runs: readonly RunRecord[],
  replayed: ReadonlyMap<string, readonly Step[]> = new Map(),
): Predicate[] {
  const byId = new Map(trace.steps.map((step) => [step.id, step]));
  const counts = new Map<string, Counts>();
  let failing = 0;
  for (const run of runs) {
    if (run.verdict === 'UNRESOLVED') continue;
    const fail = run.verdict === 'FAIL';
    if (fail) failing += 1;
    const steps =
      replayed.get(run.id) ??
      run.stepIds.flatMap((id) => {
        const step = byId.get(id);
        return step === undefined ? [] : [step];
      });
    // The last value each route sent at each pointer: what the app was left with.
    const last = new Map<string, number | string | unknown[]>();
    for (const step of steps) {
      if (step.kind !== 'http' || step.body === undefined) continue;
      const route = `${step.method} ${routeOf(step.path)}`;
      for (const [pointer, value] of leaves(step.body, '')) {
        last.set(JSON.stringify([route, pointer]), value);
      }
    }
    const observed = new Set<string>();
    const truths = new Set<string>();
    for (const [site, value] of last) {
      const [route, pointer] = JSON.parse(site) as [string, string];
      for (const op of typeof value === 'number' ? NUMBER_OPS : SIZE_OPS) {
        const key = JSON.stringify([route, pointer, op]);
        observed.add(key);
        if (holds(op, value)) truths.add(key);
      }
    }
    for (const key of observed) {
      const entry = counts.get(key) ?? {
        failTrue: 0,
        passTrue: 0,
        failObserved: 0,
        passObserved: 0,
      };
      if (fail) entry.failObserved += 1;
      else entry.passObserved += 1;
      if (truths.has(key)) {
        if (fail) entry.failTrue += 1;
        else entry.passTrue += 1;
      }
      counts.set(key, entry);
    }
  }

  const predicates: Predicate[] = [];
  for (const [key, c] of counts) {
    if (c.failTrue === 0) continue;
    const failure = c.failTrue / (c.failTrue + c.passTrue);
    const context = c.failObserved / (c.failObserved + c.passObserved);
    const increase = failure - context;
    if (!(increase > 0)) continue;
    const [stepRoute, pointer, op] = JSON.parse(key) as [string, string, Op];
    predicates.push({
      stepRoute,
      pointer,
      op,
      ...c,
      increase,
      importance: importance(increase, c.failTrue, failing),
    });
  }
  return predicates.sort(
    (a, b) =>
      b.importance - a.importance ||
      compareText(a.stepRoute, b.stepRoute) ||
      compareText(a.pointer, b.pointer) ||
      compareText(a.op, b.op),
  );
}

/**
 * Harmonic mean of Increase and log F(P) / log NumF. With one failing run, log NumF is 0; the
 * predicate was true in every failing run, so that term counts as 1.
 */
function importance(increase: number, failTrue: number, failing: number): number {
  const sensitivity = failing > 1 ? Math.log(failTrue) / Math.log(failing) : 1;
  if (sensitivity <= 0) return 0;
  return 2 / (1 / increase + 1 / sensitivity);
}

/** "/api/cart/{{cartId_2}}/items/p1?x=1" -> "/api/cart/{cartId}/items/{id}". */
function routeOf(path: string): string {
  return (path.split('?')[0] ?? '')
    .split('/')
    .map((segment) => {
      const bound = BOUND_VAR.exec(segment);
      if (bound) return `{${bound[1]?.replace(VAR_SUFFIX, '')}}`;
      return ID_LIKE.test(segment) ? '{id}' : segment;
    })
    .join('/');
}

/** Numbers, strings and arrays in a body by JSON Pointer; template strings ("{{cartId}}") skipped. */
function* leaves(
  value: unknown,
  pointer: string,
): Generator<[string, number | string | unknown[]]> {
  if (typeof value === 'number' && Number.isFinite(value)) yield [pointer, value];
  else if (typeof value === 'string') {
    if (!TEMPLATE.test(value)) yield [pointer, value];
  } else if (Array.isArray(value)) {
    yield [pointer, value];
  } else if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value).sort(compareText)) {
      const escaped = key.replaceAll('~', '~0').replaceAll('/', '~1');
      yield* leaves((value as Record<string, unknown>)[key], `${pointer}/${escaped}`);
    }
  }
}

function holds(op: Op, value: number | string | unknown[]): boolean {
  if (typeof value === 'number') {
    return op === '==0' ? value === 0 : op === '<0' ? value < 0 : op === '>0' ? value > 0 : false;
  }
  return op === 'empty' ? value.length === 0 : op === 'nonempty' ? value.length > 0 : false;
}
