import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CaseHandle,
  type FailureSignature,
  fixedClock,
  openCaseStore,
  type RunRecord,
  seededRng,
  type Trace,
} from '@pinpoint/core';

export const SIGNATURE: FailureSignature = {
  kind: 'exception',
  type: 'TypeError',
  message: 'Reduce of empty array with no initial value',
  frames: ['demo/shopzero/src/checkout.ts:checkout'],
  route: 'POST /api/checkout',
  status: 500,
  hash: '0123456789abcdef',
};

const TRACE: Trace = {
  schemaVersion: 1,
  sessionId: 'fixture',
  app: { name: 'shopzero', baseUrl: 'http://127.0.0.1:1' },
  steps: [
    { id: 's0001', kind: 'http', t: 0, method: 'POST', path: '/api/cart' },
    { id: 's0002', kind: 'http', t: 5, method: 'GET', path: '/api/products' },
    {
      id: 's0003',
      kind: 'http',
      t: 9,
      method: 'PATCH',
      path: '/api/cart/c1/items/p1',
      body: { qty: 0 },
    },
    { id: 's0004', kind: 'http', t: 12, method: 'POST', path: '/api/checkout' },
  ],
  deps: {},
  failure: SIGNATURE,
};

const run = (id: string, stepIds: string[], verdict: RunRecord['verdict']): RunRecord => ({
  id,
  stepIds,
  verdict,
  durationMs: 3,
});
export const RUNS: RunRecord[] = [
  run('r0001', ['s0001', 's0002', 's0003', 's0004'], 'FAIL'),
  run('r0002', ['s0003', 's0004'], 'UNRESOLVED'),
  run('r0003', ['s0001', 's0003', 's0004'], 'FAIL'),
  run('r0004', ['s0001', 's0004'], 'PASS'),
];

/** A minimal rrweb recording the Replayer can mount: meta, then a full snapshot. */
export const RRWEB_EVENTS = [
  { type: 4, timestamp: 1_000, data: { href: 'http://127.0.0.1/', width: 800, height: 600 } },
  {
    type: 2,
    timestamp: 1_001,
    data: {
      initialOffset: { left: 0, top: 0 },
      node: {
        type: 0,
        id: 1,
        childNodes: [
          { type: 1, id: 2, name: 'html', publicId: '', systemId: '' },
          {
            type: 2,
            id: 3,
            tagName: 'html',
            attributes: {},
            childNodes: [
              { type: 2, id: 4, tagName: 'head', attributes: {}, childNodes: [] },
              {
                type: 2,
                id: 5,
                tagName: 'body',
                attributes: {},
                childNodes: [{ type: 3, id: 6, textContent: 'ShopZero' }],
              },
            ],
          },
        ],
      },
    },
  },
  { type: 3, timestamp: 2_000, data: { source: 1, positions: [] } },
];

/**
 * A `.pinpoint/` folder with two cases: `full` has every evidence file and an rrweb recording,
 * `bare` has only its trace.
 */
export async function fixtureRoot(): Promise<{
  root: string;
  full: CaseHandle;
  bare: CaseHandle;
}> {
  const root = await mkdtemp(join(tmpdir(), 'pinpoint-dashboard-'));
  const store = openCaseStore(root, {
    clock: fixedClock(Date.parse('2026-12-04T10:00:00Z'), 60_000),
    rng: seededRng(3),
  });
  const full = await store.create(TRACE, SIGNATURE);
  const bare = await store.create({ ...TRACE, sessionId: 'bare' }, SIGNATURE);
  for (const r of RUNS) await full.write(`runs/${r.id}.json`, r);
  await full.write('minimal.json', {
    stepIds: ['s0001', 's0003', 's0004'],
    steps: TRACE.steps.filter((step) => step.id !== 's0002'),
    from: 4,
  });
  await full.write('ranked.json', [
    {
      file: 'demo/shopzero/src/checkout.ts',
      line: 17,
      fn: 'checkout',
      score: 0.745,
      reasons: ['on the crash stack (frame 1: checkout)', 'crash line (frame 1)'],
    },
  ]);
  await full.write('predicates.json', [
    {
      stepRoute: 'PATCH /api/cart/{id}/items/{id}',
      pointer: '/qty',
      op: '==0',
      failTrue: 2,
      passTrue: 0,
      failObserved: 2,
      passObserved: 1,
      increase: 0.333,
      importance: 0.5,
    },
  ]);
  await full.write('findings.json', []);
  await full.write('patches/pabc12345.json', {
    id: 'pabc12345',
    diff: '--- a/x\n+++ b/x\n',
    origin: 'single',
  });
  await full.write('patches/pabc12345.gates.json', {
    patchId: 'pabc12345',
    allGreen: false,
    results: [
      { gate: 1, name: 'applies and type-checks', pass: true },
      { gate: 2, name: 'the minimal recipe passes', pass: false, detail: 'still 500' },
    ],
  });
  await full.write('rrweb.json', { events: RRWEB_EVENTS });
  await full.setStatus('localized');
  return { root, full, bare };
}
