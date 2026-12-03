import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { projectPath, toPosix } from '@pinpoint/core';
import { loadTypeScript } from '../ts-api';

export type RegexSite = { file: string; line: number; source: string; flags: string };

/**
 * Regular expressions written as literals in the given files: `/.../flags` and
 * `new RegExp('...', '...')` (or `RegExp(...)`) with string-literal arguments. `files` are absolute
 * or relative to `root`; sites are sorted by file, then position.
 */
export async function findRegexes(files: readonly string[], root: string): Promise<RegexSite[]> {
  const ts = await loadTypeScript();
  const sites: RegexSite[] = [];
  for (const given of [...files].sort()) {
    const absolute = isAbsolute(given) ? given : join(root, given);
    const file = projectPath(absolute, root) ?? toPosix(given);
    const text = await readFile(absolute, 'utf8');
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const lineOf = (node: import('typescript-api').Node) =>
      source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    const visit = (node: import('typescript-api').Node): void => {
      if (ts.isRegularExpressionLiteral(node)) {
        const literal = node.text;
        const end = literal.lastIndexOf('/');
        sites.push({
          file,
          line: lineOf(node),
          source: literal.slice(1, end),
          flags: literal.slice(end + 1),
        });
      } else if (
        (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'RegExp'
      ) {
        const [pattern, flags] = node.arguments ?? [];
        const isText = (arg: typeof pattern) =>
          arg !== undefined && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg));
        if (isText(pattern) && (flags === undefined || isText(flags))) {
          sites.push({
            file,
            line: lineOf(node),
            source: (pattern as import('typescript-api').StringLiteral).text,
            flags:
              flags === undefined ? '' : (flags as import('typescript-api').StringLiteral).text,
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return sites;
}
