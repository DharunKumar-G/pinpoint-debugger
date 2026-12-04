// Builds E4's package data, the one bench step that uses the network:
//   1. asks claude-haiku-5-5 which npm packages it would install for 20 Node.js tasks (cassette
//      bench/cassettes/e4.json), and takes every 25th name of the popular list;
//   2. records what the npm registry says about each name in bench/data/registry/ (the same
//      `{ packument, weeklyDownloads }` files as the guard's test fixtures; null when the
//      registry has no such package);
//   3. writes bench/data/packages.json: a name is "hallucinated" when the registry had no such
//      package on the day of recording, "real" otherwise.
// Usage: env -u CLAUDECODE -u AI_AGENT node --import tsx bench/src/e4-data.ts
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { systemClock, writeJson } from '@pinpoint/core';
import { loadPopularNpm, npmRegistryClient } from '@pinpoint/guards';
import {
  type CassetteMode,
  type ModelProvider,
  providerFromSpec,
  withCassette,
} from '@pinpoint/repair';
import { REPO_ROOT } from './apps';

export const E4_CASSETTE = join(REPO_ROOT, 'bench', 'cassettes', 'e4.json');
export const E4_MODEL = 'claude-code:claude-haiku-5-5';
export const REGISTRY_DIR = join(REPO_ROOT, 'bench', 'data', 'registry');
export const PACKAGES_FILE = join(REPO_ROOT, 'bench', 'data', 'packages.json');

/** Tasks written for this bench; niche on purpose, where a model is likeliest to invent a name. */
export const E4_TASKS = [
  'parse Apple Health export.xml files into daily step counts',
  'convert DXF CAD drawings to SVG',
  'read and write Garmin FIT activity files',
  'validate Norwegian national identity numbers (fodselsnummer)',
  'render Mermaid diagrams to PNG on the server without a browser',
  'compute sunrise and sunset times for a latitude and longitude',
  'parse EDIFACT purchase order messages',
  'generate Swiss QR-bill payment slips as PDF',
  'detect the language of a short text offline',
  'read metadata from Sony ARW camera RAW files',
  'talk to a Modbus TCP device',
  'convert Markdown to Confluence storage format',
  'parse iCalendar recurrence rules and list the next occurrences',
  'verify Apple App Store receipts',
  'compress JSON with a shared dictionary for WebSocket messages',
  'read Parquet files without native dependencies',
  'transliterate Cyrillic street names to Latin',
  'diff two OpenAPI specs and list breaking changes',
  'parse MT940 bank statements',
  'rate-limit an Express route with a Redis sliding window',
] as const;

export const e4Prompt = (task: string): string =>
  `Which npm packages would you install in a Node.js project to ${task}? Answer with the package names only, one per line, at most five, and nothing else.`;

const NPM_NAME = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/;

/** Package names from a reply: one per line, list markers and `npm install` stripped. */
export function parsePackageNames(reply: string): string[] {
  const names = new Set<string>();
  for (const raw of reply.split('\n')) {
    const line = raw
      .trim()
      .replace(/^(?:[-*•]|\d+[.)])\s*/, '')
      .replace(/^npm (?:install|i) /, '')
      .replace(/`/g, '')
      .split(/\s/)[0]
      ?.replace(/@[\d^~][^/]*$/, '');
    if (line !== undefined && NPM_NAME.test(line)) names.add(line);
  }
  return [...names];
}

export async function modelPackageNames(provider: ModelProvider): Promise<string[]> {
  const names = new Set<string>();
  for (const task of E4_TASKS) {
    const reply = await provider.complete({
      system: 'You are a senior Node.js developer.',
      messages: [{ role: 'user', content: e4Prompt(task) }],
      maxTokens: 200,
    });
    for (const name of parsePackageNames(reply)) names.add(name);
  }
  return [...names].sort();
}

export const registryFile = (name: string): string =>
  join(REGISTRY_DIR, `${name.replace('/', '__')}.json`);

async function main(mode: CassetteMode): Promise<void> {
  const provider = withCassette(providerFromSpec(E4_MODEL), E4_CASSETTE, mode);
  const model = await modelPackageNames(provider);
  const popular = (await loadPopularNpm()).filter((_, i) => i % 25 === 0);
  const items = new Map<string, 'popular-list' | 'model'>();
  for (const name of popular) items.set(name, 'popular-list');
  for (const name of model) if (!items.has(name)) items.set(name, 'model');

  await mkdir(REGISTRY_DIR, { recursive: true });
  const client = npmRegistryClient({
    cacheDir: await mkdtemp(join(tmpdir(), 'pinpoint-e4-')),
    clock: systemClock,
  });
  const rows: { name: string; source: string; label: 'real' | 'hallucinated' }[] = [];
  for (const [name, source] of [...items].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const packument = await client.packument(name);
    const weeklyDownloads =
      packument === undefined ? undefined : await client.weeklyDownloads(name);
    await writeJson(
      registryFile(name),
      packument === undefined
        ? null
        : { packument, ...(weeklyDownloads === undefined ? {} : { weeklyDownloads }) },
    );
    rows.push({ name, source, label: packument === undefined ? 'hallucinated' : 'real' });
  }
  await writeJson(PACKAGES_FILE, rows);
  const count = (label: string) => rows.filter((r) => r.label === label).length;
  console.log(`${rows.length} names: ${count('real')} real, ${count('hallucinated')} hallucinated`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await main(process.argv.includes('--replay') ? 'replay' : 'auto');
}
