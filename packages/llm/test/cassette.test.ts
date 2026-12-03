import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cassetteKey, type ModelProvider, type ModelRequest, withCassette } from '../src/index';

const REQ: ModelRequest = { system: 's', messages: [{ role: 'user', content: 'q' }] };

function fakeProvider(answer = 'a'): ModelProvider & { calls: number } {
  const provider = {
    id: 'fake',
    model: 'm',
    calls: 0,
    complete: vi.fn(async () => {
      provider.calls += 1;
      return `${answer}${provider.calls}`;
    }),
  };
  return provider;
}

describe('cassettes', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cassette-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('cassette key is stable for equal requests and independent of key order', () => {
    const a = cassetteKey('p', 'm', { system: 's', messages: [{ role: 'user', content: 'x' }] });
    const b = cassetteKey('p', 'm', {
      messages: [{ content: 'x', role: 'user' }],
      system: 's',
    } as ModelRequest);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(cassetteKey('p', 'm', { messages: [{ role: 'user', content: 'x\r\ny' }] })).toBe(
      cassetteKey('p', 'm', { messages: [{ role: 'user', content: 'x\ny' }] }),
    );
    expect(cassetteKey('p', 'other', REQ)).not.toBe(cassetteKey('p', 'm', REQ));
  });

  it('records once, then replays without calling the model', async () => {
    const file = join(dir, 'c.json');
    const live = fakeProvider();
    expect(await withCassette(live, file, 'record').complete(REQ)).toBe('a1');
    const offline = fakeProvider('never');
    expect(await withCassette(offline, file, 'replay').complete(REQ)).toBe('a1');
    expect(offline.calls).toBe(0);
  });

  it('a miss in replay mode throws E_CASSETTE_MISS naming the file', async () => {
    const file = join(dir, 'empty.json');
    await expect(withCassette(fakeProvider(), file, 'replay').complete(REQ)).rejects.toMatchObject({
      code: 'E_CASSETTE_MISS',
      message: expect.stringContaining(file),
    });
  });

  it('auto replays hits and records misses; writes are sorted and byte-stable', async () => {
    const file = join(dir, 'auto.json');
    const live = fakeProvider();
    const auto = withCassette(live, file, 'auto');
    await Promise.all([
      auto.complete(REQ),
      auto.complete({ messages: [{ role: 'user', content: 'other' }] }),
    ]);
    expect(await auto.complete(REQ)).toBe('a1');
    expect(live.calls).toBe(2);
    const first = await readFile(file, 'utf8');
    const keys = Object.keys(JSON.parse(first).entries);
    expect(keys).toEqual([...keys].sort());
    // The same answers recorded one after the other give the same bytes.
    const again = withCassette(fakeProvider('a'), join(dir, 'copy.json'), 'record');
    await again.complete(REQ);
    await again.complete({ messages: [{ role: 'user', content: 'other' }] });
    expect(await readFile(join(dir, 'copy.json'), 'utf8')).toBe(first);
  });
});
