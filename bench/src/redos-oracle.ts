// Checks the ReDoS corpus labels without the guard: each expression is timed on its own attack
// string (prefix + pump * n + suffix) in a worker, at growing n. Vulnerable when a size times out
// or quadrupling n multiplies the time by more than 8 (linear gives about 4); safe otherwise.
// Prints disagreements with the labels and writes bench/data/redos.json.
// Usage: node --import tsx bench/src/redos-oracle.ts
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { writeJson } from '@pinpoint/core';
import { REPO_ROOT } from './apps';
import { REDOS_CORPUS, type RedosEntry } from './redos-corpus';

const WORKER = `
const { parentPort, workerData: w } = require('node:worker_threads');
const s = w.prefix + w.pump.repeat(w.n) + w.suffix;
const re = new RegExp(w.pattern, w.flags);
const t = process.hrtime.bigint();
s.replace(re, '');
parentPort.postMessage(Number(process.hrtime.bigint() - t) / 1e6);
`;

function timeOnce(e: RedosEntry, n: number, timeoutMs: number): Promise<number | 'timeout'> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER, {
      eval: true,
      workerData: { ...e.attack, pattern: e.pattern, flags: e.flags, n },
    });
    const timer = setTimeout(() => {
      void worker.terminate();
      resolve('timeout');
    }, timeoutMs);
    worker.once('message', (ms: number) => {
      clearTimeout(timer);
      void worker.terminate();
      resolve(ms);
    });
    worker.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** The median of three runs, or 'timeout'. */
async function timeAt(e: RedosEntry, n: number): Promise<number | 'timeout'> {
  const runs: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const ms = await timeOnce(e, n, 3000);
    if (ms === 'timeout') return 'timeout';
    runs.push(ms);
  }
  return runs.sort((x, y) => x - y)[1] as number;
}

export async function oracle(
  e: RedosEntry,
): Promise<{ verdict: RedosEntry['label']; why: string }> {
  for (const n of [20, 28, 36]) {
    if ((await timeAt(e, n)) === 'timeout')
      return { verdict: 'vulnerable', why: `timeout at n=${n}` };
  }
  const small = await timeAt(e, 5000);
  const big = await timeAt(e, 20000);
  if (small === 'timeout' || big === 'timeout')
    return { verdict: 'vulnerable', why: 'timeout at n=5000/20000' };
  const ratio = big / Math.max(small, 0.05);
  const why = `${small.toFixed(2)} ms -> ${big.toFixed(2)} ms (x${ratio.toFixed(1)})`;
  return { verdict: big > 20 && ratio > 8 ? 'vulnerable' : 'safe', why };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let wrong = 0;
  for (const e of REDOS_CORPUS) {
    const { verdict, why } = await oracle(e);
    const ok = verdict === e.label;
    if (!ok) wrong += 1;
    console.log(`${ok ? 'ok   ' : 'WRONG'} ${e.label.padEnd(10)} ${e.id}: ${why}`);
  }
  const counts = { vulnerable: 0, safe: 0 };
  for (const e of REDOS_CORPUS) counts[e.label] += 1;
  console.log(`${wrong} disagreement(s); ${counts.vulnerable} vulnerable, ${counts.safe} safe`);
  if (wrong === 0) {
    await writeJson(
      join(REPO_ROOT, 'bench', 'data', 'redos.json'),
      REDOS_CORPUS.map(({ id, pattern, flags, label, source }) => ({
        id,
        pattern,
        flags,
        label,
        source,
      })),
    );
  } else process.exitCode = 1;
}
