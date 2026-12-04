import express, { type Express } from 'express';
import {
  type AppOptions,
  bodyOf,
  handleErrors,
  listen,
  type RunningApp,
  textField,
} from '../../kit/src/serve';
import { close, PollStore, results, vote } from './polls';

export function createApp(opts: AppOptions): Express {
  const store = new PollStore();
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

  app.get('/api/polls', (_req, res) => {
    res.json(store.all().map(({ id, question, closed }) => ({ id, question, closed })));
  });
  app.post('/api/polls', (req, res) => {
    const body = bodyOf(req.body);
    const poll = store.create(textField(body.question, 'BAD_QUESTION'), body.options);
    res.status(201).json(poll);
  });
  app.get('/api/polls/:pollId', (req, res) => {
    const poll = store.get(req.params.pollId);
    res.json({ id: poll.id, question: poll.question, choices: poll.choices, closed: poll.closed });
  });
  app.post('/api/polls/:pollId/votes', (req, res) => {
    const poll = store.get(req.params.pollId);
    const option = vote(poll, textField(bodyOf(req.body).optionId), fixed);
    res.status(201).json({ pollId: poll.id, optionId: option.id, count: option.count });
  });
  app.post('/api/polls/:pollId/close', (req, res) => {
    const poll = close(store.get(req.params.pollId));
    res.json({ id: poll.id, closed: poll.closed });
  });
  app.get('/api/polls/:pollId/results', (req, res) => {
    res.json(results(store.get(req.params.pollId), fixed));
  });

  if (opts.recorder) app.use(opts.recorder.after);
  app.use(handleErrors);
  return app;
}

export function startApp(opts: AppOptions & { port?: number }): Promise<RunningApp> {
  const { port = 0, ...appOptions } = opts;
  return listen(createApp(appOptions), port);
}
