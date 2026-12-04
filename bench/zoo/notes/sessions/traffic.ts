import type { Rng } from '@pinpoint/core';
import { between, pick, type SessionClient } from '../../../src/session-kit';

const TITLES = ['Standup', 'Reading list', 'Garden plan', 'Trip packing', 'Recipe ideas'];
const WORDS = ['tomato', 'basil', 'passport', 'chargers', 'roadmap', 'retro', 'novel', 'soup'];
const TAGS = ['home', 'work', 'travel', 'food'];

/** Writing and finding notes: create, edit, search, export and share. Every note has tags. */
export async function traffic(c: SessionClient, rng: Rng, length: number): Promise<string[]> {
  const ids: string[] = [];
  while (c.requests < length) {
    const roll = rng.next();
    if (ids.length === 0 || roll < 0.25) {
      const note = await c.ok<{ id: string }>('POST', '/api/notes', {
        title: `${pick(rng, TITLES)} ${between(rng, 1, 9)}`,
        body: `${pick(rng, WORDS)} ${pick(rng, WORDS)} ${pick(rng, WORDS)}`,
        tags: rng.next() < 0.8 ? [pick(rng, TAGS)] : [],
      });
      ids.push(note.id);
    } else if (roll < 0.4) {
      await c.ok('GET', '/api/notes');
    } else if (roll < 0.55) {
      await c.ok('GET', `/api/notes/search?q=${pick(rng, WORDS)}`);
    } else if (roll < 0.65) {
      await c.ok('GET', `/api/notes/${pick(rng, ids)}`);
    } else if (roll < 0.8) {
      await c.ok('PATCH', `/api/notes/${pick(rng, ids)}`, {
        body: `${pick(rng, WORDS)} ${pick(rng, WORDS)}`,
      });
    } else if (roll < 0.9) {
      await c.ok('GET', `/api/notes/${pick(rng, ids)}/export`);
    } else {
      await c.ok('POST', `/api/notes/${pick(rng, ids)}/share`);
    }
  }
  return ids;
}
