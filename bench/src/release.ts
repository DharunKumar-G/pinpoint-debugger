// Release copies of the zoo apps for E3: each app's code as it runs without --fixed
// (`compactView`), so a model repairing it cannot read the fix off a fixed-mode branch. The copies
// live in bench/zoo-release/<name>/src with the same layout as the originals (so `../../kit/src`
// imports still resolve) and are committed; `zoo.test.ts` checks they are up to date.
// Usage: node --import tsx bench/src/release.ts
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from './apps';
import { compactView } from './model-view';

/** Release folder name -> the source folder it is made from (repo-relative). */
export const RELEASES: Readonly<Record<string, string>> = {
  booking: 'bench/zoo/booking/src',
  kit: 'bench/zoo/kit/src',
  notes: 'bench/zoo/notes/src',
  polls: 'bench/zoo/polls/src',
  shopzero: 'demo/shopzero/src',
  tasks: 'bench/zoo/tasks/src',
};

export const releaseDir = (name: string): string => `bench/zoo-release/${name}/src`;

/** Every release file as it should be: repo-relative path -> text. */
export async function releaseFiles(): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const [name, from] of Object.entries(RELEASES)) {
    for (const file of (await readdir(join(REPO_ROOT, from))).sort()) {
      if (!file.endsWith('.ts')) continue;
      const source = await readFile(join(REPO_ROOT, from, file), 'utf8');
      const { lines } = compactView(source, `${from}/${file}`);
      files.set(`${releaseDir(name)}/${file}`, `${lines.join('\n')}\n`);
    }
  }
  return files;
}

export async function writeReleases(): Promise<number> {
  const files = await releaseFiles();
  for (const name of Object.keys(RELEASES)) {
    await rm(join(REPO_ROOT, releaseDir(name)), { recursive: true, force: true });
    await mkdir(join(REPO_ROOT, releaseDir(name)), { recursive: true });
  }
  for (const [path, text] of files) await writeFile(join(REPO_ROOT, path), text, 'utf8');
  return files.size;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  console.log(`${await writeReleases()} release files written`);
}
