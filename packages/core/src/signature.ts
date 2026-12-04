// Failure signatures: a stable identity for "the same bug", equal on Windows and POSIX.
// Frames are file:function without line numbers, so a signature survives patches.
import { createHash } from 'node:crypto';
import { projectPath } from './paths';
import type { CrashSite, FailureSignature } from './schema';

export type SignatureInput = {
  kind: FailureSignature['kind'];
  type?: string;
  message: string;
  stack?: string;
  route?: string;
  status?: number;
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const HEX_RUN = /[0-9a-f]{8,}/gi;
const INTEGER = /\d+/g;
const SPACE_RUN = / {2,}/g;

export function normalizeMessage(message: string): string {
  return message
    .replaceAll('\r\n', '\n')
    .trim()
    .replace(UUID, '<uuid>')
    .replace(HEX_RUN, '<hex>')
    .replace(INTEGER, '<n>')
    .replace(SPACE_RUN, ' ');
}

// V8 frames: "at fn (location)" or "at location", where location is "path:line:col".
const FRAME_WITH_FN = /^\s*at (?:async )?(.+?) \((.+)\)$/;
const FRAME_BARE = /^\s*at (?:async )?(.+)$/;
const LOCATION = /^(.+):(\d+):\d+$/;

/** In-app frames as "posix/relative/path.ts:function", innermost first, at most `max`. */
export function inAppFrames(stack: string, projectRoot: string, max = 3): string[] {
  const frames: string[] = [];
  for (const line of stack.split(/\r?\n/)) {
    if (frames.length >= max) break;
    const frame = parseFrame(line);
    if (frame === undefined || frame.file.startsWith('node:')) continue;
    const relative = projectPath(frame.file, projectRoot);
    if (relative === undefined || relative.split('/').includes('node_modules')) continue;
    frames.push(`${relative}:${frame.fn ?? '<anonymous>'}`);
  }
  return frames;
}

/**
 * In-app frames with their line numbers, innermost first, at most `max`: where the failure
 * happened, for ranking. Line numbers stay out of signatures (see `inAppFrames`).
 */
export function crashSites(stack: string, projectRoot: string, max = 3): CrashSite[] {
  const sites: CrashSite[] = [];
  for (const line of stack.split(/\r?\n/)) {
    if (sites.length >= max) break;
    const frame = parseFrame(line);
    if (frame === undefined || frame.file.startsWith('node:')) continue;
    const relative = projectPath(frame.file, projectRoot);
    if (relative === undefined || relative.split('/').includes('node_modules')) continue;
    sites.push({
      file: relative,
      line: frame.line,
      ...(frame.fn === undefined || frame.fn === '<anonymous>' ? {} : { fn: frame.fn }),
    });
  }
  return sites;
}

function parseFrame(line: string): { fn?: string; file: string; line: number } | undefined {
  const withFn = FRAME_WITH_FN.exec(line);
  const fn = withFn?.[1];
  const location = withFn ? withFn[2] : FRAME_BARE.exec(line)?.[1];
  const parsed = location === undefined ? undefined : LOCATION.exec(location);
  const file = parsed?.[1];
  if (file === undefined) return undefined; // "<anonymous>", "native", "index 0", ...
  const at = Number(parsed?.[2]);
  return fn === undefined ? { file, line: at } : { fn, file, line: at };
}

export function makeSignature(input: SignatureInput, projectRoot: string): FailureSignature {
  const message = normalizeMessage(input.message);
  const frames = input.stack === undefined ? [] : inAppFrames(input.stack, projectRoot);
  const identity = [
    input.kind,
    input.type ?? null,
    message,
    frames,
    input.route ?? null,
    input.status ?? null,
  ];
  const hash = createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 16);
  return {
    kind: input.kind,
    ...(input.type === undefined ? {} : { type: input.type }),
    message,
    frames,
    ...(input.route === undefined ? {} : { route: input.route }),
    ...(input.status === undefined ? {} : { status: input.status }),
    hash,
  };
}

export function sameFailure(a: FailureSignature, b: FailureSignature): boolean {
  return a.hash === b.hash;
}
