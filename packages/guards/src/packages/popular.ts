import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const POPULAR_FILE = fileURLToPath(new URL('../../data/popular-npm.json', import.meta.url));

/** The most-downloaded npm package names (data/popular-npm.json), most popular first. */
export async function loadPopularNpm(): Promise<string[]> {
  const data = JSON.parse(await readFile(POPULAR_FILE, 'utf8')) as { names: string[] };
  return data.names;
}
