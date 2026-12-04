import type { Session } from '../../../src/session-kit';
import { sessionLength } from '../../../src/session-kit';
import { freshSlot, traffic } from './traffic';

const session: Session = async (c, rng) => {
  const desk = await traffic(c, rng, sessionLength(rng));
  const { roomId, day } = freshSlot(desk, rng);
  const booking = await c.ok<{ id: string }>('POST', '/api/bookings', {
    roomId,
    day,
    start: 9,
    end: 11,
    guest: 'Farah',
  });
  await c.ok('POST', `/api/bookings/${booking.id}/cancel`);
  await c.crash('POST', '/api/bookings', { roomId, day, start: 14, end: 15, guest: 'Farah' });
};
export default session;
