# Booking answer key

The seeded bugs of the booking app (meeting rooms by the hour), with where they live and how to fix them. The zoo tests and the bench scorers check Pinpoint's answers against this file and `bench/src/zoo.ts`.

**Never let this file reach an LLM:** keep it out of prompts, context packs, cassettes and fixtures. Nothing in `src/` hints at these bugs either.

| Id | Bug | Kind |
| --- | --- | --- |
| empty-room-overlap | Booking a room whose bookings that day were all cancelled crashes | crash |
| double-cancel | Cancelling a cancelled booking crashes | crash |
| move-to-new-room | Moving a booking into a room with no bookings that day crashes | crash |
| fake-date-api | Call to a `date-fns` function that does not exist (fixture) | guard |

## empty-room-overlap

- **File:** `bench/zoo/booking/src/bookings.ts`, function `overlaps` (route `POST /api/bookings`)
- **Trigger:** book a room on a fresh day, cancel that booking, book the same room and day again.
- **Cause:** the schedule keeps an empty list for a room and day once its last booking is cancelled. `overlaps` only treats a missing list as free, then reads `.end` of the last element of the empty list.
- **Expected signature:** `TypeError: Cannot read properties of undefined (reading 'end')`, route `POST /api/bookings`, top frame `overlaps`.
- **Fix:** treat an empty list like a missing one (what `--fixed` does).

## double-cancel

- **File:** `bench/zoo/booking/src/bookings.ts`, method `cancel` (route `POST /api/bookings/:id/cancel`)
- **Trigger:** cancel a booking, then cancel it again.
- **Cause:** the booking is no longer in the day's active list, so `find` returns undefined and setting `status` on it throws.
- **Expected signature:** `TypeError: Cannot set properties of undefined (setting 'status')`, route `POST /api/bookings/:id/cancel`, top frame `BookingStore.cancel`.
- **Fix:** answer 409 `ALREADY_CANCELLED` for a cancelled booking (what `--fixed` does).

## move-to-new-room

- **File:** `bench/zoo/booking/src/bookings.ts`, method `move` (route `POST /api/bookings/:id/move`); the crash surfaces in `insertByStart`
- **Trigger:** book a room on a day, move the booking to another room that has no bookings that day.
- **Cause:** `move` casts the target room's day list to `Booking[]`, but it is undefined for a room never booked that day; `insertByStart` then calls `findIndex` on undefined.
- **Expected signature:** `TypeError: Cannot read properties of undefined (reading 'findIndex')`, route `POST /api/bookings/:id/move`, top frame `insertByStart`.
- **Fix:** add the booking with `place`, which creates the list when missing (what `--fixed` does).

## fake-date-api

- **File:** `bench/zoo/booking/fixtures/ai-diff/overlap.ts`
- **Cause:** imports `isOverlapping` from `date-fns`, which has no such export (the real one is `areIntervalsOverlapping`).
- **Expected finding:** guard `api` on the import and the call.
- **Fix:** use `areIntervalsOverlapping(a, b)`. The fixture is never compiled or run.
