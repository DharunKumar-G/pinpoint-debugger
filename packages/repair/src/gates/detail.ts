/**
 * Makes a gate detail stable across machines and runs, so the same patch always gets the same
 * report text (merge prompts include it, and cassettes key on the prompt): folders become relative
 * paths, local ports become <host>, and timings become <n> ms.
 */
export function stableDetail(text: string, dirs: readonly string[]): string {
  let out = text.replaceAll('\r\n', '\n');
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
    for (const form of new Set([dir, dir.replaceAll('\\', '/')])) {
      const trimmed = form.replace(/[\\/]+$/, '');
      if (trimmed === '') continue;
      const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(`${escaped}[\\\\/]?`, 'gi'), '');
    }
  }
  return out
    .replace(/\\(?=[\w.-]+[\\/.])/g, '/')
    .replace(/\b(?:127\.0\.0\.1|localhost|\[::1\]):\d+/g, '<host>')
    .replace(/\b\d+(?:\.\d+)?\s?ms\b/g, '<n> ms');
}

/** At most `max` lines, with a count of the rest. */
export function firstLines(lines: readonly string[], max: number): string {
  const shown = lines.slice(0, max);
  return lines.length > max
    ? [...shown, `... ${lines.length - max} more`].join('\n')
    : shown.join('\n');
}
