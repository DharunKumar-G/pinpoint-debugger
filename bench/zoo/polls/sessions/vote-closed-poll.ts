import type { Session } from '../../../src/session-kit';
import { pick, sessionLength } from '../../../src/session-kit';
import { traffic } from './traffic';

const session: Session = async (c, rng) => {
  const polls = await traffic(c, rng, sessionLength(rng));
  const open = polls.filter((p) => !p.closed);
  const poll =
    open.length > 0
      ? pick(rng, open)
      : await c.ok<{ id: string }>('POST', '/api/polls', {
          question: 'Next demo?',
          options: ['A', 'B'],
        });
  await c.ok('POST', `/api/polls/${poll.id}/votes`, { optionId: 'o1' });
  await c.ok('POST', `/api/polls/${poll.id}/close`);
  await c.ok('GET', `/api/polls/${poll.id}/results`);
  await c.crash('POST', `/api/polls/${poll.id}/votes`, { optionId: 'o2' });
};
export default session;
