import { readFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { projectPath, toPosix } from '@pinpoint/core';
import type { Node } from 'typescript-api';
import { loadTypeScript } from '../ts-api';

export type PackageUse = { name: string; file: string; line: number };

const BUILTINS = new Set(builtinModules);

/**
 * The npm packages the files import: static and dynamic imports, re-exports and require() calls
 * with a literal specifier, reduced to the package name (`@scope/pkg/sub` -> `@scope/pkg`). Skips
 * `node:` and other built-ins, relative and absolute paths, `#` subpath imports and `@pinpoint/*`.
 * `files` are absolute or relative to `root`; results keep file, then source order.
 */
export async function importedPackages(
  files: readonly string[],
  root: string,
): Promise<PackageUse[]> {
  const ts = await loadTypeScript();
  const uses: PackageUse[] = [];
  for (const given of [...files].sort()) {
    const absolute = isAbsolute(given) ? given : join(root, given);
    const file = projectPath(absolute, root) ?? toPosix(given);
    const source = ts.createSourceFile(
      file,
      await readFile(absolute, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node: Node): void => {
      let specifier: Node | undefined;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        specifier = node.moduleSpecifier;
      } else if (ts.isCallExpression(node)) {
        const isImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
        const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require';
        if (isImport || isRequire) specifier = node.arguments[0];
      }
      if (specifier !== undefined && ts.isStringLiteralLike(specifier)) {
        const name = packageName(specifier.text);
        if (name !== undefined) {
          const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
          uses.push({ name, file, line });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return uses;
}

/** The package an import specifier names, or undefined for built-ins, paths and Pinpoint. */
export function packageName(specifier: string): string | undefined {
  if (specifier === '' || specifier.startsWith('.') || specifier.startsWith('/')) return undefined;
  if (specifier.startsWith('#') || specifier.startsWith('node:') || /^[a-zA-Z]:/.test(specifier)) {
    return undefined;
  }
  const parts = specifier.split('/');
  const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? '');
  if (BUILTINS.has(name) || name.startsWith('@pinpoint/')) return undefined;
  return name;
}
