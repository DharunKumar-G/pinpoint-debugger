import type { Session } from '../../../src/session-kit';
import { sessionLength } from '../../../src/session-kit';
import { traffic } from './traffic';

const session: Session = async (c, rng) => {
  await traffic(c, rng, sessionLength(rng));
  await c.crash('POST', '/api/tasks', { title: 'Book dentist', dueDate: 'next friday' });
};
export default session;
