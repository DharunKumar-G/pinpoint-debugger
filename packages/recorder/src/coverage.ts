// Per-run line coverage of the app's own files, taken in-process from V8 through node:inspector
// and mapped back to source lines through the script's inline source map (registry entries
// v8-coverage and source-maps; the spike log there says why v8-to-istanbul is not used).
import { readFile } from 'node:fs/promises';
import { Session } from 'node:inspector/promises';
import { fileURLToPath } from 'node:url';
import { type LineHits, projectPath } from '@pinpoint/core';
import { type RawSourceMap, SourceMapConsumer } from 'source-map';

type Range = { startOffset: number; endOffset: number; count: number };
type FunctionCoverage = { ranges: Range[] };
type ScriptCoverage = { scriptId: string; url: string; functions: FunctionCoverage[] };

/** A script of the app that coverage can be mapped for. */
type AppScript = {
  /** Project-relative POSIX path of the source file. */
  file: string;
  /**
   * Each source line that holds code -> the offset, in the code V8 ran, of the line's first token.
   * A line counts as run as often as the innermost V8 range around that token.
   */
  firstTokens: ReadonlyMap<number, number>;
};

export type CoverageSession = {
  /** Drops every count so far: the next take covers only what runs after this. */
  reset(): Promise<void>;
  /** Line hits since the last reset or take, then resets the counters. */
  take(): Promise<LineHits>;
};

const INLINE_MAP =
  /\/\/[#@] sourceMappingURL=data:application\/json[^,]*;base64,([A-Za-z0-9+/=]+)\s*$/;
/** Pinpoint's own workspace packages (the recorder's siblings); installed ones sit in node_modules. */
const PINPOINT_PACKAGES = fileURLToPath(new URL('../../', import.meta.url));

/**
 * V8 keeps one precise-coverage state per process, so every recorder shares one inspector
 * session. It starts at once: functions compiled before precise coverage starts never get block
 * counters, and stopping and restarting it loses them, so it is never stopped.
 */
let shared: Promise<Session> | undefined;

function startShared(): Promise<Session> {
  shared ??= (async () => {
    const session = new Session();
    session.connect();
    await session.post('Profiler.enable');
    await session.post('Debugger.enable');
    await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
    return session;
  })();
  return shared;
}

/**
 * Coverage of the files under `projectRoot`, outside node_modules and Pinpoint's own packages.
 * Scripts that can't be mapped to their source (no inline source map and not the file on disk,
 * like code run by Vitest's module runner) are left out rather than guessed.
 */
export function coverageSession(projectRoot: string): CoverageSession {
  const ready = startShared();
  const ownPackages = projectPath(PINPOINT_PACKAGES, projectRoot);
  const scripts = new Map<string, Promise<AppScript | undefined>>();
  let queue: Promise<unknown> = Promise.resolve();

  /** Calls run one at a time, so a reset never lands in the middle of a take. */
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  }

  async function precise(session: Session): Promise<ScriptCoverage[]> {
    const { result } = (await session.post('Profiler.takePreciseCoverage')) as {
      result: ScriptCoverage[];
    };
    return result;
  }

  function appFile(url: string): string | undefined {
    const file = projectPath(url, projectRoot);
    if (file === undefined || file.split('/').includes('node_modules')) return undefined;
    if (ownPackages !== undefined && file.startsWith(`${ownPackages}/`)) return undefined;
    return file;
  }

  function script(session: Session, coverage: ScriptCoverage): Promise<AppScript | undefined> {
    let known = scripts.get(coverage.scriptId);
    if (known === undefined) {
      known = loadScript(session, coverage);
      scripts.set(coverage.scriptId, known);
    }
    return known;
  }

  async function loadScript(
    session: Session,
    coverage: ScriptCoverage,
  ): Promise<AppScript | undefined> {
    const file = appFile(coverage.url);
    if (file === undefined) return undefined;
    const path = coverage.url.startsWith('file:') ? fileURLToPath(coverage.url) : coverage.url;
    const { scriptSource: source } = (await session.post('Debugger.getScriptSource', {
      scriptId: coverage.scriptId,
    })) as { scriptSource: string };
    const map = INLINE_MAP.exec(source)?.[1];
    if (map !== undefined) {
      const raw = JSON.parse(Buffer.from(map, 'base64').toString('utf8')) as RawSourceMap;
      const firstTokens = await mappedFirstTokens(raw, source);
      return firstTokens === undefined ? undefined : { file, firstTokens };
    }
    // Without a map, positions are only right if V8 ran the file as it is on disk (plain
    // JavaScript, or Node's own type stripping, which keeps every offset).
    const onDisk = await readFile(path, 'utf8').catch(() => undefined);
    if (onDisk === undefined || onDisk.length !== source.length) return undefined;
    return { file, firstTokens: ownFirstTokens(source) };
  }

  async function take(): Promise<LineHits> {
    const session = await ready;
    const hits: LineHits = {};
    for (const coverage of await precise(session)) {
      const app = await script(session, coverage);
      if (app === undefined) continue;
      const lines = lineHits(app, coverage.functions);
      if (Object.keys(lines).length > 0) hits[app.file] = lines;
    }
    return sortedHits(hits);
  }

  return {
    reset: () =>
      serial(async () => {
        await precise(await ready);
      }),
    take: () => serial(take),
  };
}

/**
 * For a one-file source map: each source line that generated code maps to -> the generated offset
 * of its first token (the mapping with the lowest source column).
 */
async function mappedFirstTokens(
  raw: RawSourceMap,
  generated: string,
): Promise<Map<number, number> | undefined> {
  if (raw.sources.length !== 1) return undefined; // bundles are not supported
  const lineStarts = startsOfLines(generated);
  return SourceMapConsumer.with(raw, null, (consumer) => {
    const first = new Map<number, { column: number; offset: number }>();
    consumer.eachMapping((mapping) => {
      if (mapping.originalLine === null || mapping.originalColumn === null) return;
      const offset = (lineStarts[mapping.generatedLine - 1] ?? 0) + mapping.generatedColumn;
      const known = first.get(mapping.originalLine);
      if (known === undefined || mapping.originalColumn < known.column) {
        first.set(mapping.originalLine, { column: mapping.originalColumn, offset });
      }
    });
    return new Map([...first].map(([line, token]) => [line, token.offset]));
  });
}

/** For a script that is its own source: each non-blank line -> its first non-space character. */
function ownFirstTokens(source: string): Map<number, number> {
  const tokens = new Map<number, number>();
  const lineStarts = startsOfLines(source);
  lineStarts.forEach((start, index) => {
    const end = lineStarts[index + 1] ?? source.length;
    const indent = /^[ \t]*/.exec(source.slice(start, end))?.[0].length ?? 0;
    if (source.slice(start + indent, end).trim() !== '') tokens.set(index + 1, start + indent);
  });
  return tokens;
}

function startsOfLines(text: string): number[] {
  const starts = [0];
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) {
    starts.push(at + 1);
  }
  return starts;
}

/**
 * Hits per source line: the count of the innermost range around the line's first token. V8
 * reports only the functions that ran since the last take, so a token outside every reported
 * range did not run. (v8-to-istanbul counts such lines as run, and keeps a line's outer count
 * unless a range spans the whole line, indentation included.)
 */
function lineHits(app: AppScript, functions: readonly FunctionCoverage[]): Record<string, number> {
  const ranges = functions.flatMap((fn) => fn.ranges);
  const lines: Record<string, number> = {};
  for (const [line, offset] of app.firstTokens) {
    let innermost: Range | undefined;
    for (const range of ranges) {
      if (offset < range.startOffset || offset >= range.endOffset) continue;
      const span = range.endOffset - range.startOffset;
      if (innermost === undefined || span <= innermost.endOffset - innermost.startOffset) {
        innermost = range;
      }
    }
    if (innermost !== undefined && innermost.count > 0) lines[String(line)] = innermost.count;
  }
  return lines;
}

/** Files in ascending order (line keys are integers, which objects keep in ascending order). */
function sortedHits(hits: LineHits): LineHits {
  return Object.fromEntries(
    Object.keys(hits)
      .sort()
      .map((file) => [file, hits[file] ?? {}]),
  );
}
