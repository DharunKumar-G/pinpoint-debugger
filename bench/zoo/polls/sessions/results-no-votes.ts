import type { Session } from '../../../src/session-kit';
import { sessionLength } from '../../../src/session-kit';
import { traffic } from './traffic';

const session: Session = async (c, rng) => {
  await traffic(c, rng, sessionLength(rng));
  const poll = await c.ok<{ id: string }>('POST', '/api/polls', {
    question: 'Friday demo slot?',
    options: ['2pm', '4pm'],
  });
  await c.ok('GET', `/api/polls/${poll.id}`);
  await c.crash('GET', `/api/polls/${poll.id}/results`);
};
export default session;
