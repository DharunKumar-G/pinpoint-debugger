import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { openCaseStore, PinpointError } from '@pinpoint/core';
import { casesCommand } from './commands/cases';
import { exportCommand } from './commands/export';
import { showCommand } from './commands/show';
import { shrinkCommand } from './commands/shrink';

export type CliIO = {
  stdout: { write(s: string): void };
  stderr: { write(s: string): void };
  cwd: string;
};

const USAGE = [
  'usage: pinpoint <cases|show|shrink|export> ...',
  '  pinpoint cases',
  '  pinpoint show <caseId>',
  '  pinpoint shrink <caseId> --base-url <url> [--mode http|ui] [--repeats N] [--budget-ms N]',
  '  pinpoint export <caseId> [--kind http|playwright]',
].join('\n');

class UsageError extends Error {}

type Option = { type: 'string' };

/** Parses one command's arguments: exactly `positionals` positionals, and only the given options. */
function parse(args: readonly string[], options: Record<string, Option>, positionals: number) {
  let parsed: { values: Record<string, unknown>; positionals: string[] };
  try {
    parsed = parseArgs({ args: [...args], options, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  if (parsed.positionals.length !== positionals) {
    throw new UsageError(`expected ${positionals} argument(s), got ${parsed.positionals.length}`);
  }
  return {
    values: parsed.values as Record<string, string | undefined>,
    positionals: parsed.positionals,
  };
}

function positiveInt(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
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
        const baseUrl = values['base-url'];
        if (baseUrl === undefined) throw new UsageError('shrink needs --base-url <url>');
        const mode = values.mode;
        if (mode !== undefined && mode !== 'http' && mode !== 'ui') {
          throw new UsageError(`--mode must be http or ui, not "${mode}"`);
        }
        return await shrinkCommand(store, positionals[0] ?? '', io, {
          baseUrl,
          mode,
          repeats: positiveInt('repeats', values.repeats),
          budgetMs: positiveInt('budget-ms', values['budget-ms']),
        });
      }
      case 'export': {
        const { values, positionals } = parse(args, { kind: { type: 'string' } }, 1);
        const kind = values.kind ?? 'http';
        if (kind !== 'http' && kind !== 'playwright') {
          throw new UsageError(`--kind must be http or playwright, not "${kind}"`);
        }
        return await exportCommand(store, positionals[0] ?? '', io, kind);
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
