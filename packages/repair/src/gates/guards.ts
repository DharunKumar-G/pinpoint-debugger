// Gate 6: the patch adds no guard findings in the files it touches.
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import type { Clock, Finding, GateResult } from '@pinpoint/core';
import {
  checkApis,
  checkPackages,
  checkRedos,
  cryptoRules,
  loadPopularNpm,
  type RegistryClient,
  scanSecrets,
} from '@pinpoint/guards';
import { firstLines } from './detail';
import { isCodeFile } from './diff-rules';

export type GuardGateOptions = {
  /** With a registry client and clock, imports are checked too (never in tests without fakes). */
  registry?: RegistryClient;
  clock?: Clock;
};

/** Gate 6: findings in `files` after the patch (in `afterRoot`) that were not there before. */
export async function guardGate(
  files: readonly string[],
  beforeRoot: string,
  afterRoot: string,
  opts: GuardGateOptions,
): Promise<GateResult> {
  const name = 'no new guard findings';
  const code = files.filter(isCodeFile);
  const before = await findings(await existing(code, beforeRoot), beforeRoot, opts);
  const after = await findings(await existing(code, afterRoot), afterRoot, opts);
  const left = new Map<string, number>();
  for (const f of before) left.set(keyOf(f), (left.get(keyOf(f)) ?? 0) + 1);
  const added: Finding[] = [];
  for (const f of after) {
    const n = left.get(keyOf(f)) ?? 0;
    if (n > 0) left.set(keyOf(f), n - 1);
    else added.push(f);
  }
  if (added.length === 0) {
    return { gate: 6, name, pass: true, detail: `${code.length} changed file(s) checked` };
  }
  const lines = added
    .map((f) => `${f.guard} ${f.file}:${f.line}: ${stableMessage(f.message)}`)
    .sort();
  return { gate: 6, name, pass: false, detail: firstLines(lines, 10) };
}

/** A finding's message without measured timings (ReDoS messages carry the timing curve). */
export function stableMessage(message: string): string {
  return message.replace(/\bn=\d+/g, 'n=<n>').replace(/\d+(?:\.\d+)?\s?ms\b/g, '<n> ms');
}

const keyOf = (f: Finding) => `${f.guard}\u0000${f.file}\u0000${stableMessage(f.message)}`;

async function findings(files: string[], root: string, opts: GuardGateOptions): Promise<Finding[]> {
  if (files.length === 0) return [];
  const found = await checkRedos(files, root);
  found.push(...(await cryptoRules(files, { root })), ...(await scanSecrets(files, { root })));
  const tsconfig = await firstExisting(root, ['tsconfig.base.json', 'tsconfig.json']);
  if (tsconfig !== undefined) found.push(...(await checkApis(files, { root, tsconfig })));
  if (opts.registry !== undefined && opts.clock !== undefined) {
    found.push(
      ...(await checkPackages({ files, manifests: [], root }, opts.registry, {
        clock: opts.clock,
        popular: await loadPopularNpm(),
      })),
    );
  }
  return found;
}

async function existing(files: readonly string[], root: string): Promise<string[]> {
  const out: string[] = [];
  for (const file of files) {
    try {
      await access(join(root, file));
      out.push(file);
    } catch {
      // new in the patch (before) or deleted by it (after)
    }
  }
  return out;
}

/** The first of `names` that exists in `root`, as a full path. */
async function firstExisting(root: string, names: readonly string[]): Promise<string | undefined> {
  for (const name of names) {
    const path = join(root, name);
    try {
      await access(path);
      return path;
    } catch {
      // try the next one
    }
  }
  return undefined;
}
