// Failure signatures: a stable identity for "the same bug", equal on Windows and POSIX.
// Frames are file:function without line numbers, so a signature survives patches.
import { createHash } from 'node:crypto';
import { toPosix } from './paths';
import type { FailureSignature } from './schema';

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
const LOCATION = /^(.+):\d+:\d+$/;
const DRIVE = /^[A-Za-z]:\//;

/** In-app frames as "posix/relative/path.ts:function", innermost first, at most `max`. */
export function inAppFrames(stack: string, projectRoot: string, max = 3): string[] {
  const root = absolutePosix(projectRoot).replace(/\/+$/, '');
  const frames: string[] = [];
  for (const line of stack.split(/\r?\n/)) {
    if (frames.length >= max) break;
    const frame = parseFrame(line);
    if (frame === undefined || frame.file.startsWith('node:')) continue;
    const relative = relativeToRoot(absolutePosix(frame.file), root);
    if (relative === undefined || relative.split('/').includes('node_modules')) continue;
    frames.push(`${relative}:${frame.fn ?? '<anonymous>'}`);
  }
  return frames;
}

function parseFrame(line: string): { fn?: string; file: string } | undefined {
  const withFn = FRAME_WITH_FN.exec(line);
  const fn = withFn?.[1];
  const location = withFn ? withFn[2] : FRAME_BARE.exec(line)?.[1];
  const file = location === undefined ? undefined : LOCATION.exec(location)?.[1];
  if (file === undefined) return undefined; // "<anonymous>", "native", "index 0", ...
  return fn === undefined ? { file } : { fn, file };
}

/** Strips file://, drops the slash before a drive letter, and converts to POSIX separators. */
function absolutePosix(path: string): string {
  if (!path.startsWith('file://')) return toPosix(path);
  const decoded = decodeFileUrlPath(path.slice('file://'.length));
  return toPosix(
    decoded.startsWith('/') && DRIVE.test(decoded.slice(1)) ? decoded.slice(1) : decoded,
  );
}

function decodeFileUrlPath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path; // not percent-encoded after all; use it as written
  }
}

/** The path below `root`, or undefined outside it. Windows roots (C:/...) compare case-insensitively. */
function relativeToRoot(path: string, root: string): string | undefined {
  const head = path.slice(0, root.length);
  const sameRoot = DRIVE.test(root) ? head.toLowerCase() === root.toLowerCase() : head === root;
  if (!sameRoot || path[root.length] !== '/') return undefined;
  return path.slice(root.length + 1);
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
