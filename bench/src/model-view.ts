// What a model may see of a zoo app: the source as it runs without `--fixed`. The fixed variant of
// each bug sits in the same function behind a `fixed` flag (the demo-app rule), and a model shown
// `if (fixed && billable.length === 0)` is shown the answer. So the view evaluates `fixed` as false:
// it drops the code that only runs when fixed, the `fixed` parameters, arguments, fields and
// options, and the `--fixed` flag text. Removed text keeps its line breaks, so every remaining line
// keeps its number and a model's `file:line` answer points into the real file.
import ts from 'typescript-api';

type Cut = { start: number; end: number; text?: string };

const isFlag = (node: ts.Node): boolean => {
  const n = skipParens(node);
  return (
    (ts.isIdentifier(n) && n.text === 'fixed') ||
    (ts.isPropertyAccessExpression(n) && n.name.text === 'fixed')
  );
};

/** `fixed`, `opts.fixed`, or `fixed && ...` (true only when fixed). */
const onlyWhenFixed = (node: ts.Node): boolean => {
  const n = skipParens(node);
  return (
    isFlag(n) ||
    (ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      onlyWhenFixed(n.left))
  );
};

function skipParens(node: ts.Node): ts.Node {
  let n = node;
  while (ts.isParenthesizedExpression(n)) n = n.expression;
  return n;
}

const namedFixed = (node: ts.Node): boolean => {
  const name = (node as { name?: ts.Node }).name;
  return name !== undefined && ts.isIdentifier(name) && name.text === 'fixed';
};

/** A parameter `fixed`, or `opts: { fixed: boolean }` whose type holds nothing else. */
const fixedParam = (p: ts.ParameterDeclaration): boolean =>
  namedFixed(p) ||
  (p.type !== undefined &&
    ts.isTypeLiteralNode(p.type) &&
    p.type.members.length > 0 &&
    p.type.members.every(namedFixed));

/** An argument `fixed`, `this.fixed`, `{ fixed }` or `flags.fixed && ...`. */
const fixedArg = (a: ts.Node): boolean =>
  onlyWhenFixed(a) ||
  (ts.isObjectLiteralExpression(a) && a.properties.length > 0 && a.properties.every(namedFixed));

export function modelView(source: string, fileName = 'source.ts'): string {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const cuts: Cut[] = [];
  const cut = (start: number, end: number) => cuts.push({ start, end });
  /** Removes `items[i]` with the comma that joins it to a neighbour. */
  const cutListItem = (items: ts.NodeArray<ts.Node>, i: number) => {
    const item = items[i] as ts.Node;
    const prev = items[i - 1];
    const next = items[i + 1];
    const comma = /^\s*,/.exec(source.slice(item.end));
    const multiLine =
      (prev !== undefined && source.slice(prev.end, item.getStart(file)).includes('\n')) ||
      (next !== undefined && source.slice(item.end, next.getStart(file)).includes('\n'));
    if (comma !== null && (multiLine || prev === undefined)) {
      cut(item.getStart(file), item.end + comma[0].length);
    } else if (prev !== undefined) cut(prev.end, item.end);
    else cut(item.getStart(file), item.end);
  };
  const cutFromList = (
    items: ts.NodeArray<ts.Node>,
    drop: (n: ts.Node) => boolean,
  ): Set<ts.Node> => {
    const dropped = new Set<ts.Node>();
    items.forEach((item, i) => {
      if (drop(item)) {
        cutListItem(items, i);
        dropped.add(item);
      }
    });
    return dropped;
  };

  const visit = (node: ts.Node): void => {
    if (ts.isIfStatement(node) && onlyWhenFixed(node.expression)) {
      if (node.elseStatement === undefined) cut(node.getStart(file), node.end);
      else {
        cut(node.getStart(file), node.elseStatement.getStart(file));
        visit(node.elseStatement);
      }
      return;
    }
    if (ts.isConditionalExpression(node) && isFlag(node.condition)) {
      cut(node.condition.getStart(file), node.whenFalse.getStart(file));
      visit(node.whenFalse);
      return;
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.BarBarToken &&
      onlyWhenFixed(node.right)
    ) {
      cut(node.left.end, node.right.end);
      visit(node.left);
      return;
    }
    if (ts.isVariableStatement(node) && node.declarationList.declarations.every(namedFixed)) {
      cut(node.getStart(file), node.end);
      return;
    }
    if (ts.isStringLiteral(node) && node.text.includes('[--fixed] ')) {
      const at = node.getStart(file) + node.getText(file).indexOf('[--fixed] ');
      cut(at, at + '[--fixed] '.length);
      return;
    }
    let skip = new Set<ts.Node>();
    if (ts.isFunctionLike(node))
      skip = cutFromList(node.parameters, (p) => fixedParam(p as ts.ParameterDeclaration));
    else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      if (node.arguments !== undefined) skip = cutFromList(node.arguments, fixedArg);
    } else if (ts.isObjectLiteralExpression(node)) skip = cutFromList(node.properties, namedFixed);
    else if (ts.isTypeLiteralNode(node)) skip = cutFromList(node.members, namedFixed);
    else if (ts.isArrayLiteralExpression(node)) skip = cutFromList(node.elements, onlyWhenFixed);
    ts.forEachChild(node, (child) => {
      if (!skip.has(child)) visit(child);
    });
  };
  visit(file);

  let out = source;
  for (const c of cuts.sort((x, y) => y.start - x.start)) {
    const removed = out.slice(c.start, c.end);
    // Keep the line breaks, and the indentation of the line the cut ends on.
    const lastBreak = removed.lastIndexOf('\n');
    const indent =
      lastBreak === -1 ? '' : (/^[ \t]*/.exec(removed.slice(lastBreak + 1))?.[0] ?? '');
    out = out.slice(0, c.start) + removed.replace(/[^\n]/g, '') + indent + out.slice(c.end);
  }
  return out.replace(/^[ \t]+$/gm, '');
}

/**
 * `modelView` without the lines it emptied (a lone blank line where a check used to be is a hint
 * too). Lines are numbered anew; `original[i]` is the file line of view line i + 1.
 */
export function compactView(
  source: string,
  fileName = 'source.ts',
): { lines: string[]; original: number[] } {
  const before = source.split(/\r?\n/);
  const after = modelView(source, fileName).split(/\r?\n/);
  const lines: string[] = [];
  const original: number[] = [];
  after.forEach((line, i) => {
    if (line.trim() === '' && (before[i] ?? '').trim() !== '') return;
    lines.push(line);
    original.push(i + 1);
  });
  if (lines.at(-1) === '') {
    lines.pop();
    original.pop();
  }
  return { lines, original };
}
