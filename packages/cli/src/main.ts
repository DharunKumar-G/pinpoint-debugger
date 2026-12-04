import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openCaseStore, PinpointError } from '@pinpoint/core';
import { bisectCommand } from './commands/bisect';
import { casesCommand } from './commands/cases';
import { dashboardCommand } from './commands/dashboard';
import { exploreCommand } from './commands/explore';
import { exportCommand } from './commands/export';
import { fixCommand } from './commands/fix';
import { GUARDS, type GuardName, guardCommand } from './commands/guard';
import { localizeCommand } from './commands/localize';
import { mcpCommand } from './commands/mcp';
import { serve } from './commands/serve';
import { showCommand } from './commands/show';
import { shrinkCommand } from './commands/shrink';

export { serve };

export type CliIO = {
  stdout: { write(s: string): void };
  stderr: { write(s: string): void };
  cwd: string;
  /** Input for `serve --stdio` (default process.stdin). */
  stdin?: NodeJS.ReadableStream;
};

const USAGE = [
  'usage: pinpoint <cases|show|shrink|export|localize|guard|serve|fix|mcp|explore|bisect|dashboard> ...',
  '  pinpoint cases',
  '  pinpoint show <caseId>',
  '  pinpoint shrink <caseId> --base-url <url> [--mode http|ui] [--repeats N] [--budget-ms N]',
  '  pinpoint export <caseId> [--kind http|playwright]',
  '  pinpoint localize <caseId> --base-url <url> [--mode http|ui] [--root <dir>]',
  '  pinpoint guard [paths...] [--only package,api,redos,crypto,secret]',
  '  pinpoint serve --stdio',
  '  pinpoint explore --base-url <url> [--spec openapi.json] [--trace trace.json]... [--users users.json] [--skip-fuzz] [--schemathesis <cmd>] [--seed N] [--max-examples N]',
  '  pinpoint mcp [--base-url <url>]                MCP server over stdio for coding agents',
  '  pinpoint bisect <caseId> --good <ref> [--bad <ref>]      the commit and the hunks that broke the recipe',
  '  pinpoint dashboard [--port N]                  the case browser on http://127.0.0.1 (default port 4317)',
  '  pinpoint fix <caseId> [--model <provider:model>] [--strategy single|best-of-n|rsa] [--n N] [--k K] [--t T] [--seed N] [--cassette <file> [--record|--replay]]',
].join('\n');

class UsageError extends Error {}

type Option = { type: 'string'; multiple?: boolean } | { type: 'boolean' };
type OptionValue = string | boolean | string[] | undefined;

/**
 * Parses one command's arguments: exactly `positionals` positionals (any number when 'any'), and
 * only the given options.
 */
function parse(
  args: readonly string[],
  options: Record<string, Option>,
  positionals: number | 'any',
) {
  let parsed: { values: Record<string, unknown>; positionals: string[] };
  try {
    parsed = parseArgs({ args: [...args], options, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  if (positionals !== 'any' && parsed.positionals.length !== positionals) {
    throw new UsageError(`expected ${positionals} argument(s), got ${parsed.positionals.length}`);
  }
  return {
    values: parsed.values as Record<string, OptionValue>,
    positionals: parsed.positionals,
  };
}

function text(value: OptionValue): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function modeOf(value: OptionValue): 'http' | 'ui' | undefined {
  const mode = text(value);
  if (mode !== undefined && mode !== 'http' && mode !== 'ui') {
    throw new UsageError(`--mode must be http or ui, not "${mode}"`);
  }
  return mode;
}

function guardsOf(value: OptionValue): GuardName[] {
  const only = text(value);
  if (only === undefined) return [...GUARDS];
  const names = only.split(',').map((name) => name.trim());
  const unknown = names.filter((name) => !(GUARDS as readonly string[]).includes(name));
  if (unknown.length > 0 || names.length === 0) {
    throw new UsageError(`--only takes ${GUARDS.join(', ')}; not "${unknown.join(', ')}"`);
  }
  return names as GuardName[];
}

function positiveInt(name: string, value: OptionValue): number | undefined {
  if (typeof value !== 'string') return undefined;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new UsageError(`--${name} must be a whole number above 0, not "${value}"`);
  }
  return n;
}

/** Runs one CLI command. Exit codes: 0 success, 1 runtime error (`<code>: <message>`), 2 usage. */
export async function main(argv: readonly string[], io: CliIO): Promise<number> {
  const [command, ...args] = argv;
  const store = openCaseStore(join(io.cwd, '.pinpoint'));
  try {
    switch (command) {
      case '--help':
        parse(args, {}, 0);
        io.stdout.write(`${USAGE}\n`);
        return 0;
      case 'cases':
        parse(args, {}, 0);
        return await casesCommand(store, io);
      case 'show':
        return await showCommand(store, parse(args, {}, 1).positionals[0] ?? '', io);
      case 'shrink': {
        const { values, positionals } = parse(
          args,
          {
            'base-url': { type: 'string' },
            mode: { type: 'string' },
            repeats: { type: 'string' },
            'budget-ms': { type: 'string' },
          },
          1,
        );
        const baseUrl = text(values['base-url']);
        if (baseUrl === undefined) throw new UsageError('shrink needs --base-url <url>');
        return await shrinkCommand(store, positionals[0] ?? '', io, {
          baseUrl,
          mode: modeOf(values.mode),
          repeats: positiveInt('repeats', values.repeats),
          budgetMs: positiveInt('budget-ms', values['budget-ms']),
        });
      }
      case 'export': {
        const { values, positionals } = parse(args, { kind: { type: 'string' } }, 1);
        const kind = text(values.kind) ?? 'http';
        if (kind !== 'http' && kind !== 'playwright') {
          throw new UsageError(`--kind must be http or playwright, not "${kind}"`);
        }
        return await exportCommand(store, positionals[0] ?? '', io, kind);
      }
      case 'localize': {
        const { values, positionals } = parse(
          args,
          { 'base-url': { type: 'string' }, mode: { type: 'string' }, root: { type: 'string' } },
          1,
        );
        const baseUrl = text(values['base-url']);
        if (baseUrl === undefined) throw new UsageError('localize needs --base-url <url>');
        return await localizeCommand(store, positionals[0] ?? '', io, {
          baseUrl,
          mode: modeOf(values.mode),
          root: text(values.root),
        });
      }
      case 'guard': {
        const { values, positionals } = parse(args, { only: { type: 'string' } }, 'any');
        const only = guardsOf(values.only);
        return await guardCommand(positionals.length > 0 ? positionals : ['src'], only, io);
      }
      case 'serve': {
        const { values } = parse(args, { stdio: { type: 'boolean' } }, 0);
        if (values.stdio !== true) throw new UsageError('serve needs --stdio');
        await serve(io.stdin ?? process.stdin, io.stdout, io);
        return 0;
      }
      case 'explore': {
        const { values } = parse(
          args,
          {
            'base-url': { type: 'string' },
            spec: { type: 'string' },
            trace: { type: 'string', multiple: true },
            users: { type: 'string' },
            'skip-fuzz': { type: 'boolean' },
            schemathesis: { type: 'string' },
            seed: { type: 'string' },
            'max-examples': { type: 'string' },
          },
          0,
        );
        const baseUrl = text(values['base-url']);
        if (baseUrl === undefined) throw new UsageError('explore needs --base-url <url>');
        return await exploreCommand(store, io, {
          baseUrl,
          spec: text(values.spec),
          traces: values.trace as string[] | undefined,
          users: text(values.users),
          skipFuzz: values['skip-fuzz'] === true,
          schemathesis: text(values.schemathesis),
          seed: positiveInt('seed', values.seed),
          maxExamples: positiveInt('max-examples', values['max-examples']),
        });
      }
      case 'mcp': {
        const { values } = parse(args, { 'base-url': { type: 'string' } }, 0);
        return await mcpCommand(io, text(values['base-url']));
      }
      case 'fix': {
        const { values, positionals } = parse(
          args,
          {
            model: { type: 'string' },
            strategy: { type: 'string' },
            n: { type: 'string' },
            k: { type: 'string' },
            t: { type: 'string' },
            seed: { type: 'string' },
            cassette: { type: 'string' },
            record: { type: 'boolean' },
            replay: { type: 'boolean' },
          },
          1,
        );
        const strategy = text(values.strategy);
        if (strategy !== undefined && !['single', 'best-of-n', 'rsa'].includes(strategy)) {
          throw new UsageError(`--strategy must be single, best-of-n or rsa, not "${strategy}"`);
        }
        if (values.record === true && values.replay === true) {
          throw new UsageError('use --record or --replay, not both');
        }
        const cassette = text(values.cassette);
        if (cassette === undefined && (values.record === true || values.replay === true)) {
          throw new UsageError('--record and --replay need --cassette <file>');
        }
        return await fixCommand(store, positionals[0] ?? '', io, {
          model: text(values.model),
          strategy: strategy as 'single' | 'best-of-n' | 'rsa' | undefined,
          N: positiveInt('n', values.n),
          K: positiveInt('k', values.k),
          T: positiveInt('t', values.t),
          seed: positiveInt('seed', values.seed),
          cassette: cassette === undefined ? undefined : resolve(io.cwd, cassette),
          cassetteMode:
            values.record === true ? 'record' : values.replay === true ? 'replay' : 'auto',
        });
      }
      case 'bisect': {
        const { values, positionals } = parse(
          args,
          { good: { type: 'string' }, bad: { type: 'string' } },
          1,
        );
        const good = text(values.good);
        if (good === undefined) throw new UsageError('bisect needs --good <ref>');
        return await bisectCommand(store, positionals[0] ?? '', io, {
          good,
          bad: text(values.bad),
        });
      }
      case 'dashboard': {
        const { values } = parse(args, { port: { type: 'string' } }, 0);
        return await dashboardCommand(io, { port: positiveInt('port', values.port) });
      }
      default:
        throw new UsageError(
          command === undefined ? 'no command given' : `unknown command "${command}"`,
        );
    }
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr.write(`${USAGE}\npinpoint: ${error.message}\n`);
      return 2;
    }
    io.stderr.write(`${describeError(error)}\n`);
    return 1;
  }
}

/** "<code>: <message>", taking the code from the error or its cause (fetch wraps ECONNREFUSED). */
function describeError(error: unknown): string {
  if (error instanceof PinpointError) return `${error.code}: ${error.message}`;
  if (!(error instanceof Error)) return `E_UNEXPECTED: ${String(error)}`;
  const cause = error.cause instanceof Error ? error.cause : undefined;
  const code = codeOf(error) ?? codeOf(cause) ?? 'E_UNEXPECTED';
  return `${code}: ${error.message}${cause ? ` (${cause.message})` : ''}`;
}

function codeOf(error: Error | undefined): string | undefined {
  const code = (error as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}
