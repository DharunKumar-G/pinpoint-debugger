// Which named function a source line belongs to, through the TypeScript 6 compiler API
// (registry entry api-hallucination pins typescript-api = npm:typescript@6.0.3).
import ts from 'typescript-api';

export type FunctionSpan = { name: string; startLine: number; endLine: number };

/**
 * Every named function in `source`: function declarations and named function expressions,
 * methods, accessors and constructors, and arrows or function expressions assigned to a name
 * (a variable, a property or a class field). Lines are 1-based; a span starts at its first token.
 */
export function functionSpans(source: string, fileName = 'source.ts'): FunctionSpan[] {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(fileName),
  );
  const spans: FunctionSpan[] = [];
  const lineOf = (pos: number) => file.getLineAndCharacterOfPosition(pos).line + 1;
  const visit = (node: ts.Node): void => {
    const name = functionName(node);
    if (name !== undefined) {
      spans.push({ name, startLine: lineOf(node.getStart(file)), endLine: lineOf(node.end) });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return spans;
}

/** The innermost span around `line`, or undefined when no named function encloses it. */
export function innermostSpan(
  spans: readonly FunctionSpan[],
  line: number,
): FunctionSpan | undefined {
  let best: FunctionSpan | undefined;
  for (const span of spans) {
    if (line < span.startLine || line > span.endLine) continue;
    if (best === undefined || span.endLine - span.startLine <= best.endLine - best.startLine) {
      best = span;
    }
  }
  return best;
}

export function enclosingFunction(source: string, line: number): FunctionSpan | undefined {
  return innermostSpan(functionSpans(source), line);
}

/** The innermost enclosing named function, method or named arrow of a 1-based line. */
export function functionAt(source: string, line: number): string | undefined {
  return enclosingFunction(source, line)?.name;
}

function functionName(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) {
    if (node.name !== undefined) return node.name.text;
  }
  if (ts.isConstructorDeclaration(node)) return 'constructor';
  if (ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node)) {
    return propertyName(node.name);
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    const parent = node.parent;
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
    if (ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) {
      return propertyName(parent.name);
    }
  }
  return undefined;
}

function propertyName(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isPrivateIdentifier(name)) {
    return name.text;
  }
  return undefined;
}

function scriptKind(fileName: string): ts.ScriptKind {
  if (fileName.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (/\.[cm]?jsx?$/.test(fileName)) return ts.ScriptKind.JSX;
  return ts.ScriptKind.TS;
}
