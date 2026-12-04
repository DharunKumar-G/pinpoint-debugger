// Case file, schema version 1 (docs/TECHNICAL_PLAN.md §3.1).
// Changing a shape means: bump SCHEMA_VERSION, add a migration, update fixtures, in one commit.
import { z } from 'zod';

export const SCHEMA_VERSION = 1;

const HttpMethodSchema = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

export const HttpStepSchema = z.object({
  /** "s0001": unique in a trace, in recorded order. */
  id: z.string(),
  kind: z.literal('http'),
  /** Milliseconds since session start. */
  t: z.number(),
  method: HttpMethodSchema,
  /** May contain {{var}}: "/api/cart/{{cartId}}/items". */
  path: z.string(),
  /** JSON; string leaves may be "{{var}}". */
  body: z.unknown().optional(),
  response: z.object({ status: z.number().int(), body: z.unknown().optional() }).optional(),
  /** var -> JSON Pointer into the response body: { cartId: "/cartId" }. */
  binds: z.record(z.string(), z.string()).optional(),
  /** Vars referenced by path or body, sorted. */
  uses: z.array(z.string()).optional(),
});

export const UiStepSchema = z.object({
  id: z.string(),
  kind: z.literal('ui'),
  t: z.number(),
  action: z.enum(['goto', 'click', 'fill', 'press']),
  /** "testid=checkout-button" or 'role=button[name="Checkout"]'. */
  target: z.string().optional(),
  /** Path for goto, text for fill, key for press. */
  value: z.string().optional(),
});

export const StepSchema = z.discriminatedUnion('kind', [HttpStepSchema, UiStepSchema]);

export const FailureSignatureSchema = z.object({
  kind: z.enum(['exception', 'http5xx', 'timeout', 'console-error']),
  /** "TypeError". */
  type: z.string().optional(),
  /** Normalised: numbers -> <n>, uuids -> <uuid>, long hex -> <hex>, LF. */
  message: z.string(),
  /** Up to 3 in-app frames: "demo/shopzero/src/checkout.ts:checkout". */
  frames: z.array(z.string()),
  /** "POST /api/checkout". */
  route: z.string().optional(),
  status: z.number().int().optional(),
  /** First 16 hex chars of sha256 over [kind, type, message, frames, route, status]. */
  hash: z.string(),
});

export const TraceSchema = z.object({
  schemaVersion: z.literal(1),
  sessionId: z.string(),
  app: z.object({ name: z.string(), baseUrl: z.string() }),
  steps: z.array(StepSchema),
  /** stepId -> ids of the steps that produce what it uses. */
  deps: z.record(z.string(), z.array(z.string())),
  failure: FailureSignatureSchema.optional(),
});

export const VerdictSchema = z.enum(['PASS', 'FAIL', 'UNRESOLVED']);

export const RunRecordSchema = z.object({
  /** "r0001". */
  id: z.string(),
  stepIds: z.array(z.string()),
  verdict: VerdictSchema,
  signature: FailureSignatureSchema.optional(),
  durationMs: z.number(),
  flaky: z.boolean().optional(),
  /** For UNRESOLVED: "unbound:cartId", "timeout", "locator:testid=qty-p2", "deps:s0004<-s0001". */
  reason: z.string().optional(),
  /** Phase 2: "runs/r0001.coverage.json". */
  coverageFile: z.string().optional(),
});

/**
 * Line coverage of one run: project-relative POSIX file -> 1-based line (a decimal string, since
 * JSON keys are strings) -> hit count. Only lines hit at least once appear.
 */
export const LineHitsSchema = z.record(
  z.string(),
  z.record(z.string().regex(/^[1-9][0-9]*$/), z.number().int().positive()),
);

/** One line of the spectrum (spectrum.json): run counts and both suspiciousness scores. */
export const SpectrumRowSchema = z.object({
  /** Project-relative POSIX path. */
  file: z.string(),
  line: z.number().int().positive(),
  /** Failing runs that executed the line. */
  ef: z.number().int().nonnegative(),
  /** Passing runs that executed the line. */
  ep: z.number().int().nonnegative(),
  /** Failing runs that did not. */
  nf: z.number().int().nonnegative(),
  /** Passing runs that did not. */
  np: z.number().int().nonnegative(),
  ochiai: z.number(),
  tarantula: z.number(),
});

/** A suspect line (ranked.json), most suspicious first. */
export const RankedLineSchema = z.object({
  file: z.string(),
  line: z.number().int().positive(),
  /** The enclosing named function, if any. */
  fn: z.string().optional(),
  /** The Ochiai score. */
  score: z.number(),
  /** Why it ranks where it does, one reason per ranking key that applies. */
  reasons: z.array(z.string()),
});

/** dd isolation of a shrunk case (isolation.json): step ids; `diff` is `fail` minus `pass`. */
export const IsolationSchema = z.object({
  pass: z.array(z.string()),
  fail: z.array(z.string()),
  diff: z.array(z.string()),
});

/** A guard's finding (findings.json). */
export const FindingSchema = z.object({
  id: z.string(),
  guard: z.enum(['package', 'api', 'redos', 'crypto', 'secret']),
  file: z.string(),
  line: z.number().int().positive(),
  severity: z.enum(['low', 'medium', 'high']),
  message: z.string(),
  proof: z.record(z.string(), z.unknown()).optional(),
});

/**
 * `.pinpoint/guard-report.json`, written by `pinpoint guard` for the dashboard: the findings and,
 * per finding id, the lines around it (`start` is the first line's number). Secret findings carry
 * no lines, so the report never copies a secret.
 */
export const GuardReportSchema = z.object({
  paths: z.array(z.string()),
  guards: z.array(z.string()),
  findings: z.array(FindingSchema),
  snippets: z.record(
    z.string(),
    z.object({ start: z.number().int().positive(), lines: z.array(z.string()) }),
  ),
});
export type GuardReport = z.infer<typeof GuardReportSchema>;

export const MinimalRecipeSchema = z.object({
  stepIds: z.array(z.string()),
  steps: z.array(StepSchema),
  /** Number of steps in the original trace. */
  from: z.number().int(),
  /** True when the time budget ran out. */
  partial: z.boolean().optional(),
});

export const CaseStatusSchema = z.enum(['recorded', 'reproduced', 'shrunk', 'localized', 'fixed']);

export const CaseFileSchema = z.object({
  schemaVersion: z.literal(1),
  /** "c-20261203-153012-a1b2c3". */
  id: z.string(),
  /** ISO 8601. */
  createdAt: z.iso.datetime(),
  sessionId: z.string(),
  status: CaseStatusSchema,
  signature: FailureSignatureSchema.optional(),
});

/** A candidate fix (patches/<id>.json; the diff also goes to patches/<id>.diff). */
export const PatchSchema = z.object({
  /** "p" + the first 8 hex chars of sha256 over the diff. */
  id: z.string(),
  /** Unified diff against the project root (git diff format, POSIX paths). */
  diff: z.string(),
  origin: z.enum(['single', 'best-of-n', 'rsa']),
  /** Verified RSA round that produced it (0 = initial population). */
  round: z.number().int().nonnegative().optional(),
  /** Ids of the patches it was merged from. */
  parents: z.array(z.string()).optional(),
});

/** One gate's verdict on a patch. `detail` holds no ports, absolute paths or timings. */
export const GateResultSchema = z.object({
  gate: z.literal([1, 2, 3, 4, 5, 6, 7, 8]),
  name: z.string(),
  pass: z.boolean(),
  detail: z.string().optional(),
});

/** The eight gates' verdicts on one patch (patches/<id>.gates.json). */
export const GateReportSchema = z.object({
  patchId: z.string(),
  results: z.array(GateResultSchema),
  allGreen: z.boolean(),
});

/** A diff hunk named by its file and its "@@ ... @@" header. */
export const HunkRefSchema = z.object({ file: z.string(), header: z.string() });

/** AI-edit bisect (bisect.json): the first bad commit, then the hunks inside it that matter. */
export const BisectResultSchema = z.object({
  /** Full commit ids. */
  good: z.string(),
  bad: z.string(),
  firstBad: z.string(),
  /** Every commit whose app replayed the minimal recipe, in test order. */
  commitsTested: z.array(z.object({ sha: z.string(), verdict: VerdictSchema })),
  /** The hunks of the first bad commit that turn its parent into a failing version. */
  hunks: z.array(HunkRefSchema),
  /** The smallest failing set of hunks (it includes `hunks`). */
  failing: z.array(HunkRefSchema),
  /** `hunks` as a unified diff against the parent of `firstBad`. */
  diff: z.string(),
  /** Replays of hunk subsets. */
  tests: z.number().int().nonnegative(),
});

/** An in-app stack frame of the failure with its line (crash.json: innermost first). */
export const CrashSiteSchema = z.object({
  /** Project-relative POSIX path. */
  file: z.string(),
  line: z.number().int().positive(),
  fn: z.string().optional(),
});

/**
 * An input value predicate at the API boundary (predicates.json), scored as in Liblit et al.,
 * "Scalable Statistical Bug Isolation" (PLDI 2005): Failure = failTrue / (failTrue + passTrue),
 * Context = failObserved / (failObserved + passObserved), Increase = Failure - Context.
 */
export const PredicateSchema = z.object({
  /** "PATCH /api/cart/{cartId}/items/{id}": bound vars by name, other id-like segments as {id}. */
  stepRoute: z.string(),
  /** JSON Pointer into the request body: "/qty". */
  pointer: z.string(),
  op: z.enum(['==0', '<0', '>0', 'empty', 'nonempty']),
  /** Failing and passing runs where the predicate was true. */
  failTrue: z.number().int().nonnegative(),
  passTrue: z.number().int().nonnegative(),
  /** Failing and passing runs that sent a value at `pointer` on this route at all. */
  failObserved: z.number().int().nonnegative(),
  passObserved: z.number().int().nonnegative(),
  increase: z.number(),
  /** Harmonic mean of Increase and log(failTrue) / log(failing runs). */
  importance: z.number(),
});

/**
 * pinpoint.config.json at the project root: how to start the app under test and check a patch.
 * Commands are arguments to `node` (process.execPath) and run in the project (or worktree) root.
 */
export const ProjectConfigSchema = z.object({
  app: z.object({
    /** e.g. ["--import", "tsx", "src/main.ts", "--test-mode", "--port", "0"]; "{tmp}" is a scratch dir. */
    command: z.array(z.string()).min(1),
    /** A regex matched against each stdout line; its first group is the app's base URL. */
    ready: z.string(),
    startTimeoutMs: z.number().int().positive().optional(),
  }),
  /** Gate 1's type check, e.g. ["node_modules/typescript/bin/tsc", "--noEmit", "-p", "tsconfig.json"]. */
  typecheck: z.array(z.string()).min(1).optional(),
  /** Gate 5's test command; exit code 0 means pass. */
  tests: z.array(z.string()).min(1).optional(),
});

export type HttpMethod = z.infer<typeof HttpMethodSchema>;
export type HttpStep = z.infer<typeof HttpStepSchema>;
export type UiStep = z.infer<typeof UiStepSchema>;
export type Step = z.infer<typeof StepSchema>;
export type FailureSignature = z.infer<typeof FailureSignatureSchema>;
export type Trace = z.infer<typeof TraceSchema>;
export type Verdict = z.infer<typeof VerdictSchema>;
export type RunRecord = z.infer<typeof RunRecordSchema>;
export type LineHits = z.infer<typeof LineHitsSchema>;
export type SpectrumRow = z.infer<typeof SpectrumRowSchema>;
export type RankedLine = z.infer<typeof RankedLineSchema>;
export type Finding = z.infer<typeof FindingSchema>;
export type Isolation = z.infer<typeof IsolationSchema>;
export type MinimalRecipe = z.infer<typeof MinimalRecipeSchema>;
export type CaseStatus = z.infer<typeof CaseStatusSchema>;
export type CaseFile = z.infer<typeof CaseFileSchema>;
export type Patch = z.infer<typeof PatchSchema>;
export type GateResult = z.infer<typeof GateResultSchema>;
export type GateReport = z.infer<typeof GateReportSchema>;
export type ProjectConfig = z.infer<typeof ProjectConfigSchema>;
export type BisectResult = z.infer<typeof BisectResultSchema>;
export type CrashSite = z.infer<typeof CrashSiteSchema>;
export type Predicate = z.infer<typeof PredicateSchema>;

/** Validates untrusted input as a Trace; throws on anything that does not match schema v1. */
export function parseTrace(input: unknown): Trace {
  return TraceSchema.parse(input);
}
