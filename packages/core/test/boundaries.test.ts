import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const WORKSPACE_GROUPS = ['packages', 'demo'];
const ALLOWED = new Set(['@pinpoint/repair', '@pinpoint/report', '@pinpoint/llm']);
const MODEL_DEPS = ['@pinpoint/llm', 'openai', '@anthropic-ai/sdk', '@azure/openai', 'ollama'];

type Manifest = {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

function readManifests(): { file: string; manifest: Manifest }[] {
  const found: { file: string; manifest: Manifest }[] = [];
  for (const group of WORKSPACE_GROUPS) {
    const dir = join(ROOT, group);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name, 'package.json');
      if (!entry.isDirectory() || !existsSync(file)) continue;
      found.push({ file, manifest: JSON.parse(readFileSync(file, 'utf8')) as Manifest });
    }
  }
  return found;
}

function dependsOnModelCode(manifest: Manifest): boolean {
  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  return MODEL_DEPS.some((name) => Object.hasOwn(deps, name));
}

describe('boundaries', () => {
  it('only repair, report and llm may depend on model code', () => {
    const manifests = readManifests();
    // Guard against a wrong root: an empty list would make the check pass vacuously.
    expect(manifests.map((m) => m.manifest.name)).toContain('@pinpoint/core');

    const offenders = manifests
      .filter(({ manifest }) => !ALLOWED.has(manifest.name ?? ''))
      .filter(({ manifest }) => dependsOnModelCode(manifest))
      .map(({ file, manifest }) => manifest.name ?? file)
      .sort();
    expect(offenders).toEqual([]);
  });

  it('the dashboard is model-free', () => {
    const dashboard = readManifests().find(
      ({ manifest }) => manifest.name === '@pinpoint/dashboard',
    );
    expect(dashboard).toBeDefined();
    expect(dependsOnModelCode(dashboard?.manifest ?? {})).toBe(false);
    expect(Object.keys(dashboard?.manifest.dependencies ?? {})).not.toContain('@pinpoint/repair');
  });
});
