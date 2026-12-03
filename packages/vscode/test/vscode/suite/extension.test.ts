// Runs inside VS Code (pnpm --filter @pinpoint/vscode test:vscode) on the fixture workspace:
// a copy of the ShopZero sources and one localized case. A small runner with node:assert.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';

type Test = [name: string, run: () => Promise<void>];
const tests: Test[] = [];
const it = (name: string, run: () => Promise<void>) => tests.push([name, run]);

const COMMANDS = [
  'pinpoint.openCase',
  'pinpoint.showHeatmap',
  'pinpoint.jumpToBug',
  'pinpoint.runGuards',
  'pinpoint.applyVerifiedFix',
];
type Api = {
  currentCase(): string | undefined;
  ranked(): readonly { file: string; line: number }[];
};

function workspaceRoot(): string {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'the fixture workspace is open');
  return folder.uri.fsPath;
}

function topSuspect(): { file: string; line: number; fn?: string } {
  const cases = join(workspaceRoot(), '.pinpoint', 'cases');
  const [caseId] = readdirSync(cases);
  assert.ok(caseId, 'the fixture has a case');
  const ranked = JSON.parse(readFileSync(join(cases, caseId, 'ranked.json'), 'utf8'));
  return ranked[0];
}

async function api(): Promise<Api> {
  const extension = vscode.extensions.getExtension<Api>('pinpoint.pinpoint');
  assert.ok(extension, 'the extension is installed');
  return extension.activate();
}

it('registers the commands and the suspects view', async () => {
  await api();
  const commands = await vscode.commands.getCommands(true);
  for (const command of COMMANDS) assert.ok(commands.includes(command), command);
  assert.ok(commands.includes('pinpoint.suspects.focus'), 'the pinpoint.suspects view');
});

it('jumpToBug opens the top suspect at its line', async () => {
  const top = topSuspect();
  assert.equal(top.fn, 'checkout');
  await vscode.commands.executeCommand('pinpoint.jumpToBug');
  const editor = vscode.window.activeTextEditor;
  assert.ok(editor?.document.uri.path.endsWith('demo/shopzero/src/checkout.ts'));
  assert.equal((editor?.selection.active.line ?? -1) + 1, top.line);
});

it('showHeatmap loads the newest case', async () => {
  await vscode.commands.executeCommand('pinpoint.showHeatmap');
  const loaded = await api();
  assert.ok(loaded.currentCase()?.startsWith('c-'));
  assert.ok(loaded.ranked().length >= 5);
  assert.equal(loaded.ranked()[0]?.file, 'demo/shopzero/src/checkout.ts');
});

it('runGuards shows the login regex as an error', async () => {
  const count = await vscode.commands.executeCommand<number>('pinpoint.runGuards');
  assert.equal(count, 1);
  const auth = vscode.Uri.file(join(workspaceRoot(), 'demo', 'shopzero', 'src', 'auth.ts'));
  const [diagnostic, ...rest] = vscode.languages.getDiagnostics(auth);
  assert.equal(rest.length, 0);
  assert.equal(diagnostic?.severity, vscode.DiagnosticSeverity.Error);
  assert.equal(diagnostic?.source, 'pinpoint');
  assert.match(diagnostic?.message ?? '', /exponential/);
});

it('applyVerifiedFix applies the all-green patch and marks the case fixed', async () => {
  const cases = join(workspaceRoot(), '.pinpoint', 'cases');
  const [caseId] = readdirSync(cases);
  assert.ok(caseId);
  const patchId = readdirSync(join(cases, caseId, 'patches'))
    .find((name) => name.endsWith('.gates.json'))
    ?.slice(0, -'.gates.json'.length);
  assert.ok(patchId, 'the fixture case has a patch');
  const checkout = join(workspaceRoot(), 'demo', 'shopzero', 'src', 'checkout.ts');
  const caseFile = join(cases, caseId, 'case.json');
  const before = readFileSync(checkout, 'utf8');
  const caseBefore = readFileSync(caseFile, 'utf8');
  try {
    const applied = await vscode.commands.executeCommand<string>(
      'pinpoint.applyVerifiedFix',
      patchId,
    );
    assert.equal(applied, patchId);
    const after = readFileSync(checkout, 'utf8');
    assert.ok(
      after.includes('  if (billable.length === 0) throw'),
      'the guard is now unconditional',
    );
    assert.ok(!after.includes('opts.fixed && billable.length === 0'));
    assert.equal(JSON.parse(readFileSync(caseFile, 'utf8')).status, 'fixed');
  } finally {
    writeFileSync(checkout, before);
    writeFileSync(caseFile, caseBefore);
  }
});

export async function run(): Promise<void> {
  const failures: string[] = [];
  for (const [name, test] of tests) {
    try {
      await test();
      console.log(`  ok    ${name}`);
    } catch (error) {
      console.log(`  FAIL  ${name}`);
      failures.push(`${name}\n${(error as Error).stack ?? String(error)}`);
    }
  }
  console.log(`${tests.length - failures.length} passed, ${failures.length} failed`);
  if (failures.length > 0) throw new Error(failures.join('\n\n'));
}
