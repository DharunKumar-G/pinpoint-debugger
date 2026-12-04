import express, { type Express } from 'express';
import {
  type AppOptions,
  bodyOf,
  HttpError,
  handleErrors,
  listen,
  type RunningApp,
  textField,
} from '../../kit/src/serve';
import { BookingStore, ROOMS, roomById } from './bookings';

export function createApp(opts: AppOptions): Express {
  const fixed = opts.fixed ?? false;
  const store = new BookingStore(fixed);
  const app = express();

  app.use(express.json());
  if (opts.recorder) app.use(opts.recorder.before);
  if (opts.testMode) {
    app.post('/__pinpoint/reset', (_req, res) => {
      store.reset();
      res.status(204).end();
    });
  }

  app.get('/api/rooms', (_req, res) => {
    res.json(ROOMS);
  });
  app.get('/api/rooms/:roomId/days/:day', (req, res) => {
    const room = roomById(req.params.roomId);
    const bookings = store.day(room.id, req.params.day);
    const busy = bookings.reduce((hours, b) => hours + (b.end - b.start), 0);
    res.json({ room, day: req.params.day, bookings, freeHours: 24 - busy });
  });
  app.post('/api/bookings', (req, res) => {
    const body = bodyOf(req.body);
    const booking = store.book({
      roomId: textField(body.roomId),
      day: textField(body.day, 'BAD_DAY'),
      start: hour(body.start),
      end: hour(body.end),
      guest: textField(body.guest, 'BAD_GUEST'),
    });
    res.status(201).json(booking);
  });
  app.get('/api/bookings/:id', (req, res) => {
    res.json(store.get(req.params.id));
  });
  app.post('/api/bookings/:id/cancel', (req, res) => {
    const booking = store.cancel(req.params.id, fixed);
    res.json({ booking, refunded: booking.price });
  });
  app.post('/api/bookings/:id/move', (req, res) => {
    const roomId = textField(bodyOf(req.body).roomId);
    res.json(store.move(req.params.id, roomId, fixed));
  });
  app.get('/api/refunds', (_req, res) => {
    res.json({ total: store.refunded });
  });

  if (opts.recorder) app.use(opts.recorder.after);
  app.use(handleErrors);
  return app;
}

export function startApp(opts: AppOptions & { port?: number }): Promise<RunningApp> {
  const { port = 0, ...appOptions } = opts;
  return listen(createApp(appOptions), port);
}

function hour(value: unknown): number {
  if (typeof value !== 'number') throw new HttpError(400, 'BAD_HOURS');
  return value;
}
