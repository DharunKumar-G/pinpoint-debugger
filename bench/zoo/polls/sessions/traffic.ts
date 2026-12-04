import type { Rng } from '@pinpoint/core';
import { between, pick, type SessionClient } from '../../../src/session-kit';

const QUESTIONS = ['Lunch spot?', 'Offsite month?', 'Team name?', 'Retro format?'];
const OPTIONS = [
  ['Tacos', 'Ramen', 'Salad'],
  ['March', 'April'],
  ['Otters', 'Comets', 'Pinecones', 'Lynx'],
];

type Held = { id: string; options: string[]; votes: number; closed: boolean };

/**
 * Running polls: create them, vote, read results once a poll has votes, close some. Never votes on
 * a closed poll.
 */
export async function traffic(c: SessionClient, rng: Rng, length: number): Promise<Held[]> {
  const polls: Held[] = [];
  const open = () => polls.filter((p) => !p.closed);
  while (c.requests < length) {
    const roll = rng.next();
    if (open().length === 0 || roll < 0.15) {
      const options = pick(rng, OPTIONS);
      const poll = await c.ok<{ id: string }>('POST', '/api/polls', {
        question: pick(rng, QUESTIONS),
        options,
      });
      polls.push({ id: poll.id, options, votes: 0, closed: false });
    } else if (roll < 0.65) {
      const poll = pick(rng, open());
      const optionId = `o${between(rng, 1, poll.options.length)}`;
      await c.ok('POST', `/api/polls/${poll.id}/votes`, { optionId });
      poll.votes += 1;
    } else if (roll < 0.75) {
      await c.ok('GET', '/api/polls');
    } else if (roll < 0.9) {
      const voted = polls.filter((p) => p.votes > 0);
      if (voted.length === 0) continue;
      await c.ok('GET', `/api/polls/${pick(rng, voted).id}/results`);
    } else {
      const poll = pick(rng, open());
      if (poll.votes < 3) continue;
      await c.ok('POST', `/api/polls/${poll.id}/close`);
      poll.closed = true;
    }
  }
  return polls;
}
