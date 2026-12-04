import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join, relative, resolve } from 'node:path';
import {
  type Finding,
  type GuardReport,
  PinpointError,
  systemClock,
  toPosix,
  writeJson,
} from '@pinpoint/core';
import {
  checkApis,
  checkPackages,
  checkRedos,
  cryptoRules,
  loadPopularNpm,
  npmRegistryClient,
  scanSecrets,
} from '@pinpoint/guards';
import type { CliIO } from '../main';

export const GUARDS = ['package', 'api', 'redos', 'crypto', 'secret'] as const;
export type GuardName = (typeof GUARDS)[number];

const SOURCE = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const TYPESCRIPT = new Set(['.ts', '.tsx', '.mts', '.cts']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.pinpoint', 'dist', 'coverage']);
const TSCONFIGS = ['tsconfig.base.json', 'tsconfig.json'];

/**
 * Runs the guards over files and folders (relative to `cwd`): source files and package.json
 * manifests (and `.env*` files for the secret scan), found recursively outside node_modules. The package guard reads npm registry metadata
 * only, cached in `<cwd>/.pinpoint/cache/registry`; nothing is installed. Findings are sorted by
 * file, then line.
 */
export async function runGuards(
  paths: readonly string[],
  only: readonly GuardName[],
  cwd: string,
): Promise<Finding[]> {
  const { sources, manifests, others } = await collect(paths, cwd);
  const findings: Finding[] = [];
  if (only.includes('redos')) findings.push(...(await checkRedos(sources, cwd)));
  if (only.includes('crypto')) findings.push(...(await cryptoRules(sources, { root: cwd })));
  if (only.includes('secret')) {
    const files = [...sources, ...manifests, ...others].sort(compare);
    findings.push(...(await scanSecrets(files, { root: cwd })));
  }
  if (only.includes('package')) {
    const client = npmRegistryClient({
      cacheDir: join(cwd, '.pinpoint', 'cache', 'registry'),
      clock: systemClock,
    });
    const popular = await loadPopularNpm();
    findings.push(
      ...(await checkPackages({ files: sources, manifests, root: cwd }, client, {
        clock: systemClock,
        popular,
      })),
    );
  }
  if (only.includes('api')) {
    const typescript = sources.filter((file) => TYPESCRIPT.has(extname(file)));
    const tsconfig = TSCONFIGS.map((name) => join(cwd, name)).find((file) => existsSync(file));
    if (typescript.length > 0) {
      findings.push(
        ...(await checkApis(typescript, { root: cwd, ...(tsconfig ? { tsconfig } : {}) })),
      );
    }
  }
  return findings.sort(
    (a, b) => compare(a.file, b.file) || a.line - b.line || compare(a.guard, b.guard),
  );
}

/** Lines kept above and below a finding in the report. */
const CONTEXT = 2;

/** The findings with the code around each (none for secrets), for the dashboard. */
export async function guardReport(
  findings: readonly Finding[],
  paths: readonly string[],
  guards: readonly GuardName[],
  cwd: string,
): Promise<GuardReport> {
  const files = new Map<string, Promise<string[] | undefined>>();
  const linesOf = (file: string) => {
    let pending = files.get(file);
    if (pending === undefined) {
      pending = readFile(resolve(cwd, file), 'utf8')
        .then((text) => text.split(/\r?\n/))
        .catch(() => undefined);
      files.set(file, pending);
    }
    return pending;
  };
  const snippets: GuardReport['snippets'] = {};
  for (const finding of findings) {
    if (finding.guard === 'secret') continue;
    const lines = await linesOf(finding.file);
    if (lines === undefined || finding.line > lines.length) continue;
    const start = Math.max(1, finding.line - CONTEXT);
    snippets[finding.id] = { start, lines: lines.slice(start - 1, finding.line + CONTEXT) };
  }
  return { paths: [...paths], guards: [...guards], findings: [...findings], snippets };
}

/**
 * `pinpoint guard`: `<severity>\t<guard>\t<file>:<line>\t<message>` per finding; exit code 0.
 * Also saves `.pinpoint/guard-report.json` for the dashboard's project checks.
 */
export async function guardCommand(
  paths: readonly string[],
  only: readonly GuardName[],
  io: CliIO,
): Promise<number> {
  const findings = await runGuards(paths, only, io.cwd);
  await writeJson(
    join(io.cwd, '.pinpoint', 'guard-report.json'),
    await guardReport(findings, paths, only, io.cwd),
  );
  for (const finding of findings) {
    const message = finding.message.replace(/\s*\r?\n\s*/g, ' ');
    io.stdout.write(
      `${finding.severity}\t${finding.guard}\t${finding.file}:${finding.line}\t${message}\n`,
    );
  }
  return 0;
}

async function collect(
  paths: readonly string[],
  cwd: string,
): Promise<{ sources: string[]; manifests: string[]; others: string[] }> {
  const sources: string[] = [];
  const manifests: string[] = [];
  const others: string[] = [];
  const add = (file: string) => {
    const path = toPosix(relative(cwd, file));
    if (basename(file) === 'package.json') manifests.push(path);
    else if (basename(file).startsWith('.env')) others.push(path);
    else if (SOURCE.has(extname(file)) && !file.endsWith('.d.ts')) sources.push(path);
  };
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await walk(join(dir, entry.name));
      } else if (entry.isFile()) {
        add(join(dir, entry.name));
      }
    }
  };
  for (const path of paths) {
    const absolute = resolve(cwd, path);
    const info = await stat(absolute).catch(() => undefined);
    if (info === undefined) throw new PinpointError('E_PATH', `no such file or folder: ${path}`);
    if (info.isDirectory()) await walk(absolute);
    else add(absolute);
  }
  return {
    sources: [...new Set(sources)].sort(),
    manifests: [...new Set(manifests)].sort(),
    others: [...new Set(others)].sort(),
  };
}

function compare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
