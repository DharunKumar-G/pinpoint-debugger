import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Finding, GuardReportSchema } from '@pinpoint/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { guardReport } from '../src/commands/guard';
import { type CliIO, main } from '../src/main';

let cwd: string;
let io: CliIO;
beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'pinpoint-guard-report-'));
  io = { cwd, stdout: { write: () => {} }, stderr: { write: () => {} } };
});
afterEach(() => rm(cwd, { recursive: true, force: true }));

const GENERATOR = [
  'export function generatePass(size: number, alphabet: string, setPassword: (p: string) => void) {',
  "  let generated = '';",
  '  for (let i = 0; i < size; i++) {',
  '    const randomIndex = Math.floor(Math.random() * alphabet.length);',
  '    generated += alphabet[randomIndex];',
  '  }',
  '  setPassword(generated);',
  '}',
  '',
].join('\n');

describe('guard report for the dashboard', () => {
  it('pinpoint guard saves .pinpoint/guard-report.json with each finding and its code', async () => {
    await mkdir(join(cwd, 'src'));
    await writeFile(join(cwd, 'src', 'gen.ts'), GENERATOR, 'utf8');
    expect(await main(['guard', 'src', '--only', 'crypto,redos'], io)).toBe(0);
    const report = GuardReportSchema.parse(
      JSON.parse(await readFile(join(cwd, '.pinpoint', 'guard-report.json'), 'utf8')),
    );
    expect(report.paths).toEqual(['src']);
    expect(report.guards).toEqual(['crypto', 'redos']);
    expect(report.findings.map((f) => `${f.guard} ${f.file}:${f.line}`)).toEqual([
      'crypto src/gen.ts:4',
    ]);
    const id = report.findings[0]?.id ?? '';
    expect(report.snippets[id]).toEqual({
      start: 2,
      lines: GENERATOR.split('\n').slice(1, 6),
    });
  }, 60_000);

  it('never copies the code around a secret finding', async () => {
    await writeFile(join(cwd, 'config.ts'), "export const key = 'not-shown';\n", 'utf8');
    const secret: Finding = {
      id: 'secret:config.ts:1',
      guard: 'secret',
      file: 'config.ts',
      line: 1,
      severity: 'high',
      message: 'a secret',
    };
    const report = await guardReport([secret], ['config.ts'], ['secret'], cwd);
    expect(report.snippets).toEqual({});
    expect(JSON.stringify(report)).not.toContain('not-shown');
  });
});
