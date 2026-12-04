import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { type Finding, projectPath, toPosix } from '@pinpoint/core';
import type * as TS from 'typescript-api';
import { loadTypeScript } from '../ts-api';
import { CRYPTO_RULES, type CryptoRuleId, hasWord, PASSWORD_WORDS, SECRET_WORDS } from './rules';

const WEAK_HASHES = new Set(['md5', 'sha1', 'sha-1']);
const CIPHER_CALLS = new Set([
  'createCipher',
  'createCipheriv',
  'createDecipher',
  'createDecipheriv',
]);
const IV_CALLS = new Set(['createCipheriv', 'createDecipheriv']);

/**
 * Insecure crypto defaults in the given files (absolute or relative to `root`), one finding per
 * rule and line, sorted by file, line and rule. Rules and severities are `CRYPTO_RULES`; the rule
 * id is `proof.rule`.
 */
export async function cryptoRules(
  files: readonly string[],
  opts: { root: string },
): Promise<Finding[]> {
  const ts = await loadTypeScript();
  const findings = new Map<string, Finding>();
  for (const given of files) {
    const absolute = isAbsolute(given) ? given : join(opts.root, given);
    const file = projectPath(absolute, opts.root) ?? toPosix(given);
    const source = ts.createSourceFile(
      file,
      await readFile(absolute, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    for (const { rule, node } of checkSource(ts, source)) {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const id = `crypto:${rule}:${file}:${line}`;
      findings.set(id, {
        id,
        guard: 'crypto',
        file,
        line,
        severity: CRYPTO_RULES[rule].severity,
        message: CRYPTO_RULES[rule].message,
        proof: { rule },
      });
    }
  }
  return [...findings.values()].sort(
    (a, b) =>
      compare(a.file, b.file) ||
      a.line - b.line ||
      compare(String(a.proof?.rule), String(b.proof?.rule)),
  );
}

type Hit = { rule: CryptoRuleId; node: TS.Node };

function checkSource(ts: typeof TS, source: TS.SourceFile): Hit[] {
  const hits: Hit[] = [];
  const consts = constInitializers(ts, source);
  const jwtNames = jwtImports(ts, source);
  const resolve = (node: TS.Expression): TS.Expression => {
    const init = ts.isIdentifier(node) ? consts.get(node.text) : undefined;
    return init ?? node;
  };

  const visit = (node: TS.Node): void => {
    if (ts.isCallExpression(node)) {
      const rule = callRule(ts, node, resolve, jwtNames);
      if (rule !== undefined) hits.push({ rule, node });
    } else if (
      ts.isPropertyAssignment(node) &&
      propertyName(ts, node.name) === 'rejectUnauthorized' &&
      node.initializer.kind === ts.SyntaxKind.FalseKeyword
    ) {
      hits.push({ rule: 'tls-verify-off', node });
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      /^process\.env(\.NODE_TLS_REJECT_UNAUTHORIZED|\[['"]NODE_TLS_REJECT_UNAUTHORIZED['"]\])$/.test(
        node.left.getText(source),
      ) &&
      /^['"`]?0['"`]?$/.test(node.right.getText(source))
    ) {
      hits.push({ rule: 'tls-verify-off', node });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

function callRule(
  ts: typeof TS,
  call: TS.CallExpression,
  resolve: (node: TS.Expression) => TS.Expression,
  jwtNames: ReadonlySet<string>,
): CryptoRuleId | undefined {
  const callee = calleeName(ts, call.expression);
  const args = call.arguments;
  if (callee === 'generateKeyPair' || callee === 'generateKeyPairSync') {
    const type = text(ts, args[0] && resolve(args[0]));
    const options = args[1] && resolve(args[1]);
    if (
      (type === 'rsa' || type === 'rsa-pss') &&
      options &&
      ts.isObjectLiteralExpression(options)
    ) {
      const size = options.properties.find(
        (p): p is TS.PropertyAssignment =>
          ts.isPropertyAssignment(p) && propertyName(ts, p.name) === 'modulusLength',
      );
      if (size && ts.isNumericLiteral(size.initializer) && Number(size.initializer.text) < 2048) {
        return 'rsa-key-size';
      }
    }
    return undefined;
  }
  if (callee === 'createHash') {
    const algorithm = text(ts, args[0] && resolve(args[0]))?.toLowerCase();
    if (algorithm === undefined || !WEAK_HASHES.has(algorithm)) return undefined;
    return chainMentionsPassword(ts, call) ? 'weak-password-hash' : 'weak-hash';
  }
  if (callee !== undefined && CIPHER_CALLS.has(callee)) {
    const cipher = text(ts, args[0] && resolve(args[0]))?.toLowerCase();
    if (cipher !== undefined && /-ecb$/.test(cipher)) return 'ecb-mode';
    const iv = args[2];
    if (IV_CALLS.has(callee) && iv !== undefined && isStaticBytes(ts, resolve(iv))) {
      return 'static-iv';
    }
    return undefined;
  }
  if (
    ts.isPropertyAccessExpression(call.expression) &&
    ts.isIdentifier(call.expression.expression) &&
    call.expression.expression.text === 'Math' &&
    call.expression.name.text === 'random'
  ) {
    const sink = sinkName(ts, call);
    if (sink === undefined) return undefined;
    if (hasWord(sink, SECRET_WORDS)) return 'math-random-token';
    return reachesSecret(ts, call, sink) ? 'math-random-token' : undefined;
  }
  if (
    (callee === 'sign' || callee === 'verify') &&
    ts.isPropertyAccessExpression(call.expression) &&
    ts.isIdentifier(call.expression.expression) &&
    jwtNames.has(call.expression.expression.text)
  ) {
    const secret = args[1] && resolve(args[1]);
    if (secret !== undefined && text(ts, secret) !== undefined) return 'jwt-literal-secret';
  }
  return undefined;
}

/** `createHash(...).update(password)...`: does any argument along the call chain name a password? */
function chainMentionsPassword(ts: typeof TS, call: TS.CallExpression): boolean {
  let node: TS.Node = call;
  while (
    (ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node) ||
    (ts.isCallExpression(node.parent) && node.parent.expression === node)
  ) {
    node = node.parent;
    if (ts.isCallExpression(node)) {
      for (const arg of node.arguments) {
        if (identifierNames(ts, arg).some((name) => hasWord(name, PASSWORD_WORDS))) return true;
      }
    }
  }
  return false;
}

/** The name the value of `node` ends up in: a variable, a property, or the enclosing function. */
function sinkName(ts: typeof TS, start: TS.Node): string | undefined {
  let node: TS.Node = start;
  for (;;) {
    const parent = node.parent;
    if (parent === undefined) return undefined;
    if (ts.isVariableDeclaration(parent)) return parent.name.getText();
    if (ts.isPropertyAssignment(parent)) return propertyName(ts, parent.name);
    if (ts.isPropertyDeclaration(parent)) return propertyName(ts, parent.name);
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = parent.left;
      return ts.isPropertyAccessExpression(left) ? left.name.text : left.getText();
    }
    if (ts.isReturnStatement(parent) || ts.isArrowFunction(parent)) {
      return functionName(ts, parent);
    }
    if (
      ts.isCallExpression(parent) ||
      ts.isPropertyAccessExpression(parent) ||
      ts.isElementAccessExpression(parent) ||
      ts.isBinaryExpression(parent) ||
      ts.isParenthesizedExpression(parent) ||
      ts.isConditionalExpression(parent) ||
      ts.isTemplateSpan(parent) ||
      ts.isTemplateExpression(parent) ||
      ts.isAsExpression(parent) ||
      ts.isArrayLiteralExpression(parent) ||
      ts.isPrefixUnaryExpression(parent)
    ) {
      node = parent;
      continue;
    }
    return undefined;
  }
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
/** Array and collection methods that store their argument in the receiver. */
const STORING_METHODS = new Set(['push', 'unshift', 'add', 'set', 'append']);

/**
 * Follows the variable a random value first lands in (`randomIndex`) through the enclosing
 * function: declarations and assignments that use it (`generated += alphabet[randomIndex]`) and
 * collections it is stored in (`digits.push(digit)`). True when the value reaches a secret-named
 * variable, a secret-named call (`setPassword(generated)`) or the return of a secret-named
 * function. A value that only picks a colour or an animation step reaches none of these.
 */
function reachesSecret(ts: typeof TS, call: TS.CallExpression, first: string): boolean {
  if (!IDENTIFIER.test(first)) return false;
  const scope = enclosingScope(ts, call);
  const tainted = new Set([first]);
  const mentions = (node: TS.Node | undefined): boolean => {
    if (node === undefined) return false;
    if (ts.isIdentifier(node) && tainted.has(node.text)) return true;
    return ts.forEachChild(node, (child) => mentions(child) || undefined) === true;
  };
  for (let changed = true, rounds = 0; changed && rounds < 10; rounds += 1) {
    changed = false;
    const taint = (name: string) => {
      if (!tainted.has(name)) {
        tainted.add(name);
        changed = true;
      }
    };
    const visit = (node: TS.Node): void => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        mentions(node.initializer)
      ) {
        taint(node.name.text);
      } else if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        node.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
        ts.isIdentifier(node.left) &&
        mentions(node.right)
      ) {
        taint(node.left.text);
      } else if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        STORING_METHODS.has(node.expression.name.text) &&
        node.arguments.some((arg) => mentions(arg))
      ) {
        taint(node.expression.expression.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(scope);
  }
  if ([...tainted].some((name) => hasWord(name, SECRET_WORDS))) return true;
  let found = false;
  const check = (node: TS.Node): void => {
    if (found) return;
    if (ts.isCallExpression(node) && node.arguments.some((arg) => mentions(arg))) {
      const callee = calleeName(ts, node.expression);
      if (callee !== undefined && hasWord(callee, SECRET_WORDS)) found = true;
    }
    const returned = ts.isReturnStatement(node)
      ? node.expression
      : ts.isArrowFunction(node) && !ts.isBlock(node.body)
        ? node.body
        : undefined;
    if (returned !== undefined && mentions(returned)) {
      const name = functionName(ts, ts.isArrowFunction(node) ? node.body : node);
      if (name !== undefined && hasWord(name, SECRET_WORDS)) found = true;
    }
    ts.forEachChild(node, check);
  };
  check(scope);
  return found;
}

/** The body of the nearest enclosing function, or the whole file. */
function enclosingScope(ts: typeof TS, node: TS.Node): TS.Node {
  let current: TS.Node | undefined = node.parent;
  while (current !== undefined) {
    if (ts.isFunctionLike(current) && 'body' in current && current.body !== undefined) {
      return current.body as TS.Node;
    }
    current = current.parent;
  }
  return node.getSourceFile();
}

/** The name of the function that contains `node`, if it has one. */
function functionName(ts: typeof TS, node: TS.Node): string | undefined {
  let current: TS.Node | undefined = node;
  while (current !== undefined) {
    if (ts.isFunctionDeclaration(current) || ts.isMethodDeclaration(current)) {
      return current.name === undefined ? undefined : propertyName(ts, current.name);
    }
    if (ts.isArrowFunction(current) || ts.isFunctionExpression(current)) {
      const holder = current.parent;
      if (ts.isVariableDeclaration(holder)) return holder.name.getText();
      if (ts.isPropertyAssignment(holder)) return propertyName(ts, holder.name);
      return undefined;
    }
    current = current.parent;
  }
  return undefined;
}

function isStaticBytes(ts: typeof TS, node: TS.Expression): boolean {
  if (text(ts, node) !== undefined) return true;
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return false;
  const target = node.expression;
  if (!ts.isIdentifier(target.expression) || target.expression.text !== 'Buffer') return false;
  if (target.name.text === 'alloc') return true;
  const first = node.arguments[0];
  return (
    target.name.text === 'from' &&
    first !== undefined &&
    (text(ts, first) !== undefined || ts.isArrayLiteralExpression(first))
  );
}

/** `const NAME = <initializer>` at any level of the file (first declaration wins). */
function constInitializers(ts: typeof TS, source: TS.SourceFile): Map<string, TS.Expression> {
  const consts = new Map<string, TS.Expression>();
  const visit = (node: TS.Node): void => {
    if (
      ts.isVariableDeclarationList(node) &&
      (node.flags & ts.NodeFlags.Const) !== 0 &&
      node.declarations.length > 0
    ) {
      for (const decl of node.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer && !consts.has(decl.name.text)) {
          consts.set(decl.name.text, decl.initializer);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return consts;
}

/** Local names bound to the `jsonwebtoken` module, plus the conventional `jwt`. */
function jwtImports(ts: typeof TS, source: TS.SourceFile): Set<string> {
  const names = new Set(['jwt']);
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== 'jsonwebtoken'
    ) {
      continue;
    }
    const clause = statement.importClause;
    if (clause?.name) names.add(clause.name.text);
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) names.add(bindings.name.text);
  }
  return names;
}

function calleeName(ts: typeof TS, callee: TS.Expression): string | undefined {
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

function propertyName(ts: typeof TS, name: TS.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isPrivateIdentifier(name)) {
    return name.text;
  }
  return undefined;
}

/** The text of a string literal or a template without substitutions. */
function text(ts: typeof TS, node: TS.Node | undefined): string | undefined {
  if (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) {
    return node.text;
  }
  return undefined;
}

function identifierNames(ts: typeof TS, node: TS.Node): string[] {
  const names: string[] = [];
  const visit = (current: TS.Node): void => {
    if (ts.isIdentifier(current)) names.push(current.text);
    ts.forEachChild(current, visit);
  };
  visit(node);
  return names;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
