// Pinpoint's tools for coding agents over the Model Context Protocol (docs/TECHNICAL_PLAN.md §3.5).
// Each tool is a thin wrapper over a package function; none of them calls a model.
import { join, resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  type CaseHandle,
  type Clock,
  GateReportSchema,
  type HttpStep,
  MinimalRecipeSchema,
  openCaseStore,
  PinpointError,
  RankedLineSchema,
  systemClock,
  TraceSchema,
} from '@pinpoint/core';
import {
  checkPackages,
  checkRedos,
  loadPopularNpm,
  npmRegistryClient,
  type RegistryClient,
} from '@pinpoint/guards';
import { coverageProbe, localizeCase } from '@pinpoint/localize';
import { loadProjectConfig, runGates } from '@pinpoint/repair/gates';
import { httpTarget, judge, runSteps } from '@pinpoint/replay';
import { shrinkCase } from '@pinpoint/shrink';
import { z } from 'zod';

export const TOOL_NAMES = [
  'reproduce',
  'shrink',
  'localize',
  'check_imports',
  'check_regex',
  'verify_patch',
  'get_case',
] as const;

export type PinpointMcpOptions = {
  /** The project root: source paths, pinpoint.config.json and (by default) .pinpoint/ live here. */
  root: string;
  /** Where cases/ is (default <root>/.pinpoint). */
  casesRoot?: string;
  /** The running app (test mode, with the recorder) for reproduce, shrink and localize. */
  baseUrl?: string;
  registry?: RegistryClient;
  clock?: Clock;
};

type Reply = { content: { type: 'text'; text: string }[]; isError?: boolean };

const ok = (data: unknown): Reply => ({
  content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
});

/** Runs a tool body; a PinpointError (or any error) becomes an MCP tool error "<code>: <message>". */
async function guarded(body: () => Promise<unknown>): Promise<Reply> {
  try {
    return ok(await body());
  } catch (error) {
    const code =
      error instanceof PinpointError
        ? error.code
        : (((error as { code?: unknown }).code as string | undefined) ?? 'E_UNEXPECTED');
    const message = error instanceof Error ? error.message : String(error);
    return { isError: true, content: [{ type: 'text', text: `${code}: ${message}` }] };
  }
}

export function createPinpointMcpServer(opts: PinpointMcpOptions): McpServer {
  const root = resolve(opts.root);
  const store = openCaseStore(opts.casesRoot ?? join(root, '.pinpoint'));
  const clock = opts.clock ?? systemClock;
  const server = new McpServer({ name: 'pinpoint', version: '0.3.0' });

  const caseId = {
    caseId: z.string().describe('A case id from .pinpoint/cases, e.g. c-20261203-153012-a1b2c3'),
  };
  const baseUrl = {
    baseUrl: z
      .string()
      .optional()
      .describe(
        'The app under test, in test mode with the Pinpoint recorder (default: the server option)',
      ),
  };
  const paths = {
    paths: z.array(z.string()).min(1).describe('Files relative to the project root'),
  };
  const target = (url: string | undefined) => {
    const chosen = url ?? opts.baseUrl;
    if (chosen === undefined) {
      throw new PinpointError('E_NO_BASE_URL', 'give baseUrl, or start the server with --base-url');
    }
    return httpTarget(chosen);
  };
  const inside = (files: readonly string[]) =>
    files.map((file) => {
      const full = resolve(root, file);
      if (file.includes('..') || !full.startsWith(root)) {
        throw new PinpointError('E_PATH', `${file} is outside the project`);
      }
      return file.replaceAll('\\', '/');
    });

  server.registerTool(
    'get_case',
    {
      description:
        'Summary of a case: status, failure signature, minimal recipe, top suspects, patches.',
      inputSchema: caseId,
    },
    ({ caseId: id }) => guarded(() => summary(store.get(id))),
  );

  server.registerTool(
    'reproduce',
    {
      description:
        'Replays the recorded session against the app; answers the verdict and signature.',
      inputSchema: { ...caseId, ...baseUrl },
    },
    ({ caseId: id, baseUrl: url }) =>
      guarded(async () => {
        const handle = await store.get(id);
        const trace = await handle.read('trace.json', TraceSchema);
        const app = target(url);
        if (trace.failure === undefined)
          throw new PinpointError('E_NO_FAILURE', `case ${id} has no failure`);
        await app.reset();
        const steps = trace.steps.filter((step): step is HttpStep => step.kind === 'http');
        const outcome = await runSteps(steps, app, { timeoutMs: 5_000 });
        return { verdict: judge(outcome, trace.failure), signature: outcome.failure ?? null };
      }),
  );

  server.registerTool(
    'shrink',
    {
      description:
        'Delta-debugs the recording down to a minimal failing recipe (replays against the app).',
      inputSchema: { ...caseId, ...baseUrl },
    },
    ({ caseId: id, baseUrl: url }) =>
      guarded(async () => {
        const result = await shrinkCase(await store.get(id), target(url), { mode: 'http' });
        return { from: result.recipe.from, steps: result.recipe.steps, replays: result.replays };
      }),
  );

  server.registerTool(
    'localize',
    {
      description: 'Shrinks with per-run coverage, then ranks the most suspicious lines (Ochiai).',
      inputSchema: { ...caseId, ...baseUrl },
    },
    ({ caseId: id, baseUrl: url }) =>
      guarded(async () => {
        const handle = await store.get(id);
        const app = target(url);
        await shrinkCase(handle, app, { mode: 'http', coverage: coverageProbe(app) });
        return (await localizeCase(handle, { root, target: app })).slice(0, 10);
      }),
  );

  server.registerTool(
    'check_imports',
    {
      description:
        'Flags imported or declared npm packages that look hallucinated (registry metadata only).',
      inputSchema: paths,
    },
    ({ paths: files }) =>
      guarded(async () => {
        const checked = inside(files);
        const registry =
          opts.registry ??
          npmRegistryClient({ cacheDir: join(root, '.pinpoint', 'cache', 'registry'), clock });
        return checkPackages(
          {
            files: checked.filter((f) => !f.endsWith('package.json')),
            manifests: checked.filter((f) => f.endsWith('package.json')),
            root,
          },
          registry,
          { clock, popular: await loadPopularNpm() },
        );
      }),
  );

  server.registerTool(
    'check_regex',
    {
      description:
        'Finds regexes with catastrophic backtracking (ReDoS), proven by a timing curve.',
      inputSchema: paths,
    },
    ({ paths: files }) => guarded(async () => checkRedos(inside(files), root)),
  );

  server.registerTool(
    'verify_patch',
    {
      description:
        "Runs Pinpoint's eight deterministic gates on a unified diff in a throwaway git worktree and returns the GateReport.",
      inputSchema: {
        ...caseId,
        diff: z.string().describe('A unified diff against the project root (git diff format)'),
      },
    },
    ({ caseId: id, diff }) =>
      guarded(async () => {
        const handle = await store.get(id);
        const config = await loadProjectConfig(root);
        return (await runGates({ diff }, { root, handle, config })).report;
      }),
  );

  return server;
}

async function summary(pending: Promise<CaseHandle>) {
  const handle = await pending;
  const meta = await handle.meta();
  const trace = await handle.read('trace.json', TraceSchema);
  const minimal = await optional(() => handle.read('minimal.json', MinimalRecipeSchema));
  const ranked = (await optional(() => handle.read('ranked.json', RankedLineSchema.array()))) ?? [];
  const patches = await patchSummaries(handle);
  return {
    id: handle.id,
    status: meta.status,
    signature: meta.signature ?? trace.failure ?? null,
    steps: trace.steps.length,
    minimal:
      minimal === undefined
        ? null
        : minimal.steps.map((s) =>
            s.kind === 'http' ? `${s.method} ${s.path}` : `${s.action} ${s.target ?? ''}`,
          ),
    suspects: ranked.slice(0, 5),
    patches,
  };
}

async function patchSummaries(handle: CaseHandle) {
  const { readdir } = await import('node:fs/promises');
  const names = await readdir(join(handle.dir, 'patches')).catch(() => [] as string[]);
  const out: { id: string; allGreen: boolean }[] = [];
  for (const name of names.filter((n) => n.endsWith('.gates.json')).sort()) {
    const report = await handle.read(`patches/${name}`, GateReportSchema);
    out.push({ id: report.patchId, allGreen: report.allGreen });
  }
  return out;
}

async function optional<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/**
 * Serves the tools over stdio until the client disconnects (for `pinpoint mcp`, e.g.
 * `claude mcp add pinpoint -- pnpm pinpoint mcp`). Nothing else may write to stdout meanwhile.
 */
export async function serveMcpStdio(opts: PinpointMcpOptions): Promise<void> {
  const server = createPinpointMcpServer(opts);
  const closed = new Promise<void>((resolve) => {
    server.server.onclose = () => resolve();
    process.stdin.once('end', () => resolve()); // the client went away without closing
  });
  await server.connect(new StdioServerTransport());
  await closed;
}
