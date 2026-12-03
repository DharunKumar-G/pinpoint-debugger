// Schemathesis (https://schemathesis.readthedocs.io, MIT) as a pinned CLI subprocess, read through
// its machine-readable NDJSON event report. Registry entry: restful-fuzzing.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type HttpMethod, PinpointError } from '@pinpoint/core';
import type { OpenApiSpec } from './infer-spec';

export const SCHEMATHESIS_VERSION = '4.34.4';

export type ExploreRequest = {
  method: HttpMethod;
  /** Path and query, without the origin. */
  path: string;
  body?: unknown;
  /** The body was sent but is not JSON (raw bytes): it cannot become a replayable step. */
  rawBody?: boolean;
  status: number;
};

export type ExploreFailure = {
  /** Schemathesis phase: examples, coverage, fuzzing or stateful. */
  phase: string;
  /** "POST /api/checkout". */
  operation: string;
  /** The check that failed, e.g. not_a_server_error. */
  check: string;
  /** The request chain, producers first, the failing request last. */
  requests: ExploreRequest[];
};

export type SchemathesisOptions = {
  /** The project root (where a .venv may hold Schemathesis). */
  root: string;
  /** The command, e.g. ["uvx", "schemathesis==4.34.4"]; default: .venv's schemathesis, else PATH. */
  command?: readonly string[];
  seed?: number;
  maxExamples?: number;
  timeoutMs?: number;
};

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

/** Runs Schemathesis on `spec` against `baseUrl` and returns its server-error failures. */
export async function runSchemathesis(
  spec: OpenApiSpec,
  baseUrl: string,
  opts: SchemathesisOptions,
): Promise<ExploreFailure[]> {
  const dir = await mkdtemp(join(tmpdir(), 'pinpoint-explore-'));
  try {
    const specFile = join(dir, 'openapi.json');
    const report = join(dir, 'events.ndjson');
    await writeFile(specFile, JSON.stringify(spec, null, 2), 'utf8');
    const [command, ...prefix] = opts.command ?? defaultCommand(opts.root);
    const args = [
      ...prefix,
      'run',
      specFile,
      '--url',
      baseUrl,
      '--checks',
      'not_a_server_error',
      '--seed',
      String(opts.seed ?? 1),
      '--max-examples',
      String(opts.maxExamples ?? 30),
      // Pinpoint's recorder ignores replays; the Explorer imports failures itself.
      '--header',
      'x-pinpoint-replay: 1',
      '--report',
      'ndjson',
      '--report-ndjson-path',
      report,
      '--no-color',
    ];
    // Its working folder is the scratch folder, so its .schemathesis/ cache never lands in the project.
    const result = await run(command ?? 'schemathesis', args, dir, opts.timeoutMs ?? 600_000);
    if (result.code !== 0 && result.code !== 1) {
      throw new PinpointError(
        'E_SCHEMATHESIS',
        `schemathesis exited with ${result.code}: ${result.output.trim().slice(-1_500)}`,
      );
    }
    return parseSchemathesisNdjson(await readFile(report, 'utf8'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function defaultCommand(root: string): string[] {
  const venv =
    process.platform === 'win32'
      ? join(root, '.venv', 'Scripts', 'schemathesis.exe')
      : join(root, '.venv', 'bin', 'schemathesis');
  return [existsSync(venv) ? venv : 'schemathesis'];
}

type Interaction = {
  request: { method: string; uri: string; body?: { $base64?: string } };
  response?: { status_code?: number };
};
type RecordedCase = {
  value: { id: string; method: string; path: string };
  parent_id?: string | null;
};
type Scenario = {
  phase: string;
  recorder?: {
    cases?: Record<string, RecordedCase>;
    checks?: Record<
      string,
      { name: string; status: string; failure_info?: { failure?: { operation?: string } } }[]
    >;
    interactions?: Record<string, Interaction>;
  };
};

/** Failing request chains from a Schemathesis NDJSON event report, deduplicated, in report order. */
export function parseSchemathesisNdjson(text: string): ExploreFailure[] {
  const failures: ExploreFailure[] = [];
  const seen = new Set<string>();
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const event = JSON.parse(line) as { ScenarioFinished?: Scenario };
    const scenario = event.ScenarioFinished;
    const recorder = scenario?.recorder;
    if (scenario === undefined || recorder === undefined) continue;
    for (const [caseId, checks] of Object.entries(recorder.checks ?? {})) {
      const failed = checks.find((check) => check.status === 'failure');
      if (failed === undefined) continue;
      const chain: ExploreRequest[] = [];
      let current: RecordedCase | undefined = recorder.cases?.[caseId];
      let complete = true;
      while (current !== undefined) {
        const interaction = recorder.interactions?.[current.value.id];
        const request = interaction === undefined ? undefined : toRequest(interaction);
        if (request === undefined) {
          complete = false;
          break;
        }
        chain.unshift(request);
        current = current.parent_id ? recorder.cases?.[current.parent_id] : undefined;
      }
      if (!complete || chain.length === 0) continue;
      const key = JSON.stringify(chain.map(({ status: _status, ...request }) => request));
      if (seen.has(key)) continue;
      seen.add(key);
      failures.push({
        phase: scenario.phase,
        operation: failed.failure_info?.failure?.operation ?? '',
        check: failed.name,
        requests: chain,
      });
    }
  }
  return failures;
}

function toRequest(interaction: Interaction): ExploreRequest | undefined {
  const method = interaction.request.method.toUpperCase();
  if (!METHODS.has(method)) return undefined;
  const url = new URL(interaction.request.uri);
  const request: ExploreRequest = {
    method: method as HttpMethod,
    path: `${url.pathname}${url.search}`,
    status: interaction.response?.status_code ?? 0,
  };
  const encoded = interaction.request.body?.$base64;
  if (encoded !== undefined) {
    const text = Buffer.from(encoded, 'base64').toString('utf8');
    try {
      request.body = JSON.parse(text);
    } catch {
      request.rawBody = true;
    }
  }
  return request;
}

function run(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    const append = (chunk: Buffer) => {
      output += chunk.toString('utf8');
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(
        new PinpointError(
          'E_SCHEMATHESIS',
          `could not run ${command}: ${error.message}; install it with pip install schemathesis==${SCHEMATHESIS_VERSION}`,
        ),
      );
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}
