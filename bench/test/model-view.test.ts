import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript-api';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../src/apps';
import { compactView, modelView } from '../src/model-view';
import { appSources } from '../src/scoring';
import { crashBugs } from '../src/zoo';

const identifiers = (source: string): string[] => {
  const file = ts.createSourceFile('v.ts', source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node)) found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
};

describe('modelView', () => {
  it('evaluates fixed as false and keeps every line number', () => {
    const source = [
      'export function f(items: number[], opts: { fixed: boolean }, fixed: boolean): number {',
      '  if (opts.fixed && items.length === 0) return 0;',
      '  const pick = fixed ? Math.min : Math.max;',
      '  if (items.length === 0 || (fixed && items[0] === 1)) return -1;',
      '  if (fixed) items.sort();',
      '  else items.reverse();',
      '  return pick(...items);',
      '}',
      'f([1], { fixed }, fixed);',
    ].join('\n');
    expect(modelView(source).split('\n')).toEqual([
      'export function f(items: number[]): number {',
      '',
      '  const pick = Math.max;',
      '  if (items.length === 0) return -1;',
      '',
      '  items.reverse();',
      '  return pick(...items);',
      '}',
      'f([1]);',
    ]);
  });

  it('every zoo app view has no fixed flag, parses, and has the same lines as the file', async () => {
    const seen = new Set<string>();
    for (const bug of crashBugs()) {
      for (const file of await appSources(bug)) {
        if (seen.has(file)) continue;
        seen.add(file);
        const source = readFileSync(join(REPO_ROOT, file), 'utf8');
        const view = modelView(source, file);
        expect(view.split('\n').length, file).toBe(source.split('\n').length);
        expect(identifiers(view), file).not.toContain('fixed');
        expect(view, file).not.toContain('--fixed');
        const out = ts.transpileModule(view, { reportDiagnostics: true, fileName: file });
        expect(
          out.diagnostics?.map((d) => d.messageText),
          file,
        ).toEqual([]);
      }
    }
    expect(seen.size).toBeGreaterThan(10);
  });
});

describe('compactView', () => {
  it('drops the lines the view emptied and maps view lines to file lines', () => {
    const source = [
      'function f(x: number, fixed: boolean) {',
      '  if (fixed && x < 0) return 0;',
      '',
      '  return x;',
      '}',
      '',
    ].join('\n');
    expect(compactView(source)).toEqual({
      lines: ['function f(x: number) {', '', '  return x;', '}'],
      original: [1, 3, 4, 5],
    });
  });
});
