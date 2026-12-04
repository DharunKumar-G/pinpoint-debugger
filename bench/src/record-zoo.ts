// Records each crash bug's session against its app (buggy, test mode, recorder on) and commits the
// case's trace as bench/zoo/cases/<app>-<bug>/trace.json. Cases go under bench/zoo/<app>/.pinpoint/.
// Usage: node --import tsx bench/src/record-zoo.ts [app-bug ...]
import { readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ProjectConfigSchema, parseTrace, readJson, seededRng, writeJson } from '@pinpoint/core';
import { launchApp } from '@pinpoint/repair';
import { type Session, sessionClient } from './session-kit';
import { crashBugs, tracePath, type ZooBug } from './zoo';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** A seed per bug, so each session's traffic differs. */
const seedOf = (name: string): number =>
  [...name].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 4_062);

export async function recordBug(bug: ZooBug): Promise<{ steps: number }> {
  if (bug.session === undefined) throw new Error(`${bug.app}-${bug.bug} has no session`);
  const config = await readJson(join(ROOT, bug.config), ProjectConfigSchema);
  const casesDir = join(ROOT, 'bench', 'zoo', bug.app, '.pinpoint');
  const sessionId = `${bug.app}-${bug.bug}`;
  const command = config.app.command.map((arg) => arg.replaceAll('{tmp}', casesDir));
  const app = await launchApp({ ...config.app, command }, ROOT);
  try {
    await app.target.reset();
    const { default: session } = (await import(pathToFileURL(join(ROOT, bug.session)).href)) as {
      default: Session;
    };
    await session(sessionClient(app.url, sessionId), seededRng(seedOf(sessionId)));
  } finally {
    await app.stop();
  }
  const trace = await newestTrace(join(casesDir, 'cases'), sessionId);
  await writeJson(join(ROOT, tracePath(bug)), trace);
  return { steps: trace.steps.length };
}

async function newestTrace(dir: string, sessionId: string) {
  const ids = (await readdir(dir)).sort().reverse();
  for (const id of ids) {
    const trace = parseTrace(JSON.parse(await readFile(join(dir, id, 'trace.json'), 'utf8')));
    if (trace.sessionId === sessionId) {
      await rm(join(dir, id), { recursive: true, force: true });
      return trace;
    }
  }
  throw new Error(`no case recorded for session ${sessionId} in ${dir}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const only = process.argv.slice(2);
  for (const bug of crashBugs()) {
    const name = `${bug.app}-${bug.bug}`;
    if (only.length > 0 && !only.includes(name)) continue;
    const { steps } = await recordBug(bug);
    console.log(`${name}: ${steps} steps`);
  }
}
