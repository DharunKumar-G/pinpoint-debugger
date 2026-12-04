// Pinpoint for VS Code: Top suspects, a heatmap of suspicious lines, Jump to bug, and guard
// findings as diagnostics. Everything comes from the engine server (`pinpoint serve --stdio`).
import { existsSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  type Finding,
  type GateReport,
  type Patch,
  projectPath,
  type RankedLine,
} from '@pinpoint/core';
import * as vscode from 'vscode';
import { connect, type RpcClient } from './client';
import { installedEngine } from './engine-command';
import { findingDiagnostics } from './model/diagnostics';
import { fixItems } from './model/fixes';
import { heatColor } from './model/heat';
import { type SuspectItem, suspectItems } from './model/suspects';

type CaseSummary = { id: string; status: string };
type CaseDetails = { meta: CaseSummary; ranked?: RankedLine[] };

/** What the extension exposes to its tests. */
export type PinpointApi = {
  currentCase(): string | undefined;
  ranked(): readonly RankedLine[];
};

const SEVERITY = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  information: vscode.DiagnosticSeverity.Information,
};
const HEAT_SCORES = [0, 0.2, 0.4, 0.6, 0.8];

export function activate(context: vscode.ExtensionContext): PinpointApi {
  let client: RpcClient | undefined;
  let caseId: string | undefined;
  let ranked: RankedLine[] = [];
  let heatmapOn = false;

  const diagnostics = vscode.languages.createDiagnosticCollection('pinpoint');
  const suspects = new SuspectsView(uriOf);
  const heat = new Map(
    HEAT_SCORES.map((score) => {
      const color = heatColor(score);
      return [
        color,
        vscode.window.createTextEditorDecorationType({
          backgroundColor: color,
          isWholeLine: true,
          overviewRulerColor: color,
          overviewRulerLane: vscode.OverviewRulerLane.Right,
        }),
      ];
    }),
  );
  context.subscriptions.push(
    diagnostics,
    ...heat.values(),
    vscode.window.registerTreeDataProvider('pinpoint.suspects', suspects),
    { dispose: () => client?.dispose() },
  );

  function root(): string {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (folder === undefined) throw new Error('Pinpoint needs an open folder');
    return folder.uri.fsPath;
  }

  function uriOf(file: string): vscode.Uri {
    return vscode.Uri.file(join(root(), file));
  }

  function engine(): RpcClient {
    if (client === undefined) {
      const configured = vscode.workspace
        .getConfiguration('pinpoint')
        .get<string[]>('serverCommand', []);
      const [command, ...args] = configured.length > 0 ? configured : defaultServer(context);
      client = connect(command ?? 'node', args, root());
    }
    return client;
  }

  async function loadCase(id: string): Promise<void> {
    const details = await engine().request<CaseDetails>('case.get', { id });
    caseId = id;
    ranked = details.ranked ?? [];
    suspects.update(suspectItems(ranked));
    if (ranked.length === 0) {
      void vscode.window.showInformationMessage(
        `Pinpoint: case ${id} is not localized yet. Run: pinpoint localize ${id} --base-url <url>`,
      );
    }
    if (heatmapOn) paintAll();
  }

  /** The open case, or else the newest one. */
  async function ensureCase(): Promise<boolean> {
    if (caseId !== undefined) return true;
    const cases = await engine().request<CaseSummary[]>('cases.list');
    const newest = cases[0];
    if (newest === undefined) {
      void vscode.window.showInformationMessage('Pinpoint: no cases in this workspace');
      return false;
    }
    await loadCase(newest.id);
    return true;
  }

  function paint(editor: vscode.TextEditor): void {
    const file = projectPath(editor.document.uri.fsPath, root());
    const byColor = new Map<string, vscode.DecorationOptions[]>();
    for (const suspect of heatmapOn ? ranked : []) {
      if (suspect.file !== file || suspect.line > editor.document.lineCount) continue;
      const color = heatColor(suspect.score);
      const list = byColor.get(color) ?? [];
      list.push({
        range: new vscode.Range(suspect.line - 1, 0, suspect.line - 1, 0),
        hoverMessage: suspect.reasons.join('\n\n'),
      });
      byColor.set(color, list);
    }
    for (const [color, type] of heat) editor.setDecorations(type, byColor.get(color) ?? []);
  }

  function paintAll(): void {
    for (const editor of vscode.window.visibleTextEditors) paint(editor);
  }

  const commands: Record<string, (...args: unknown[]) => Promise<unknown>> = {
    'pinpoint.openCase': async (id?: unknown) => {
      if (typeof id === 'string') return loadCase(id);
      const cases = await engine().request<CaseSummary[]>('cases.list');
      const picked =
        cases.length === 1
          ? cases[0]?.id
          : (
              await vscode.window.showQuickPick(
                cases.map((summary) => ({ label: summary.id, description: summary.status })),
                { placeHolder: 'Pinpoint case' },
              )
            )?.label;
      if (picked !== undefined) await loadCase(picked);
    },
    'pinpoint.showHeatmap': async () => {
      if (!(await ensureCase())) return;
      heatmapOn = true;
      paintAll();
    },
    'pinpoint.jumpToBug': async () => {
      if (!(await ensureCase())) return;
      const top = ranked[0];
      if (top === undefined) return;
      const document = await vscode.workspace.openTextDocument(uriOf(top.file));
      const editor = await vscode.window.showTextDocument(document);
      const line = Math.min(top.line, document.lineCount) - 1;
      const at = new vscode.Position(line, document.lineAt(line).firstNonWhitespaceCharacterIndex);
      editor.selection = new vscode.Selection(at, at);
      editor.revealRange(new vscode.Range(at, at), vscode.TextEditorRevealType.InCenter);
    },
    'pinpoint.runGuards': async () => {
      const config = vscode.workspace.getConfiguration('pinpoint');
      const findings = await engine().request<Finding[]>('guard.run', {
        paths: config.get<string[]>('guardPaths', ['src']),
        only: config.get<string[]>('guards', ['package', 'api', 'redos']),
      });
      diagnostics.clear();
      for (const [file, list] of findingDiagnostics(findings)) {
        diagnostics.set(
          uriOf(file),
          list.map((item) => {
            const range = new vscode.Range(
              item.line - 1,
              0,
              item.line - 1,
              Number.MAX_SAFE_INTEGER,
            );
            const diagnostic = new vscode.Diagnostic(range, item.message, SEVERITY[item.severity]);
            diagnostic.source = 'pinpoint';
            return diagnostic;
          }),
        );
      }
      return findings.length;
    },
    'pinpoint.applyVerifiedFix': async (patchId?: unknown) => {
      if (!(await ensureCase()) || caseId === undefined) return undefined;
      const id = caseId;
      const items = fixItems(
        await engine().request<{ patch: Patch; report: GateReport }[]>('case.patches', { id }),
      );
      if (items.length === 0) {
        void vscode.window.showInformationMessage(
          `Pinpoint: no patch for ${id} passed all eight gates yet. Run: pinpoint fix ${id}`,
        );
        return undefined;
      }
      const chosen =
        typeof patchId === 'string'
          ? items.find((item) => item.patchId === patchId)
          : await vscode.window.showQuickPick(items, {
              placeHolder: 'Apply a verified fix (every gate passed)',
            });
      if (chosen === undefined) {
        if (typeof patchId === 'string') throw new Error(`${patchId} is not a verified fix`);
        return undefined;
      }
      const result = await engine().request<{ applied: string; files: string[] }>('patch.apply', {
        id,
        patchId: chosen.patchId,
      });
      void vscode.window.showInformationMessage(
        `Pinpoint: applied ${result.applied} to ${result.files.join(', ')}`,
      );
      return result.applied;
    },
  };
  for (const [name, run] of Object.entries(commands)) {
    context.subscriptions.push(
      vscode.commands.registerCommand(name, async (...args: unknown[]) => {
        try {
          return await run(...args);
        } catch (error) {
          void vscode.window.showErrorMessage(`Pinpoint: ${(error as Error).message}`);
          throw error;
        }
      }),
    );
  }
  context.subscriptions.push(vscode.window.onDidChangeVisibleTextEditors(() => paintAll()));

  return { currentCase: () => caseId, ranked: () => ranked };
}

export function deactivate(): void {}

/**
 * Node with tsx running this repository's CLI (`serve --stdio`): the folder above the extension
 * that has packages/cli/src/bin.ts. Installed extensions use the companion CLI on PATH.
 */
function defaultServer(context: vscode.ExtensionContext): string[] {
  const installed = () =>
    installedEngine(process.platform, (process.env.PATH ?? '').split(delimiter));
  if (context.extensionMode === vscode.ExtensionMode.Production) return installed();
  let dir = context.extensionPath;
  while (!existsSync(join(dir, 'packages', 'cli', 'src', 'bin.ts'))) {
    const parent = dirname(dir);
    if (parent === dir) return installed();
    dir = parent;
  }
  const loader = pathToFileURL(join(dir, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
  return [
    'node',
    '--import',
    loader,
    join(dir, 'packages', 'cli', 'src', 'bin.ts'),
    'serve',
    '--stdio',
  ];
}

class SuspectsView implements vscode.TreeDataProvider<SuspectItem> {
  private items: SuspectItem[] = [];
  private readonly changed = new vscode.EventEmitter<undefined>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly uriOf: (file: string) => vscode.Uri) {}

  update(items: SuspectItem[]): void {
    this.items = items;
    this.changed.fire(undefined);
  }

  getChildren(element?: SuspectItem): SuspectItem[] {
    return element === undefined ? this.items : [];
  }

  getTreeItem(item: SuspectItem): vscode.TreeItem {
    const tree = new vscode.TreeItem(item.label);
    tree.description = item.description;
    tree.tooltip = item.tooltip;
    tree.command = {
      command: 'vscode.open',
      title: 'Open',
      arguments: [
        this.uriOf(item.file),
        { selection: new vscode.Range(item.line - 1, 0, item.line - 1, 0) },
      ],
    };
    return tree;
  }
}
