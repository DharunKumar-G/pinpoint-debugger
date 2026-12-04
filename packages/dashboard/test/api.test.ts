import { cp, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CaseHandle } from '@pinpoint/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Dashboard, startDashboard } from '../src/index';
import { CHECKOUT_LINE_17, DIFF, fixtureRoot, RRWEB_EVENTS, RUNS, SIGNATURE } from './fixture';

let root: string;
let dir: string;
let full: CaseHandle;
let bare: CaseHandle;
let dash: Dashboard;

beforeAll(async () => {
  ({ root, dir, full, bare } = await fixtureRoot());
  dash = await startDashboard({ root, port: 0 });
});
afterAll(async () => {
  await dash?.close();
  await rm(dir, { recursive: true, force: true });
});

const get = async (path: string) => {
  const res = await fetch(`${dash.url}${path}`);
  return {
    status: res.status,
    type: res.headers.get('content-type') ?? '',
    body: await res.text(),
  };
};

describe('dashboard API', () => {
  it('binds 127.0.0.1 only', () => {
    expect(new URL(dash.url).hostname).toBe('127.0.0.1');
    expect(dash.address).toBe('127.0.0.1');
  });

  it('GET /api/cases lists both cases, newest first', async () => {
    const res = await get('/api/cases');
    expect(res.status).toBe(200);
    const cases = JSON.parse(res.body) as { id: string; status: string; signature: unknown }[];
    expect(cases.map((c) => c.id)).toEqual([bare.id, full.id]);
    expect(cases[1]).toMatchObject({ status: 'localized', signature: SIGNATURE });
  });

  it('GET /api/cases/:id returns every evidence file of the case', async () => {
    const detail = JSON.parse((await get(`/api/cases/${full.id}`)).body);
    expect(detail.case.id).toBe(full.id);
    expect(detail.trace.steps).toHaveLength(4);
    expect(detail.minimal.stepIds).toEqual(['s0001', 's0003', 's0004']);
    expect(detail.runs).toEqual(RUNS);
    expect(detail.ranked[0]).toMatchObject({ line: 17, fn: 'checkout' });
    expect(detail.predicates[0]).toMatchObject({ pointer: '/qty', op: '==0' });
    expect(detail.findings).toEqual([]);
    expect(detail.patches).toEqual([
      expect.objectContaining({
        patch: expect.objectContaining({ id: 'pabc12345' }),
        report: expect.objectContaining({ allGreen: false }),
      }),
    ]);
    expect(detail.rrweb).toBe(true);
  });

  it('a case with only its trace has empty evidence and no rrweb', async () => {
    const detail = JSON.parse((await get(`/api/cases/${bare.id}`)).body);
    expect(detail).toMatchObject({ runs: [], patches: [], rrweb: false });
    expect(detail.minimal).toBeUndefined();
  });

  it('GET /api/cases/:id/rrweb serves the events; 404 without a recording', async () => {
    expect(JSON.parse((await get(`/api/cases/${full.id}/rrweb`)).body).events).toEqual(
      RRWEB_EVENTS,
    );
    expect((await get(`/api/cases/${bare.id}/rrweb`)).status).toBe(404);
  });

  it('unknown id 404', async () => {
    expect((await get('/api/cases/c-nope')).status).toBe(404);
  });

  it('GET /api/cases/..%2F..%2Fpackage.json -> 404', async () => {
    expect((await get('/api/cases/..%2F..%2Fpackage.json')).status).toBe(404);
    expect((await get('/api/cases/..%2Fcases')).status).toBe(404);
    expect((await get('/..%2F..%2Fpackage.json')).status).toBe(404);
    expect((await get('/%2E%2E/%2E%2E/package.json')).status).toBe(404);
  });

  it('serves the page, its scripts and the rrweb player assets', async () => {
    const page = await get('/');
    expect(page.status).toBe(200);
    expect(page.type).toContain('text/html');
    expect((await get('/app.js')).type).toContain('javascript');
    expect((await get('/style.css')).type).toContain('text/css');
    expect((await get('/vendor/rrweb.js')).body).toContain('Replayer');
    expect((await get('/vendor/rrweb.css')).type).toContain('text/css');
  });

  it('a case folder that links outside cases/ is 404', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'pinpoint-outside-'));
    await cp(full.dir, join(outside, 'c-linked'), { recursive: true });
    await symlink(join(outside, 'c-linked'), join(root, 'cases', 'c-linked'), 'junction');
    expect((await get('/api/cases/c-linked')).status).toBe(404);
    expect((await get('/api/cases/c-linked/rrweb')).status).toBe(404);
    await rm(join(root, 'cases', 'c-linked'), { force: true });
    await rm(outside, { recursive: true, force: true });
  });

  it('gives the source text of ranked lines, and never of a file outside the project', async () => {
    const detail = JSON.parse((await get(`/api/cases/${full.id}`)).body);
    expect(detail.code).toEqual({ 'demo/shopzero/src/checkout.ts:17': CHECKOUT_LINE_17 });
    expect(JSON.stringify(detail)).not.toContain('secret outside the project');
    expect(detail.patches[0].patch.diff).toBe(DIFF);
  });

  it('GET /api/checks serves the saved guard report; 404 without one', async () => {
    const res = await get('/api/checks');
    expect(res.status).toBe(200);
    const report = JSON.parse(res.body);
    expect(report.findings.map((f: { id: string }) => f.id)).toEqual([
      'crypto:math-random-token:src/gen.ts:4',
      'secret:src/config.ts:2',
    ]);
    const empty = await mkdtemp(join(tmpdir(), 'pinpoint-empty-'));
    const other = await startDashboard({ root: join(empty, '.pinpoint'), port: 0 });
    expect((await fetch(`${other.url}/api/checks`)).status).toBe(404);
    await other.close();
    await rm(empty, { recursive: true, force: true });
  });

  it('is read-only: other methods get 405', async () => {
    const res = await fetch(`${dash.url}/api/cases`, { method: 'POST' });
    expect(res.status).toBe(405);
  });
});
