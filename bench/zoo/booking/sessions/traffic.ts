import type { Rng } from '@pinpoint/core';
import { between, pick, type SessionClient } from '../../../src/session-kit';

const ROOMS = ['r1', 'r2', 'r3'];
const DAYS = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'];
const GUESTS = ['Ana', 'Ben', 'Chidi', 'Dana', 'Emil'];

type Held = { id: string; roomId: string; day: string; start: number; end: number };

/** What the session has booked, kept in step with the app. */
export type Desk = {
  active: Held[];
  cancelled: string[];
  /** room/day slots that have had a booking at some point */
  used: Set<string>;
};

const slot = (roomId: string, day: string) => `${roomId}/${day}`;

/**
 * Front-desk traffic: look at rooms and days, book free hours, cancel and move bookings. It only
 * books a room and day that is fresh or still has bookings, moves only into a room that already
 * has bookings that day, and never cancels twice.
 */
export async function traffic(c: SessionClient, rng: Rng, length: number): Promise<Desk> {
  const desk: Desk = { active: [], cancelled: [], used: new Set() };
  const live = (roomId: string, day: string) =>
    desk.active.filter((b) => b.roomId === roomId && b.day === day);
  while (c.requests < length) {
    const roll = rng.next();
    if (desk.active.length < 2 || roll < 0.4) {
      const roomId = pick(rng, ROOMS);
      const day = pick(rng, DAYS);
      if (desk.used.has(slot(roomId, day)) && live(roomId, day).length === 0) continue;
      const start = between(rng, 8, 17);
      const end = start + between(rng, 1, 3);
      const res = await c.send('POST', '/api/bookings', {
        roomId,
        day,
        start,
        end,
        guest: pick(rng, GUESTS),
      });
      if (res.status === 201) {
        desk.active.push({ id: (res.json as { id: string }).id, roomId, day, start, end });
        desk.used.add(slot(roomId, day));
      } else if (res.status !== 409) {
        throw new Error(`booking answered ${res.status}`);
      }
    } else if (roll < 0.55) {
      await c.ok('GET', '/api/rooms');
    } else if (roll < 0.7) {
      await c.ok('GET', `/api/rooms/${pick(rng, ROOMS)}/days/${pick(rng, DAYS)}`);
    } else if (roll < 0.8) {
      await c.ok('GET', `/api/bookings/${pick(rng, desk.active).id}`);
    } else if (roll < 0.9) {
      const booking = pick(rng, desk.active);
      if (live(booking.roomId, booking.day).length < 2) continue;
      await c.ok('POST', `/api/bookings/${booking.id}/cancel`);
      desk.active.splice(desk.active.indexOf(booking), 1);
      desk.cancelled.push(booking.id);
    } else {
      const booking = pick(rng, desk.active);
      const to = pick(rng, ROOMS);
      if (to === booking.roomId || live(to, booking.day).length === 0) continue;
      if (live(booking.roomId, booking.day).length < 2) continue;
      const res = await c.send('POST', `/api/bookings/${booking.id}/move`, { roomId: to });
      if (res.status === 200) booking.roomId = to;
      else if (res.status !== 409) throw new Error(`move answered ${res.status}`);
    }
  }
  return desk;
}

/** A room and day the session has never booked. */
export function freshSlot(desk: Desk, rng: Rng): { roomId: string; day: string } {
  for (;;) {
    const roomId = pick(rng, ROOMS);
    const day = pick(rng, [...DAYS, '2026-12-18', '2026-12-21']);
    if (!desk.used.has(slot(roomId, day))) return { roomId, day };
  }
}
