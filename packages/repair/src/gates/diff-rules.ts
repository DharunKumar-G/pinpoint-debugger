// Gate 7: no swallowed errors and no large deletions. Patches that "fix" a crash by hiding it
// (an empty catch, an error turned into a 200) or by deleting the code path fail here.
import type { GateResult } from '@pinpoint/core';
import { loadTypeScript } from '@pinpoint/guards';
import type * as TS from 'typescript-api';

const CODE_FILE = /\.(?:[cm]?[jt]s|tsx|jsx)$/;

/** Lines added and removed by a unified diff (headers excluded). */
export function diffStats(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) added += 1;
    else if (line.startsWith('-')) removed += 1;
  }
  return { added, removed };
}

/** Files the diff leaves in place (new or changed), sorted. */
export function changedFiles(diff: string): string[] {
  const files = new Set<string>();
  for (const line of diff.split('\n')) {
    const match = /^\+\+\+ b\/(.+)$/.exec(line);
    if (match?.[1] !== undefined) files.add(match[1]);
  }
  return [...files].sort();
}

export function isCodeFile(file: string): boolean {
  return CODE_FILE.test(file);
}

/**
 * 1-based lines of catch clauses that swallow the error: they neither throw, call `next(...)` or
 * `reject(...)`, nor answer with a status of 400 or more.
 */
export async function swallowingCatches(code: string, fileName: string): Promise<number[]> {
  const ts = await loadTypeScript();
  const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isCatchClause(node) && !handles(ts, node.block)) {
      lines.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

function handles(ts: typeof TS, block: TS.Block): boolean {
  let found = false;
  const visit = (node: TS.Node): void => {
    if (found) return;
    if (ts.isThrowStatement(node)) {
      found = true;
      return;
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : '';
      if (name === 'next' || name === 'reject') {
        found = true;
        return;
      }
      if (name === 'status' || name === 'sendStatus') {
        const arg = node.arguments[0];
        if (arg !== undefined && ts.isNumericLiteral(arg) && Number(arg.text) >= 400) {
          found = true;
          return;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(block);
  return found;
}

/**
 * Gate 7 over the diff and each changed code file's text before and after the patch
 * (`sources`: file -> [before, after]; a new file's "before" is empty).
 */
export async function diffRulesGate(
  diff: string,
  sources: ReadonlyMap<string, readonly [string, string]>,
): Promise<GateResult> {
  const name = 'no swallowed errors or large deletions';
  const problems: string[] = [];
  const { added, removed } = diffStats(diff);
  if (removed > Math.max(20, 2 * added)) {
    problems.push(`${removed} lines removed for ${added} added`);
  }
  for (const [file, [before, after]] of [...sources].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const was = await swallowingCatches(before, file);
    const now = await swallowingCatches(after, file);
    if (now.length > was.length) {
      problems.push(
        `${now.map((line) => `${file}:${line}`).join(', ')}: a catch that neither rethrows nor answers an error (${was.length} before, ${now.length} after)`,
      );
    }
  }
  return problems.length > 0
    ? { gate: 7, name, pass: false, detail: problems.join('\n') }
    : { gate: 7, name, pass: true };
}
