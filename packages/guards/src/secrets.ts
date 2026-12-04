// Hard-coded secrets, found by secretlint's recommended rules (registry entry secrets-scan: use).
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { type Finding, projectPath, toPosix } from '@pinpoint/core';
import { lintSource } from '@secretlint/core';
import { presetRecommend } from '@secretlint/core/builtin';

const CONFIG = {
  rules: [{ id: '@secretlint/secretlint-rule-preset-recommend', rule: presetRecommend }],
};
const RULE_PREFIX = '@secretlint/secretlint-rule-';

/**
 * One `high` finding per secret secretlint finds in the given files (absolute or relative to
 * `root`). The message and proof carry the rule and a masked value (its first 4 characters, the
 * rest as `*`), never the secret itself. Sorted by file, line and rule.
 */
export async function scanSecrets(
  files: readonly string[],
  opts: { root: string },
): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const given of files) {
    const absolute = isAbsolute(given) ? given : join(opts.root, given);
    const file = projectPath(absolute, opts.root) ?? toPosix(given);
    const content = await readFile(absolute, 'utf8');
    const result = await lintSource({
      source: { filePath: absolute, content, contentType: 'text' },
      options: { config: CONFIG, maskSecrets: true },
    });
    for (const message of result.messages) {
      const rule = message.ruleId.startsWith(RULE_PREFIX)
        ? message.ruleId.slice(RULE_PREFIX.length)
        : message.ruleId;
      const masked = mask(content.slice(message.range[0], message.range[1]));
      const line = message.loc.start.line;
      findings.push({
        id: `secret:${rule}:${file}:${line}`,
        guard: 'secret',
        file,
        line,
        severity: 'high',
        message: `${rule}: ${masked}`,
        proof: { rule, masked, kind: message.messageId },
      });
    }
  }
  return findings.sort((a, b) => compare(a.file, b.file) || a.line - b.line || compare(a.id, b.id));
}

function mask(value: string): string {
  return value.slice(0, 4) + '*'.repeat(Math.max(0, value.length - 4));
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
