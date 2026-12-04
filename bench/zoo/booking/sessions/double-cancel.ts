import type { Session } from '../../../src/session-kit';
import { pick, sessionLength } from '../../../src/session-kit';
import { traffic } from './traffic';

const session: Session = async (c, rng) => {
  const desk = await traffic(c, rng, sessionLength(rng));
  const booking = pick(rng, desk.active);
  await c.ok('POST', `/api/bookings/${booking.id}/cancel`);
  await c.ok('GET', `/api/bookings/${booking.id}`);
  await c.crash('POST', `/api/bookings/${booking.id}/cancel`);
};
export default session;
