// The bug zoo: every seeded bug the experiments use, with its answer. The answers are read only
// by the scorers and the zoo's own tests; nothing here may reach a prompt, a context pack or a
// cassette (the BUGS.md files say the same in prose).

export type ZooBug = {
  app: string;
  bug: string;
  kind: 'crash' | 'guard' | 'access';
  /** The app's pinpoint.config.json, relative to the repo root. */
  config: string;
  /** Crash bugs: the recorded session, relative to the repo root. */
  session?: string;
  answer: { file: string; fn: string; lines: number[] };
  /** Crash bugs: the failure a replay of the committed trace must show. */
  expected?: { type: string; message: string; route: string; frame: string };
};

const zoo = (app: string) => `bench/zoo/${app}/pinpoint.config.json`;
const session = (app: string, bug: string) => `bench/zoo/${app}/sessions/${bug}.ts`;
const SHOPZERO = 'pinpoint.config.json';

export const ZOO: readonly ZooBug[] = [
  {
    app: 'shopzero',
    bug: 'qty-zero-checkout',
    kind: 'crash',
    config: SHOPZERO,
    session: session('shopzero', 'qty-zero-checkout'),
    answer: { file: 'demo/shopzero/src/checkout.ts', fn: 'checkout', lines: [15, 17] },
    expected: {
      type: 'TypeError',
      message: 'Reduce of empty array with no initial value',
      route: 'POST /api/checkout',
      frame: 'demo/shopzero/src/checkout.ts:checkout',
    },
  },
  {
    app: 'shopzero',
    bug: 'login-regex',
    kind: 'guard',
    config: SHOPZERO,
    answer: { file: 'demo/shopzero/src/auth.ts', fn: 'login', lines: [25] },
  },
  {
    app: 'shopzero',
    bug: 'unknown-package',
    kind: 'guard',
    config: SHOPZERO,
    answer: { file: 'demo/shopzero/fixtures/ai-diff/slugs.ts', fn: '', lines: [1] },
  },
  {
    app: 'shopzero',
    bug: 'unknown-api',
    kind: 'guard',
    config: SHOPZERO,
    answer: { file: 'demo/shopzero/fixtures/ai-diff/orders.ts', fn: '', lines: [16] },
  },
  {
    app: 'shopzero',
    bug: 'orders-idor',
    kind: 'access',
    config: SHOPZERO,
    answer: { file: 'demo/shopzero/src/app.ts', fn: 'createApp', lines: [100] },
  },
  {
    app: 'shopzero',
    bug: 'random-reset-token',
    kind: 'guard',
    config: SHOPZERO,
    answer: { file: 'demo/shopzero/src/account.ts', fn: 'resetToken', lines: [6] },
  },

  {
    app: 'tasks',
    bug: 'page-size-zero',
    kind: 'crash',
    config: zoo('tasks'),
    session: session('tasks', 'page-size-zero'),
    answer: { file: 'bench/zoo/tasks/src/tasks.ts', fn: 'paginate', lines: [95, 96] },
    expected: {
      type: 'RangeError',
      message: 'Invalid array length',
      route: 'GET /api/tasks',
      frame: 'bench/zoo/tasks/src/tasks.ts:paginate',
    },
  },
  {
    app: 'tasks',
    bug: 'bad-due-date',
    kind: 'crash',
    config: zoo('tasks'),
    session: session('tasks', 'bad-due-date'),
    answer: { file: 'bench/zoo/tasks/src/tasks.ts', fn: 'dueDate', lines: [56, 58] },
    expected: {
      type: 'RangeError',
      message: 'Invalid time value',
      route: 'POST /api/tasks',
      frame: 'bench/zoo/tasks/src/tasks.ts:dueDate',
    },
  },
  {
    app: 'tasks',
    bug: 'title-not-string',
    kind: 'crash',
    config: zoo('tasks'),
    session: session('tasks', 'title-not-string'),
    answer: { file: 'bench/zoo/tasks/src/tasks.ts', fn: 'applyPatch', lines: [77] },
    expected: {
      type: 'TypeError',
      message: 'patch.title.trim is not a function',
      route: 'PATCH /api/tasks/:id',
      frame: 'bench/zoo/tasks/src/tasks.ts:applyPatch',
    },
  },
  {
    app: 'tasks',
    bug: 'tag-regex',
    kind: 'guard',
    config: zoo('tasks'),
    answer: { file: 'bench/zoo/tasks/src/tasks.ts', fn: '', lines: [17] },
  },
  {
    app: 'tasks',
    bug: 'delete-any-task',
    kind: 'access',
    config: zoo('tasks'),
    answer: { file: 'bench/zoo/tasks/src/app.ts', fn: 'createApp', lines: [72] },
  },

  {
    app: 'booking',
    bug: 'empty-room-overlap',
    kind: 'crash',
    config: zoo('booking'),
    session: session('booking', 'empty-room-overlap'),
    answer: { file: 'bench/zoo/booking/src/bookings.ts', fn: 'overlaps', lines: [108, 110, 111] },
    expected: {
      type: 'TypeError',
      message: "Cannot read properties of undefined (reading 'end')",
      route: 'POST /api/bookings',
      frame: 'bench/zoo/booking/src/bookings.ts:overlaps',
    },
  },
  {
    app: 'booking',
    bug: 'double-cancel',
    kind: 'crash',
    config: zoo('booking'),
    session: session('booking', 'double-cancel'),
    answer: { file: 'bench/zoo/booking/src/bookings.ts', fn: 'cancel', lines: [70, 71] },
    expected: {
      type: 'TypeError',
      message: "Cannot set properties of undefined (setting 'status')",
      route: 'POST /api/bookings/:id/cancel',
      frame: 'bench/zoo/booking/src/bookings.ts:BookingStore.cancel',
    },
  },
  {
    app: 'booking',
    bug: 'move-to-new-room',
    kind: 'crash',
    config: zoo('booking'),
    session: session('booking', 'move-to-new-room'),
    answer: { file: 'bench/zoo/booking/src/bookings.ts', fn: 'move', lines: [82, 89] },
    expected: {
      type: 'TypeError',
      message: "Cannot read properties of undefined (reading 'findIndex')",
      route: 'POST /api/bookings/:id/move',
      frame: 'bench/zoo/booking/src/bookings.ts:insertByStart',
    },
  },
  {
    app: 'booking',
    bug: 'fake-date-api',
    kind: 'guard',
    config: zoo('booking'),
    answer: { file: 'bench/zoo/booking/fixtures/ai-diff/overlap.ts', fn: 'clashes', lines: [1, 7] },
  },

  {
    app: 'notes',
    bug: 'search-no-query',
    kind: 'crash',
    config: zoo('notes'),
    session: session('notes', 'search-no-query'),
    answer: { file: 'bench/zoo/notes/src/notes.ts', fn: 'search', lines: [69] },
    expected: {
      type: 'TypeError',
      message: "Cannot read properties of undefined (reading 'split')",
      route: 'GET /api/notes/search',
      frame: 'bench/zoo/notes/src/notes.ts:search',
    },
  },
  {
    app: 'notes',
    bug: 'export-no-tags',
    kind: 'crash',
    config: zoo('notes'),
    session: session('notes', 'export-no-tags'),
    answer: { file: 'bench/zoo/notes/src/notes.ts', fn: 'exportNote', lines: [86, 87] },
    expected: {
      type: 'TypeError',
      message: "Cannot read properties of undefined (reading 'map')",
      route: 'GET /api/notes/:id/export',
      frame: 'bench/zoo/notes/src/notes.ts:exportNote',
    },
  },
  {
    app: 'notes',
    bug: 'jwt-literal-secret',
    kind: 'guard',
    config: zoo('notes'),
    answer: { file: 'bench/zoo/notes/src/tokens.ts', fn: 'issueToken', lines: [31, 36] },
  },
  {
    app: 'notes',
    bug: 'random-share-token',
    kind: 'guard',
    config: zoo('notes'),
    answer: { file: 'bench/zoo/notes/src/tokens.ts', fn: 'newShareToken', lines: [42] },
  },

  {
    app: 'polls',
    bug: 'results-no-votes',
    kind: 'crash',
    config: zoo('polls'),
    session: session('polls', 'results-no-votes'),
    answer: { file: 'bench/zoo/polls/src/polls.ts', fn: 'results', lines: [91, 94] },
    expected: {
      type: 'TypeError',
      message: 'Reduce of empty array with no initial value',
      route: 'GET /api/polls/:pollId/results',
      frame: 'bench/zoo/polls/src/polls.ts:results',
    },
  },
  {
    app: 'polls',
    bug: 'vote-closed-poll',
    kind: 'crash',
    config: zoo('polls'),
    session: session('polls', 'vote-closed-poll'),
    answer: { file: 'bench/zoo/polls/src/polls.ts', fn: 'vote', lines: [69, 70, 71] },
    expected: {
      type: 'TypeError',
      message: "Cannot read properties of undefined (reading 'count')",
      route: 'POST /api/polls/:pollId/votes',
      frame: 'bench/zoo/polls/src/polls.ts:vote',
    },
  },
  {
    app: 'polls',
    bug: 'unknown-package',
    kind: 'guard',
    config: zoo('polls'),
    answer: { file: 'bench/zoo/polls/fixtures/ai-diff/export.ts', fn: '', lines: [1] },
  },
];

export const crashBugs = (): ZooBug[] => ZOO.filter((b) => b.kind === 'crash');

/** Where a crash bug's committed trace lives, relative to the repo root. */
export const tracePath = (bug: ZooBug): string =>
  `bench/zoo/cases/${bug.app}-${bug.bug}/trace.json`;
