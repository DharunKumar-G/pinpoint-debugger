// Scoring a localization against a zoo answer: rank of the first answer line (ties counted
// against the ranking), top-1 and top-5 hits, and EXAM.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import ts from 'typescript-api';
import { REPO_ROOT } from './apps';
import type { ZooBug } from './zoo';

export type Located = { file: string; line: number };
/** Suspects in order; the lines of one group are tied (the ranking cannot tell them apart). */
export type Ranking = Located[][];
export type Score = {
  /** 1-based; the worst place among tied lines. Null when no answer line is in the ranking. */
  rank: number | null;
  top1: boolean;
  top5: boolean;
  /** rank / executable lines of the app (1 when not found). */
  exam: number;
};

export function score(ranking: Ranking, answer: ZooBug['answer'], executable: number): Score {
  const hit = (l: Located) => l.file === answer.file && answer.lines.includes(l.line);
  let before = 0;
  for (const group of ranking) {
    const hits = group.filter(hit).length;
    if (hits > 0) {
      const rank = before + group.length - hits + 1;
      return { rank, top1: rank === 1, top5: rank <= 5, exam: rank / executable };
    }
    before += group.length;
  }
  return { rank: null, top1: false, top5: false, exam: 1 };
}

/** Groups ordered items whose keys are equal. */
export function groupBy<T>(items: readonly T[], key: (item: T) => string): T[][] {
  const groups: T[][] = [];
  let last: string | undefined;
  for (const item of items) {
    const k = key(item);
    const current = groups.at(-1);
    if (current !== undefined && k === last) current.push(item);
    else groups.push([item]);
    last = k;
  }
  return groups;
}

/** The app's own source files (repo-relative): its src/, plus the zoo kit for zoo apps. */
export async function appSources(bug: ZooBug): Promise<string[]> {
  const dirs =
    bug.app === 'shopzero'
      ? ['demo/shopzero/src']
      : [`bench/zoo/${bug.app}/src`, 'bench/zoo/kit/src'];
  const { readdir } = await import('node:fs/promises');
  const files: string[] = [];
  for (const dir of dirs) {
    for (const name of (await readdir(join(REPO_ROOT, dir))).sort()) {
      if (name.endsWith('.ts')) files.push(`${dir}/${name}`);
    }
  }
  return files;
}

const STATEMENTS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.VariableStatement,
  ts.SyntaxKind.ExpressionStatement,
  ts.SyntaxKind.ReturnStatement,
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ThrowStatement,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.SwitchStatement,
  ts.SyntaxKind.BreakStatement,
  ts.SyntaxKind.ContinueStatement,
  ts.SyntaxKind.TryStatement,
  ts.SyntaxKind.PropertyDeclaration,
]);

/** Lines on which an executable statement starts (type declarations and imports excluded). */
export function executableLines(source: string, fileName = 'source.ts'): number {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const lines = new Set<number>();
  const visit = (node: ts.Node) => {
    if (STATEMENTS.has(node.kind)) {
      const isTypeOnlyField = ts.isPropertyDeclaration(node) && node.initializer === undefined;
      if (!isTypeOnlyField) {
        lines.add(file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines.size;
}

export async function appExecutableLines(bug: ZooBug): Promise<number> {
  let total = 0;
  for (const file of await appSources(bug)) {
    total += executableLines(await readFile(join(REPO_ROOT, file), 'utf8'), file);
  }
  return total;
}

/** `file:line` suspects from a model's reply, in order, without repeats. Unparsable lines are skipped. */
export function parseSuspects(reply: string): Located[] {
  const seen = new Set<string>();
  const found: Located[] = [];
  for (const match of reply.matchAll(/([A-Za-z0-9_./-]+\.ts):(\d+)/g)) {
    const located = { file: (match[1] ?? '').replace(/^\.\//, ''), line: Number(match[2]) };
    const key = `${located.file}:${located.line}`;
    if (!seen.has(key)) {
      seen.add(key);
      found.push(located);
    }
  }
  return found;
}
