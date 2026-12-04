import type { Session } from '../../../src/session-kit';
import { pick, sessionLength } from '../../../src/session-kit';
import { traffic } from './traffic';

const session: Session = async (c, rng) => {
  const ids = await traffic(c, rng, sessionLength(rng));
  await c.crash('PATCH', `/api/tasks/${pick(rng, ids)}`, { title: 2027 });
};
export default session;
