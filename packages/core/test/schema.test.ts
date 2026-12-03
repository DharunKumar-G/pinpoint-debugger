import { describe, expect, it } from 'vitest';
import {
  GateReportSchema,
  PatchSchema,
  ProjectConfigSchema,
  parseTrace,
  SCHEMA_VERSION,
} from '../src/index';
import valid from './fixtures/trace.valid.json';

describe('schema', () => {
  it('parses a valid trace', () => {
    const trace = parseTrace(valid);
    expect(trace.schemaVersion).toBe(1);
    expect(trace.steps.map((s) => s.id)).toEqual(['s0001', 's0002', 's0003', 's0004']);
    expect(trace.deps).toEqual({ s0002: ['s0001'], s0003: ['s0001'], s0004: ['s0001'] });
  });
  it('rejects an unknown step kind', () => {
    expect(() =>
      parseTrace({ ...valid, steps: [{ id: 's0001', kind: 'telepathy', t: 0 }] }),
    ).toThrow();
  });
  it('rejects another schema version', () => {
    expect(() => parseTrace({ ...valid, schemaVersion: 2 })).toThrow();
  });
  it('pins the schema version', () => {
    expect(SCHEMA_VERSION).toBe(1);
  });
});

describe('phase 3 shapes', () => {
  it('a gate report takes gates 1 to 8 only', () => {
    const report = {
      patchId: 'p0123abcd',
      allGreen: false,
      results: [
        { gate: 1, name: 'applies and type-checks', pass: false, detail: 'x.ts:3: TS2304' },
      ],
    };
    expect(GateReportSchema.parse(report)).toEqual(report);
    expect(() =>
      GateReportSchema.parse({ ...report, results: [{ gate: 9, name: 'n', pass: true }] }),
    ).toThrow();
  });

  it('a patch records where it came from; a project config needs an app command', () => {
    expect(
      PatchSchema.parse({ id: 'p1', diff: '', origin: 'rsa', round: 2, parents: ['p0'] }).round,
    ).toBe(2);
    expect(() => PatchSchema.parse({ id: 'p1', diff: '', origin: 'magic' })).toThrow();
    expect(() => ProjectConfigSchema.parse({ app: { command: [], ready: 'x' } })).toThrow();
  });
});
