import { describe, expect, it } from 'vitest';
import {
  inAppFrames,
  makeSignature,
  normalizeMessage,
  projectPath,
  sameFailure,
} from '../src/index';

const POSIX_ROOT = '/home/dev/pinpoint';
const WIN_ROOT = 'C:\\dev\\pinpoint';
const posixStack = [
  'TypeError: Reduce of empty array with no initial value',
  '    at Array.reduce (<anonymous>)',
  '    at checkout (/home/dev/pinpoint/demo/shopzero/src/checkout.ts:21:31)',
  '    at /home/dev/pinpoint/demo/shopzero/src/app.ts:52:20',
  '    at Layer.handle (/home/dev/pinpoint/node_modules/router/lib/layer.js:152:17)',
  '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
].join('\n');
const winStack = [
  'TypeError: Reduce of empty array with no initial value',
  '    at Array.reduce (<anonymous>)',
  '    at checkout (C:\\dev\\pinpoint\\demo\\shopzero\\src\\checkout.ts:21:31)',
  '    at C:\\dev\\pinpoint\\demo\\shopzero\\src\\app.ts:52:20',
  '    at Layer.handle (C:\\dev\\pinpoint\\node_modules\\router\\lib\\layer.js:152:17)',
].join('\r\n');

describe('signature', () => {
  it('normalises numbers, uuids and line endings', () => {
    expect(normalizeMessage('Order 1234 failed for 3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90\r\n')).toBe(
      'Order <n> failed for <uuid>',
    );
  });
  it('keeps only in-app frames as file:function', () => {
    expect(inAppFrames(posixStack, POSIX_ROOT)).toEqual([
      'demo/shopzero/src/checkout.ts:checkout',
      'demo/shopzero/src/app.ts:<anonymous>',
    ]);
  });
  it('reads file:// frames', () => {
    const stack =
      'Error: x\n    at checkout (file:///home/dev/pinpoint/demo/shopzero/src/checkout.ts:21:31)';
    expect(inAppFrames(stack, POSIX_ROOT)).toEqual(['demo/shopzero/src/checkout.ts:checkout']);
  });
  it('reads windows file:// frames, encoded spaces included', () => {
    const stack = 'Error: x\n    at checkout (file:///c:/dev/my%20app/src/checkout.ts:21:31)';
    expect(inAppFrames(stack, 'C:\\dev\\my app')).toEqual(['src/checkout.ts:checkout']);
  });
  it('projectPath: windows and posix urls give the same key', () => {
    expect(
      projectPath('file:///C:/dev/pinpoint/demo/shopzero/src/checkout.ts', 'c:/dev/pinpoint'),
    ).toBe('demo/shopzero/src/checkout.ts');
    expect(
      projectPath('/home/dev/pinpoint/demo/shopzero/src/checkout.ts', '/home/dev/pinpoint/'),
    ).toBe('demo/shopzero/src/checkout.ts');
    expect(projectPath('C:\\dev\\pinpoint\\src\\a.ts', 'C:\\dev\\pinpoint')).toBe('src/a.ts');
    expect(projectPath('/home/dev/other/x.ts', '/home/dev/pinpoint')).toBeUndefined();
    expect(projectPath('/home/dev/pinpoint', '/home/dev/pinpoint')).toBeUndefined();
    expect(projectPath('/home/dev/pinpoint/packages/', '/home/dev/pinpoint')).toBe('packages');
  });
  it('windows and posix stacks give the same frames and hash', () => {
    const base = {
      kind: 'exception' as const,
      type: 'TypeError',
      route: 'POST /api/checkout',
      status: 500,
    };
    const a = makeSignature(
      { ...base, message: 'Reduce of empty array with no initial value', stack: posixStack },
      POSIX_ROOT,
    );
    const b = makeSignature(
      { ...base, message: 'Reduce of empty array with no initial value\r\n', stack: winStack },
      WIN_ROOT,
    );
    expect(b.frames).toEqual(a.frames);
    expect(b.hash).toBe(a.hash);
    expect(a.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(sameFailure(a, b)).toBe(true);
  });
  it('different messages give different hashes', () => {
    const a = makeSignature(
      { kind: 'exception', type: 'TypeError', message: 'a is undefined', stack: posixStack },
      POSIX_ROOT,
    );
    const b = makeSignature(
      { kind: 'exception', type: 'TypeError', message: 'b is undefined', stack: posixStack },
      POSIX_ROOT,
    );
    expect(sameFailure(a, b)).toBe(false);
  });
});
