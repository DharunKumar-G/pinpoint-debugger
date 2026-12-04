import type { Session } from '../../../src/session-kit';
import { pick, sessionLength } from '../../../src/session-kit';
import { traffic } from './traffic';

const session: Session = async (c, rng) => {
  await traffic(c, rng, sessionLength(rng));
  // A day the desk has not booked yet: every room is free on it.
  const from = pick(rng, ['r1', 'r2', 'r3']);
  const booking = await c.ok<{ id: string }>('POST', '/api/bookings', {
    roomId: from,
    day: '2026-12-21',
    start: 10,
    end: 12,
    guest: 'Gus',
  });
  await c.ok('GET', `/api/bookings/${booking.id}`);
  const to = pick(
    rng,
    ['r1', 'r2', 'r3'].filter((r) => r !== from),
  );
  await c.crash('POST', `/api/bookings/${booking.id}/move`, { roomId: to });
};
export default session;
