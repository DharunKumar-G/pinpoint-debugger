import { isOverlapping } from 'date-fns';

type Slot = { start: Date; end: Date };

/** Whether two bookings share any time. */
export function clashes(a: Slot, b: Slot): boolean {
  return isOverlapping(a, b);
}
