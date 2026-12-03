import { dirname, isAbsolute, join } from 'node:path';
import { type Finding, PinpointError, projectPath, toPosix } from '@pinpoint/core';
import type * as TS from 'typescript-api';
import { loadTypeScript } from '../ts-api';

/** Diagnostics that name something a package does not have. */
const MISSING_EXPORT = new Set([2305, 2724]);
const MISSING_PROPERTY = new Set([2339, 2551]);
const UNKNOWN_LITERAL_PROPERTY = new Set([2353, 2561]);

/**
 * Flags uses of package APIs that do not exist: one program over `files` with the compiler options
 * of `tsconfig` (default `<root>/tsconfig.base.json`), keeping only the "has no exported member",
 * "property does not exist" and "object literal may only specify known properties" errors whose
 * module or type is declared under node_modules. Each becomes a `high` finding that keeps
 * TypeScript's message, suggestion included. Errors about the project's own types are left out.
 */
export async function checkApis(
  files: readonly string[],
  opts: { root: string; tsconfig?: string },
): Promise<Finding[]> {
  const ts = await loadTypeScript();
  const configPath = opts.tsconfig ?? join(opts.root, 'tsconfig.base.json');
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error !== undefined) {
    throw new PinpointError(
      'E_TSCONFIG',
      `cannot read ${configPath}: ${flatten(ts, config.error.messageText)}`,
    );
  }
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, dirname(configPath));
  const absolute = files.map((file) => (isAbsolute(file) ? file : join(opts.root, file)));
  const program = ts.createProgram(absolute, { ...parsed.options, noEmit: true });
  const checker = program.getTypeChecker();

  const findings: (Finding & { column: number })[] = [];
  for (const fileName of absolute) {
    const source = program.getSourceFile(fileName);
    if (source === undefined) continue;
    const file = projectPath(fileName, opts.root) ?? toPosix(fileName);
    for (const diagnostic of program.getSemanticDiagnostics(source)) {
      if (diagnostic.start === undefined) continue;
      const node = nodeAt(ts, source, diagnostic.start);
      if (node === undefined || !fromPackage(ts, checker, diagnostic.code, node)) continue;
      const { line, character } = source.getLineAndCharacterOfPosition(diagnostic.start);
      findings.push({
        id: `api:${file}:${line + 1}:${character + 1}`,
        guard: 'api',
        file,
        line: line + 1,
        column: character + 1,
        severity: 'high',
        message: flatten(ts, diagnostic.messageText),
        proof: { code: diagnostic.code, column: character + 1 },
      });
    }
  }
  return findings
    .sort((a, b) =>
      a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line || a.column - b.column,
    )
    .map(({ column: _column, ...finding }) => finding);
}

/** Whether the module or type a diagnostic is about is declared under node_modules. */
function fromPackage(ts: typeof TS, checker: TS.TypeChecker, code: number, node: TS.Node): boolean {
  if (MISSING_EXPORT.has(code)) {
    const declaration = node.parent;
    const importDeclaration = findAncestor(ts, declaration, ts.isImportDeclaration);
    if (importDeclaration === undefined) return false;
    const module = checker.getSymbolAtLocation(importDeclaration.moduleSpecifier);
    return declaredInPackage(module);
  }
  if (MISSING_PROPERTY.has(code)) {
    const access = node.parent;
    if (access === undefined || !ts.isPropertyAccessExpression(access)) return false;
    const type = checker.getTypeAtLocation(access.expression);
    return declaredInPackage(type.getSymbol() ?? type.aliasSymbol);
  }
  if (UNKNOWN_LITERAL_PROPERTY.has(code)) {
    const literal = findAncestor(ts, node, ts.isObjectLiteralExpression);
    if (literal === undefined) return false;
    const type = checker.getContextualType(literal);
    if (type === undefined) return false;
    const parts = type.isUnionOrIntersection() ? type.types : [type];
    return parts.some((part) => declaredInPackage(part.getSymbol() ?? part.aliasSymbol));
  }
  return false;
}

function declaredInPackage(symbol: TS.Symbol | undefined): boolean {
  return (symbol?.declarations ?? []).some((declaration) =>
    toPosix(declaration.getSourceFile().fileName).includes('/node_modules/'),
  );
}

/** The innermost node whose own text starts at `position` (the identifier a diagnostic names). */
function nodeAt(ts: typeof TS, source: TS.SourceFile, position: number): TS.Node | undefined {
  let found: TS.Node | undefined;
  const visit = (node: TS.Node): void => {
    if (position < node.getStart(source) || position >= node.getEnd()) return;
    found = node;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function findAncestor<T extends TS.Node>(
  ts: typeof TS,
  node: TS.Node | undefined,
  test: (node: TS.Node) => node is T,
): T | undefined {
  return (ts.findAncestor(node, test) as T | undefined) ?? undefined;
}

function flatten(ts: typeof TS, text: string | TS.DiagnosticMessageChain): string {
  return ts.flattenDiagnosticMessageText(text, '\n');
}
