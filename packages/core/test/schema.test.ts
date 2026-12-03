import { describe, expect, it } from 'vitest';
import { parseTrace, SCHEMA_VERSION } from '../src/index';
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
