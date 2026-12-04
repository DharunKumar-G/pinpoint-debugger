import type { Rng } from '@pinpoint/core';
import { between, pick, type SessionClient } from '../../../src/session-kit';

const TITLES = [
  'Write release notes',
  'Fix login flow',
  'Plan sprint',
  'Review budget',
  'Call vendor',
];
const TAGS = ['work', 'home', 'urgent', 'q4-review', 'errands'];

/** A day of ordinary use: add tasks, page through them, tick some off, rename some. */
export async function traffic(c: SessionClient, rng: Rng, length: number): Promise<string[]> {
  const ids: string[] = [];
  while (c.requests < length) {
    const roll = rng.next();
    if (ids.length === 0 || roll < 0.3) {
      const tags = rng.next() < 0.6 ? [pick(rng, TAGS)] : [];
      const due = rng.next() < 0.5 ? { dueDate: `2026-12-${between(rng, 10, 28)}` } : {};
      const task = await c.ok<{ id: string }>('POST', '/api/tasks', {
        title: `${pick(rng, TITLES)} ${between(rng, 1, 99)}`,
        tags,
        ...due,
      });
      ids.push(task.id);
    } else if (roll < 0.5) {
      await c.ok('GET', `/api/tasks?page=1&size=${pick(rng, [5, 10])}`);
    } else if (roll < 0.6) {
      await c.ok('GET', `/api/tasks?tag=${pick(rng, TAGS)}`);
    } else if (roll < 0.7) {
      await c.ok('GET', `/api/tasks/${pick(rng, ids)}`);
    } else if (roll < 0.85) {
      await c.ok('PATCH', `/api/tasks/${pick(rng, ids)}`, { done: rng.next() < 0.7 });
    } else {
      await c.ok('PATCH', `/api/tasks/${pick(rng, ids)}`, {
        title: `${pick(rng, TITLES)} (moved)`,
      });
    }
  }
  return ids;
}
