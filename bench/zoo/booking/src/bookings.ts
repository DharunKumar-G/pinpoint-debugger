import { HttpError } from '../../kit/src/serve';

export type Room = { id: string; name: string; seats: number; pricePerHour: number };
export type Booking = {
  id: string;
  roomId: string;
  day: string;
  start: number;
  end: number;
  guest: string;
  price: number;
  status: 'active' | 'cancelled';
};

export const ROOMS: readonly Room[] = [
  { id: 'r1', name: 'Harbour', seats: 4, pricePerHour: 20 },
  { id: 'r2', name: 'Lantern', seats: 8, pricePerHour: 35 },
  { id: 'r3', name: 'Orchard', seats: 12, pricePerHour: 50 },
];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class BookingStore {
  /** Every booking ever made, by id. */
  private readonly bookings = new Map<string, Booking>();
  /** "roomId/day" -> the active bookings of that room on that day, by start hour. */
  private readonly schedule = new Map<string, Booking[]>();
  private nextId = 1;
  refunded = 0;

  constructor(private readonly fixed: boolean) {}

  reset(): void {
    this.bookings.clear();
    this.schedule.clear();
    this.nextId = 1;
    this.refunded = 0;
  }

  get(id: string): Booking {
    const booking = this.bookings.get(id);
    if (booking === undefined) throw new HttpError(404, 'BOOKING_NOT_FOUND');
    return booking;
  }

  day(roomId: string, day: string): Booking[] {
    return this.schedule.get(slot(roomId, day)) ?? [];
  }

  /** Books a room for whole hours from `start` to `end` (0-24) on `day`. */
  book(input: { roomId: string; day: string; start: number; end: number; guest: string }): Booking {
    const room = roomById(input.roomId);
    checkHours(input.day, input.start, input.end);
    if (overlaps(this.schedule.get(slot(room.id, input.day)), input.start, input.end, this.fixed)) {
      throw new HttpError(409, 'ROOM_TAKEN');
    }
    const price = (input.end - input.start) * room.pricePerHour;
    const booking: Booking = { id: `b${this.nextId}`, ...input, price, status: 'active' };
    this.nextId += 1;
    this.bookings.set(booking.id, booking);
    this.place(booking);
    return booking;
  }

  /** Cancels a booking and refunds its price. */
  cancel(id: string, fixed: boolean): Booking {
    const booking = this.get(id);
    if (fixed && booking.status === 'cancelled') throw new HttpError(409, 'ALREADY_CANCELLED');
    const day = this.schedule.get(slot(booking.roomId, booking.day));
    const active = day?.find((b) => b.id === id) as Booking;
    active.status = 'cancelled';
    day?.splice(day.indexOf(active), 1);
    this.refunded += active.price;
    return active;
  }

  /** Moves an active booking to another room, same day and hours. */
  move(id: string, roomId: string, fixed: boolean): Booking {
    const booking = this.get(id);
    if (booking.status === 'cancelled') throw new HttpError(409, 'ALREADY_CANCELLED');
    const room = roomById(roomId);
    const target = this.schedule.get(slot(room.id, booking.day)) as Booking[];
    if (overlaps(target, booking.start, booking.end, fixed)) throw new HttpError(409, 'ROOM_TAKEN');
    const from = this.day(booking.roomId, booking.day);
    from.splice(from.indexOf(booking), 1);
    booking.roomId = room.id;
    booking.price = (booking.end - booking.start) * room.pricePerHour;
    if (fixed) this.place(booking);
    else insertByStart(target, booking);
    return booking;
  }

  private place(booking: Booking): void {
    const key = slot(booking.roomId, booking.day);
    const day = this.schedule.get(key) ?? [];
    insertByStart(day, booking);
    this.schedule.set(key, day);
  }
}

/** Whether [start, end) meets a booking of the day (none when the room has no bookings yet). */
export function overlaps(
  day: Booking[] | undefined,
  start: number,
  end: number,
  fixed: boolean,
): boolean {
  if (day === undefined || (fixed && day.length === 0)) return false;
  // Bookings never overlap each other, so the one that starts last also ends last.
  const last = day[day.length - 1] as Booking;
  if (start >= last.end) return false;
  return day.some((b) => start < b.end && b.start < end);
}

export function roomById(id: string): Room {
  const room = ROOMS.find((r) => r.id === id);
  if (room === undefined) throw new HttpError(404, 'ROOM_NOT_FOUND');
  return room;
}

function checkHours(day: string, start: number, end: number): void {
  if (!DAY.test(day)) throw new HttpError(400, 'BAD_DAY');
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 24) {
    throw new HttpError(400, 'BAD_HOURS');
  }
  if (end <= start) throw new HttpError(400, 'BAD_HOURS');
}

function insertByStart(day: Booking[], booking: Booking): void {
  const at = day.findIndex((b) => b.start > booking.start);
  day.splice(at === -1 ? day.length : at, 0, booking);
}

function slot(roomId: string, day: string): string {
  return `${roomId}/${day}`;
}
