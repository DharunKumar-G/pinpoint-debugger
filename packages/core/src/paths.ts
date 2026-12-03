/** Converts Windows separators to POSIX ones. Paths stored in case files are always POSIX. */
export function toPosix(p: string): string {
  return p.replaceAll('\\', '/');
}
