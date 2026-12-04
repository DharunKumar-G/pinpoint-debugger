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
import {
  applyPatch,
  checkTags,
  dueDate,
  paginate,
  type TaskPatch,
  TaskStore,
  USERS,
} from './tasks';

const DEFAULT_PAGE_SIZE = 10;

export function createApp(opts: AppOptions): Express {
  const store = new TaskStore();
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

  app.get('/api/tasks', (req, res) => {
    const page = intQuery(req.query.page, 1);
    const size = intQuery(req.query.size, DEFAULT_PAGE_SIZE);
    const tag =
      typeof req.query.tag === 'string' ? checkTags([req.query.tag], fixed)[0] : undefined;
    const done = req.query.done === undefined ? undefined : req.query.done === 'true';
    const matching = store
      .all()
      .filter((task) => tag === undefined || task.tags.includes(tag))
      .filter((task) => done === undefined || task.done === done);
    res.json(paginate(matching, page, size, fixed));
  });
  app.post('/api/tasks', (req, res) => {
    const body = bodyOf(req.body);
    const due = dueDate(body.dueDate, fixed);
    const task = store.add({
      title: textField(body.title, 'BAD_TITLE').trim(),
      done: false,
      owner: userOf(req) ?? 'anonymous',
      tags: checkTags(body.tags, fixed),
      ...(due === undefined ? {} : { dueDate: due }),
    });
    res.status(201).json(task);
  });
  app.get('/api/tasks/:id', (req, res) => {
    res.json(store.get(req.params.id));
  });
  app.patch('/api/tasks/:id', (req, res) => {
    const task = store.get(req.params.id);
    res.json(applyPatch(task, req.body as TaskPatch, fixed));
  });
  app.delete('/api/tasks/:id', (req, res) => {
    const user = userOf(req);
    if (user === undefined) throw new HttpError(401, 'SIGN_IN_REQUIRED');
    const task = store.get(req.params.id);
    if (fixed && task.owner !== user) throw new HttpError(404, 'TASK_NOT_FOUND');
    store.remove(task.id);
    res.status(204).end();
  });
  app.get('/api/me', (req, res) => {
    const user = userOf(req);
    if (user === undefined) throw new HttpError(401, 'SIGN_IN_REQUIRED');
    res.json({ user, open: store.all().filter((t) => t.owner === user && !t.done).length });
  });

  if (opts.recorder) app.use(opts.recorder.after);
  app.use(handleErrors);
  return app;
}

export function startApp(opts: AppOptions & { port?: number }): Promise<RunningApp> {
  const { port = 0, ...appOptions } = opts;
  return listen(createApp(appOptions), port);
}

function userOf(req: Request): string | undefined {
  const match = /^Bearer (\S+)$/.exec(req.get('authorization') ?? '');
  return match?.[1] === undefined ? undefined : USERS[match[1]];
}

function intQuery(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (typeof value !== 'string' || !Number.isInteger(n) || n < 0) {
    throw new HttpError(400, 'BAD_QUERY');
  }
  return n;
}
