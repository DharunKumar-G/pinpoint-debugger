import express, { type Express, type Request } from 'express';
import {
  type AppOptions,
  bodyOf,
  HttpError,
  handleErrors,
  listen,
  type RunningApp,
  textField,
} from '../../kit/src/serve';
import { exportNote, type NoteInput, NoteStore, search } from './notes';
import { issueToken, newShareToken, readToken } from './tokens';

/** Demo accounts: email -> password. */
const ACCOUNTS: Readonly<Record<string, string>> = {
  'ana@example.com': 'ana-notes-2026',
  'ben@example.com': 'ben-notes-2026',
};

export function createApp(opts: AppOptions): Express {
  const store = new NoteStore();
  const fixed = opts.fixed ?? false;
  const app = express();

  app.use(express.json());
  if (opts.recorder) app.use(opts.recorder.before);
  if (opts.testMode) {
    app.post('/__pinpoint/reset', (_req, res) => {
      store.reset();
      res.status(204).end();
    });
  }

  const userOf = (req: Request): string | undefined => {
    const match = /^Bearer (\S+)$/.exec(req.get('authorization') ?? '');
    return match?.[1] === undefined ? undefined : readToken(match[1], fixed)?.sub;
  };

  app.post('/api/login', (req, res) => {
    const body = bodyOf(req.body);
    const email = textField(body.email, 'BAD_LOGIN');
    if (ACCOUNTS[email] === undefined || ACCOUNTS[email] !== body.password) {
      throw new HttpError(401, 'BAD_LOGIN');
    }
    res.json({ token: issueToken({ sub: email, iat: 0 }, fixed) });
  });
  app.get('/api/me', (req, res) => {
    const user = userOf(req);
    if (user === undefined) throw new HttpError(401, 'SIGN_IN_REQUIRED');
    res.json({ user, notes: store.all().filter((n) => n.owner === user).length });
  });

  app.get('/api/notes', (_req, res) => {
    res.json(store.all().map(({ id, title, updatedAt }) => ({ id, title, updatedAt })));
  });
  app.post('/api/notes', (req, res) => {
    const input = req.body as NoteInput;
    textField(input.title, 'BAD_TITLE');
    const note = store.add(
      { title: input.title, body: input.body ?? '', tags: input.tags },
      userOf(req) ?? 'anonymous',
    );
    res.status(201).json(note);
  });
  app.get('/api/notes/search', (req, res) => {
    res.json(search(store.all(), req.query as { q: string }, fixed));
  });
  app.get('/api/notes/:id', (req, res) => {
    res.json(store.get(req.params.id));
  });
  app.patch('/api/notes/:id', (req, res) => {
    const note = store.get(req.params.id);
    const body = bodyOf(req.body);
    if (body.title !== undefined) note.title = textField(body.title, 'BAD_TITLE');
    if (typeof body.body === 'string') note.body = body.body;
    res.json(store.touch(note));
  });
  app.delete('/api/notes/:id', (req, res) => {
    store.remove(req.params.id);
    res.status(204).end();
  });
  app.get('/api/notes/:id/export', (req, res) => {
    res.type('text/markdown').send(exportNote(store.get(req.params.id), fixed));
  });
  app.post('/api/notes/:id/share', (req, res) => {
    const note = store.get(req.params.id);
    note.shareToken ??= newShareToken(fixed);
    res.json({ id: note.id, shareToken: note.shareToken });
  });
  app.get('/api/shared/:token', (req, res) => {
    const { title, body } = store.byShareToken(req.params.token);
    res.json({ title, body });
  });

  if (opts.recorder) app.use(opts.recorder.after);
  app.use(handleErrors);
  return app;
}

export function startApp(opts: AppOptions & { port?: number }): Promise<RunningApp> {
  const { port = 0, ...appOptions } = opts;
  return listen(createApp(appOptions), port);
}
