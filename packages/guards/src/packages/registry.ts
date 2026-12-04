import { join } from 'node:path';
import { type Clock, readJson, writeJson } from '@pinpoint/core';
import { z } from 'zod';

/** What the package guard needs from a registry entry. */
export type Packument = {
  name: string;
  /** ISO 8601 creation time of the package. */
  created: string;
  /** The `latest` dist-tag. */
  latest: string;
  repository?: string;
  /** The latest version runs preinstall, install or postinstall scripts. */
  installScripts: boolean;
};

export type RegistryClient = {
  /** The package's registry entry, or undefined when the registry has no such package. */
  packument(name: string): Promise<Packument | undefined>;
  /** Downloads in the last week, or undefined when unknown. */
  weeklyDownloads(name: string): Promise<number | undefined>;
};

const REGISTRY = 'https://registry.npmjs.org/';
const DOWNLOADS = 'https://api.npmjs.org/downloads/point/last-week/';
const CACHE_MS = 24 * 60 * 60 * 1000;
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'];

const PackumentSchema = z.object({
  name: z.string(),
  created: z.string(),
  latest: z.string(),
  repository: z.string().optional(),
  installScripts: z.boolean(),
});
const CachedSchema = z.object({ fetchedAt: z.number(), value: z.unknown() });

/** The npm wire format, as far as the guard reads it. */
const NpmPackumentSchema = z.object({
  name: z.string(),
  // Version times are strings; an unpublished package has `unpublished: { time, versions }`.
  time: z.record(z.string(), z.unknown()).optional(),
  'dist-tags': z.record(z.string(), z.string()).optional(),
  repository: z.union([z.string(), z.object({ url: z.string().optional() })]).optional(),
  versions: z
    .record(
      z.string(),
      z.object({
        scripts: z.record(z.string(), z.string()).optional(),
        hasInstallScript: z.boolean().optional(),
      }),
    )
    .optional(),
});

/**
 * The npm registry, read-only: the only guard code that touches the network. Packages are never
 * installed. Answers, including "not found", are cached in `cacheDir` for 24 hours by `clock`.
 */
export function npmRegistryClient(opts: {
  cacheDir: string;
  clock: Clock;
  fetch?: typeof fetch;
}): RegistryClient {
  const get = opts.fetch ?? fetch;

  async function cached<T>(kind: string, name: string, load: () => Promise<T | undefined>) {
    const file = join(opts.cacheDir, `${encodeURIComponent(name)}.${kind}.json`);
    const now = opts.clock.now();
    const hit = await readJson(file, CachedSchema).catch(() => undefined);
    if (hit !== undefined && now - hit.fetchedAt < CACHE_MS && now >= hit.fetchedAt) {
      return (hit.value ?? undefined) as T | undefined;
    }
    const value = await load();
    await writeJson(file, { fetchedAt: now, value: value ?? null });
    return value;
  }

  return {
    packument: (name) =>
      cached('packument', name, async () => {
        const res = await get(`${REGISTRY}${name.replace('/', '%2F')}`, {
          headers: { accept: 'application/json' },
        });
        if (res.status === 404) {
          await res.body?.cancel();
          return undefined;
        }
        if (!res.ok) throw new Error(`npm registry answered ${res.status} for ${name}`);
        const data = NpmPackumentSchema.parse(await res.json());
        // Unpublished: nothing can be installed, and the name is free to take again.
        if (data.time?.unpublished !== undefined) return undefined;
        return PackumentSchema.parse(toPackument(data));
      }),
    weeklyDownloads: (name) =>
      cached('downloads', name, async () => {
        const res = await get(`${DOWNLOADS}${name}`);
        if (!res.ok) {
          await res.body?.cancel();
          return undefined;
        }
        const body = (await res.json()) as { downloads?: unknown };
        return typeof body.downloads === 'number' ? body.downloads : undefined;
      }),
  };
}

function toPackument(data: z.infer<typeof NpmPackumentSchema>): Packument {
  const latest = data['dist-tags']?.latest ?? '';
  const version = data.versions?.[latest];
  const repository = typeof data.repository === 'string' ? data.repository : data.repository?.url;
  return {
    name: data.name,
    created: typeof data.time?.created === 'string' ? data.time.created : '',
    latest,
    ...(repository ? { repository } : {}),
    installScripts:
      version?.hasInstallScript === true ||
      INSTALL_SCRIPTS.some((script) => version?.scripts?.[script] !== undefined),
  };
}
