import type { Session } from '../../../src/session-kit';
import { sessionLength } from '../../../src/session-kit';
import { traffic } from './traffic';

const session: Session = async (c, rng) => {
  await traffic(c, rng, sessionLength(rng));
  await c.crash('GET', '/api/tasks?page=1&size=0');
};
export default session;
