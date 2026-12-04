import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { crashSites } from '../src/index';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const CHECKOUT = 'demo/shopzero/src/checkout.ts';

// Recorded from ShopZero under tsx on 2026-12-04 (quantity-0 checkout), with the project root
// rewritten to C:\dev\pinpoint and one node: frame added from a later async stack.
const ROOT = 'C:\\dev\\pinpoint';
const STACK = [
  'TypeError: Reduce of empty array with no initial value',
  '    at Array.reduce (<anonymous>)',
  '    at checkout (C:\\dev\\pinpoint\\demo\\shopzero\\src\\checkout.ts:17:29)',
  '    at <anonymous> (C:\\dev\\pinpoint\\demo\\shopzero\\src\\app.ts:91:21)',
  '    at Layer.handleRequest (C:\\dev\\pinpoint\\node_modules\\.pnpm\\router@2.3.0\\node_modules\\router\\lib\\layer.js:169:33)',
  '    at next (C:\\dev\\pinpoint\\node_modules\\.pnpm\\router@2.3.0\\node_modules\\router\\lib\\route.js:163:13)',
  '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
  '    at C:\\dev\\pinpoint\\node_modules\\.pnpm\\router@2.3.0\\node_modules\\router\\index.js:309:15',
].join('\n');

describe('crashSites', () => {
  it('maps a recorded tsx stack to the checkout reduce line, in-app frames only', () => {
    expect(crashSites(STACK, ROOT)).toEqual([
      { file: CHECKOUT, line: 17, fn: 'checkout' },
      { file: 'demo/shopzero/src/app.ts', line: 91 },
    ]);
    // The recording still points at the reduce line of today's checkout.ts.
    const source = readFileSync(join(REPO_ROOT, CHECKOUT), 'utf8').split(/\r?\n/);
    expect(source[16]).toContain('billable.reduce((a, b)');
  });

  it('reads POSIX paths and stops at max', () => {
    const stack = [
      'Error: x',
      '    at inner (/home/dev/app/src/a.ts:3:1)',
      '    at outer (/home/dev/app/src/b.ts:9:2)',
    ].join('\n');
    expect(crashSites(stack, '/home/dev/app', 1)).toEqual([
      { file: 'src/a.ts', line: 3, fn: 'inner' },
    ]);
  });
});
