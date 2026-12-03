import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { type Clock, type Finding, projectPath, toPosix } from '@pinpoint/core';
import { hallucinationPattern, nearPopularName } from './heuristics';
import { importedPackages, type PackageUse, packageName } from './imports';
import type { RegistryClient } from './registry';

export type PackageCheckInput = {
  /** Source files whose imports are checked (absolute or relative to `root`). */
  files: readonly string[];
  /** package.json files whose dependencies are checked. */
  manifests: readonly string[];
  root: string;
};

type Severity = Finding['severity'];
type Verdict = { severity: Severity; message: string; proof: Record<string, unknown> } | undefined;

const DAY_MS = 24 * 60 * 60 * 1000;
const NEW_DAYS = 30;
const FEW_DOWNLOADS = 100;
/** Old and widely used: a naming pattern or a near popular name is then a coincidence. */
const ESTABLISHED = { downloads: 10_000, days: 365 };
const DEPENDENCY_SECTIONS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];
const LOCAL_SPEC = /^(workspace|file|link|portal|git|git\+[a-z]+|https?|github):/;
const RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2 };

/**
 * Checks every package the files import or the manifests depend on against the registry
 * (registry metadata only; nothing is installed). `high` for a package the registry does not
 * have; `medium` for one created fewer than 30 days ago, with install scripts, 1-2 edits from a
 * popular name, or named like a made-up package (unless established); `low` for fewer than 100
 * downloads last week or no repository link. One finding per use, with all its reasons.
 */
export async function checkPackages(
  input: PackageCheckInput,
  client: RegistryClient,
  opts: { clock: Clock; popular: readonly string[] },
): Promise<Finding[]> {
  const uses = [
    ...(await importedPackages(input.files, input.root)),
    ...(await manifestPackages(input.manifests, input.root)),
  ];
  const now = opts.clock.now();
  const verdicts = new Map<string, Promise<Verdict>>();
  const findings: Finding[] = [];
  for (const use of uses) {
    let pending = verdicts.get(use.name);
    if (pending === undefined) {
      pending = judge(use.name, client, now, opts.popular);
      verdicts.set(use.name, pending);
    }
    const verdict = await pending;
    if (verdict === undefined) continue;
    findings.push({
      id: `package:${use.file}:${use.line}:${use.name}`,
      guard: 'package',
      file: use.file,
      line: use.line,
      severity: verdict.severity,
      message: verdict.message,
      proof: verdict.proof,
    });
  }
  return findings.sort((a, b) => compare(a.file, b.file) || a.line - b.line || compare(a.id, b.id));
}

async function judge(
  name: string,
  client: RegistryClient,
  now: number,
  popular: readonly string[],
): Promise<Verdict> {
  const near = nearPopularName(name, popular);
  const pattern = hallucinationPattern(name);
  const packument = await client.packument(name);
  if (packument === undefined) {
    const hints = [
      ...(near === undefined ? [] : [`did you mean ${near}?`]),
      ...(pattern === undefined ? [] : [pattern]),
    ];
    return {
      severity: 'high',
      message: `"${name}" is not on the npm registry${hints.length > 0 ? ` (${hints.join('; ')})` : ''}. An AI may have made it up, and anyone can publish that name with malware: never install it`,
      proof: { package: name, exists: false, ...(near === undefined ? {} : { didYouMean: near }) },
    };
  }

  const downloads = await client.weeklyDownloads(name);
  const createdMs = Date.parse(packument.created);
  const ageDays = Number.isNaN(createdMs) ? undefined : Math.floor((now - createdMs) / DAY_MS);
  const established =
    downloads !== undefined &&
    downloads >= ESTABLISHED.downloads &&
    ageDays !== undefined &&
    ageDays >= ESTABLISHED.days;
  const reasons: { severity: Severity; text: string }[] = [];
  if (ageDays !== undefined && ageDays < NEW_DAYS) {
    reasons.push({ severity: 'medium', text: `created ${ageDays} days ago` });
  }
  if (packument.installScripts) {
    reasons.push({
      severity: 'medium',
      text: `its latest version (${packument.latest}) runs an install script`,
    });
  }
  if (near !== undefined && !established) {
    reasons.push({ severity: 'medium', text: `did you mean ${near}?` });
  }
  if (pattern !== undefined && !established) reasons.push({ severity: 'medium', text: pattern });
  if (downloads !== undefined && downloads < FEW_DOWNLOADS) {
    reasons.push({ severity: 'low', text: `only ${downloads} downloads last week` });
  }
  if (packument.repository === undefined) {
    reasons.push({ severity: 'low', text: 'no repository link' });
  }
  if (reasons.length === 0) return undefined;
  const severity = reasons.reduce<Severity>(
    (worst, reason) => (RANK[reason.severity] > RANK[worst] ? reason.severity : worst),
    'low',
  );
  return {
    severity,
    message: `"${name}": ${reasons.map((reason) => reason.text).join('; ')}`,
    proof: {
      package: name,
      exists: true,
      created: packument.created,
      latest: packument.latest,
      installScripts: packument.installScripts,
      ...(downloads === undefined ? {} : { weeklyDownloads: downloads }),
      ...(packument.repository === undefined ? {} : { repository: packument.repository }),
      ...(near === undefined ? {} : { didYouMean: near }),
    },
  };
}

/** Registry dependencies of package.json files, with the line of each entry. */
async function manifestPackages(manifests: readonly string[], root: string): Promise<PackageUse[]> {
  const uses: PackageUse[] = [];
  for (const given of [...manifests].sort()) {
    const absolute = isAbsolute(given) ? given : join(root, given);
    const file = projectPath(absolute, root) ?? toPosix(given);
    const text = await readFile(absolute, 'utf8');
    const lines = text.split(/\r?\n/);
    const manifest = JSON.parse(text) as Record<string, unknown>;
    for (const section of DEPENDENCY_SECTIONS) {
      const deps = manifest[section];
      if (typeof deps !== 'object' || deps === null) continue;
      for (const [key, spec] of Object.entries(deps as Record<string, unknown>)) {
        const name = registryName(key, spec);
        if (name === undefined) continue;
        const keyText = `${JSON.stringify(key)}:`;
        const at = lines.findIndex((line) => line.replace(/\s+/g, '').includes(keyText));
        uses.push({ name, file, line: at === -1 ? 1 : at + 1 });
      }
    }
  }
  return uses;
}

/** The registry package a dependency entry installs (`npm:` aliases resolved), if any. */
function registryName(key: string, spec: unknown): string | undefined {
  if (typeof spec !== 'string' || LOCAL_SPEC.test(spec)) return undefined;
  // Version ranges and tags never contain a slash; "user/repo" is a GitHub shorthand.
  if (spec.includes('/') && !spec.startsWith('npm:')) return undefined;
  if (spec.startsWith('npm:')) {
    const target = spec.slice('npm:'.length);
    const versionAt = target.lastIndexOf('@');
    return packageName(versionAt > 0 ? target.slice(0, versionAt) : target);
  }
  return packageName(key);
}

function compare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
