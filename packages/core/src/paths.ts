/** Converts Windows separators to POSIX ones. Paths stored in case files are always POSIX. */
export function toPosix(p: string): string {
  return p.replaceAll('\\', '/');
}

const DRIVE = /^[A-Za-z]:\//;

/**
 * The POSIX path of a file (or file:// URL) relative to `projectRoot`, or undefined when it is not
 * below the root. Windows drive letters compare case-insensitively, so `file:///C:/x/a.ts` under
 * `c:\x` gives `a.ts`, as `/x/a.ts` under `/x/` does on POSIX.
 */
export function projectPath(fileOrUrl: string, projectRoot: string): string | undefined {
  const root = absolutePosix(projectRoot).replace(/\/+$/, '');
  const path = absolutePosix(fileOrUrl).replace(/\/+$/, '');
  const head = path.slice(0, root.length);
  const sameRoot = DRIVE.test(root) ? head.toLowerCase() === root.toLowerCase() : head === root;
  if (!sameRoot || path[root.length] !== '/' || path.length === root.length + 1) return undefined;
  return path.slice(root.length + 1);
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
