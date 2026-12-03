import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CaseFileSchema,
  fixedClock,
  openCaseStore,
  parseTrace,
  readJson,
  seededRng,
  stableStringify,
} from '../src/index';
import valid from './fixtures/trace.valid.json';

const AT = Date.UTC(2026, 11, 3, 15, 30, 12);
const trace = parseTrace(valid);
const isFile = async (file: string) => (await stat(file)).isFile();

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pinpoint-core-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

describe('case store', () => {
  it('stableStringify sorts keys and ends with a newline', () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe(
      '{\n  "a": {\n    "c": 3,\n    "d": 2\n  },\n  "b": 1\n}\n',
    );
  });

  it('create writes case.json and trace.json', async () => {
    const store = openCaseStore(dir, { clock: fixedClock(AT), rng: seededRng(42) });
    const handle = await store.create(trace);
    expect(handle.id).toMatch(/^c-20261203-153012-[0-9a-f]{6}$/);
    expect(await isFile(join(handle.dir, 'case.json'))).toBe(true);
    expect(await isFile(join(handle.dir, 'trace.json'))).toBe(true);
    expect((await handle.meta()).status).toBe('recorded');
    expect(await store.list()).toHaveLength(1);
  });

  it('case creation is deterministic', async () => {
    const create = (root: string) =>
      openCaseStore(root, { clock: fixedClock(AT), rng: seededRng(42) }).create(trace);
    const a = await create(join(dir, 'a'));
    const b = await create(join(dir, 'b'));
    expect(a.id).toBe(b.id);
    expect(await readFile(join(a.dir, 'case.json'))).toEqual(
      await readFile(join(b.dir, 'case.json')),
    );
    expect(await readFile(join(a.dir, 'trace.json'))).toEqual(
      await readFile(join(b.dir, 'trace.json')),
    );
  });

  it('get rejects unknown ids', async () => {
    const store = openCaseStore(dir);
    await expect(store.get('nope')).rejects.toMatchObject({ code: 'E_CASE_NOT_FOUND' });
  });

  it('get refuses ids that leave the cases folder', async () => {
    // <dir>/case.json exists, and '../..' from <dir>/store/cases points right at it.
    await writeFile(join(dir, 'case.json'), '{}');
    const store = openCaseStore(join(dir, 'store'));
    await expect(store.get('../..')).rejects.toMatchObject({ code: 'E_CASE_NOT_FOUND' });
  });

  it('readJson validates', async () => {
    const file = join(dir, 'case.json');
    await writeFile(file, '{"schemaVersion":2}');
    await expect(readJson(file, CaseFileSchema)).rejects.toMatchObject({ code: 'E_SCHEMA' });
  });
});
