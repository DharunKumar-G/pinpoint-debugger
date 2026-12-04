// Pinpoint dashboard: case list, case view and project checks, from the read-only JSON API. Everything from a
// case is set as text (never as HTML), since traces hold whatever the app under test sent.

const listEl = document.getElementById('case-list');
const viewEl = document.getElementById('view');
const STEP_MS = 650;
let stopCurrent = () => {};

/** Creates an element with attributes and children (strings become text nodes). */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'style') el.style.cssText = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

async function getJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return res.json();
}

function stepLabel(step) {
  if (step.kind === 'http') return `${step.method} ${step.path}`;
  const target = step.target ?? step.value ?? '';
  return `${step.action} ${target}${step.action === 'fill' ? ` = ${step.value ?? ''}` : ''}`;
}

function failureLine(signature) {
  return signature?.message ?? 'No failure signature';
}

// Case list ------------------------------------------------------------------------------------

let cases = [];
let selectedId;
const search = document.getElementById('case-search');
const libraryToggle = document.getElementById('library-toggle');
function toggleLibrary(open) {
  libraryToggle.setAttribute('aria-expanded', String(open));
  libraryToggle.textContent = open ? 'Close library' : 'Browse cases';
}
libraryToggle.addEventListener('click', () => {
  const open = libraryToggle.getAttribute('aria-expanded') !== 'true';
  toggleLibrary(open);
  if (open) search.focus();
});
listEl.addEventListener('click', (event) => {
  if (event.target.closest('a')) toggleLibrary(false);
});
const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

async function loadList() {
  cases = await getJson('/api/cases');
  renderList();
}

function renderList() {
  const query = search.value.trim().toLowerCase();
  const matches = cases.filter((c) =>
    [c.id, c.sessionId, c.status, c.signature?.route, c.signature?.type, c.signature?.message]
      .join(' ')
      .toLowerCase()
      .includes(query),
  );
  document.getElementById('case-count').textContent = query
    ? `${matches.length} / ${cases.length}`
    : String(cases.length);
  listEl.replaceChildren(
    ...matches.map((c) =>
      h(
        'li',
        {},
        h(
          'a',
          {
            href: `#/cases/${encodeURIComponent(c.id)}`,
            'data-testid': 'case-link',
            'data-case': c.id,
          },
          h(
            'span',
            { class: 'case-meta' },
            h('span', { class: 'case-status' }, c.status),
            dateFormat.format(new Date(c.createdAt)),
          ),
          h(
            'span',
            { class: 'what' },
            `${c.signature?.type ?? 'Failure'}: ${failureLine(c.signature)}`,
          ),
          h('span', { class: 'where' }, c.signature?.route ?? c.sessionId),
        ),
      ),
    ),
  );
  if (query && !matches.length) listEl.append(h('li', { class: 'no-match' }, 'No matching cases'));
  markCurrent(selectedId);
}
search.addEventListener('input', renderList);

function markCurrent(id) {
  selectedId = id;
  for (const link of listEl.querySelectorAll('a')) {
    if (link.dataset.case === id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

// Case view ------------------------------------------------------------------------------------

function header(detail) {
  const sig = detail.case.signature ?? detail.trace.failure;
  const from = detail.trace.steps.length;
  const to = detail.minimal?.steps.length;
  return h(
    'header',
    { class: 'failure' },
    h(
      'p',
      { class: 'failure-type' },
      h('span', { class: 'type-pill' }, sig?.type ?? sig?.kind ?? 'Failure'),
      h('code', {}, sig?.route ?? detail.trace.app.name),
    ),
    h('h1', { 'data-testid': 'failure-message' }, failureLine(sig)),
    h(
      'dl',
      { class: 'facts' },
      h('div', {}, h('dt', {}, 'Recorded steps'), h('dd', {}, from)),
      h('div', {}, h('dt', {}, 'Minimal steps'), h('dd', {}, to ?? '—')),
      h('div', {}, h('dt', {}, 'Replays'), h('dd', {}, detail.runs.length)),
    ),
    h(
      'p',
      { class: 'case-identity' },
      h('strong', {}, detail.case.status),
      h('code', {}, detail.case.id),
    ),
    sig?.frames?.[0]
      ? h('p', { class: 'crash-site' }, 'Crash frame ', h('code', {}, sig.frames[0]))
      : null,
  );
}

/** The shrink, replayed: each run is a lane of the recorded steps, kept or dropped. */
function gel(detail) {
  const steps = detail.trace.steps;
  const runs = detail.runs;
  if (runs.length === 0) {
    return h(
      'section',
      { 'aria-labelledby': 'gel-title' },
      h('h2', { id: 'gel-title' }, 'Shrinking'),
      h(
        'p',
        { class: 'lead' },
        'Not shrunk yet. Run pinpoint shrink on this case to see each replay here.',
      ),
    );
  }
  const minimal = new Set(detail.minimal?.stepIds ?? []);
  const lane = (label, kept, attrs) =>
    h(
      'div',
      { class: 'lane', style: `--steps:${steps.length}`, ...attrs },
      h('span', { class: 'lane-label' }, label),
      ...steps.map((step) =>
        h('span', {
          class: `cell${kept.has(step.id) ? ' kept' : ''}`,
          title: `${step.id} ${stepLabel(step)}${kept.has(step.id) ? '' : ' (dropped)'}`,
        }),
      ),
    );
  const lanes = runs.map((run) =>
    lane(`${run.id} ${run.verdict.toLowerCase()}`, new Set(run.stepIds), {
      'data-testid': 'run-strip',
      'data-run': run.id,
      'data-verdict': run.verdict,
    }),
  );
  const lanesEl = h(
    'div',
    { class: 'lanes', role: 'list', 'aria-label': 'Replays in order' },
    ...lanes,
  );
  if (minimal.size > 0) lanesEl.append(lane('recipe', minimal, { class: 'lane recipe-lane' }));
  for (const el of lanes) el.setAttribute('role', 'listitem');

  const now = h('span', { class: 'now', 'aria-live': 'polite' });
  const play = h('button', { type: 'button', 'data-testid': 'shrink-play' }, 'Play');
  const step = h('button', { type: 'button', 'data-testid': 'shrink-step' }, 'Next replay');
  let index = 0;
  let timer;

  function show(i) {
    index = i;
    lanes.forEach((el, n) => {
      if (n === i) el.setAttribute('aria-current', 'step');
      else el.removeAttribute('aria-current');
    });
    const run = runs[i];
    now.textContent = `Replay ${i + 1} of ${runs.length}: ${run.verdict}, ${run.stepIds.length} of ${steps.length} steps${run.reason ? ` (${run.reason})` : ''}`;
    lanes[i].scrollIntoView({ block: 'nearest' });
  }
  function pause() {
    clearInterval(timer);
    timer = undefined;
    play.textContent = 'Play';
  }
  play.addEventListener('click', () => {
    if (timer !== undefined) return pause();
    if (index >= runs.length - 1) show(0);
    play.textContent = 'Pause';
    timer = setInterval(() => {
      if (index >= runs.length - 1) return pause();
      show(index + 1);
    }, STEP_MS);
  });
  step.addEventListener('click', () => {
    pause();
    show(Math.min(index + 1, runs.length - 1));
  });
  stopCurrent = pause;
  show(0);

  const legend = h(
    'ul',
    { class: 'legend' },
    h('li', { style: '--swatch: var(--fail)' }, 'kept, still fails'),
    h('li', { style: '--swatch: var(--pass)' }, 'kept, passes'),
    h('li', { style: '--swatch: var(--unresolved)' }, 'kept, failed differently or could not run'),
    h('li', { style: '--swatch: transparent' }, 'dropped'),
    minimal.size > 0 ? h('li', { style: '--swatch: var(--ink)' }, 'minimal recipe') : null,
  );
  return h(
    'section',
    { 'aria-labelledby': 'gel-title' },
    h('h2', { id: 'gel-title' }, 'Shrinking'),
    h(
      'p',
      { class: 'lead' },
      `${runs.length} replays took ${steps.length} recorded steps down to ${minimal.size || '?'}. Each row is one replay; each square is one step.`,
    ),
    h(
      'div',
      { class: 'gel' },
      lanesEl,
      h('div', { class: 'gel-controls' }, play, step, now),
      legend,
    ),
  );
}

function recipe(detail) {
  if (!detail.minimal) return null;
  const retained = new Set(detail.minimal.stepIds);
  return h(
    'section',
    { 'aria-labelledby': 'recipe-title' },
    h('h2', { id: 'recipe-title' }, 'Minimal recipe'),
    h(
      'p',
      { class: 'lead' },
      `${retained.size} of ${detail.trace.steps.length} recorded steps reproduce this failure.`,
    ),
    h(
      'div',
      { class: 'trace-strip', 'aria-hidden': 'true' },
      ...detail.trace.steps.map((step) =>
        h('span', {
          class: retained.has(step.id) ? 'retained' : 'removed',
          title: stepLabel(step),
        }),
      ),
    ),
    h(
      'ol',
      { class: 'recipe' },
      ...detail.minimal.steps.map((step) =>
        h(
          'li',
          {},
          step.kind === 'http' ? h('span', { class: 'method' }, step.method) : null,
          h('code', {}, step.kind === 'http' ? step.path : stepLabel(step)),
        ),
      ),
    ),
  );
}

/** Lines shown per tie group before the rest fold away. */
const TIE_SHOWN = 3;

/** Consecutive ranked lines with the same score and the same reasons, which Pinpoint cannot order. */
function tieGroups(ranked) {
  const groups = [];
  ranked.forEach((line, i) => {
    const key = `${line.score.toFixed(6)}|${line.reasons.join('|')}`;
    const last = groups.at(-1);
    if (last && last.key === key) last.lines.push(line);
    else groups.push({ key, first: i + 1, lines: [line] });
  });
  return groups;
}

function suspectLine(line, code) {
  const text = code[`${line.file}:${line.line}`];
  return h(
    'div',
    { class: 'suspect', 'data-testid': 'suspect' },
    h(
      'p',
      { class: 'suspect-where' },
      h('code', {}, `${line.file}:${line.line}`),
      line.fn ? h('span', { class: 'fn' }, ` in ${line.fn}`) : '',
    ),
    text === undefined
      ? null
      : h('pre', { class: 'src', 'data-testid': 'suspect-code' }, text.trim()),
  );
}

function suspects(detail) {
  const ranked = (detail.ranked ?? []).slice(0, 10);
  if (ranked.length === 0) return null;
  const code = detail.code ?? {};
  return h(
    'section',
    { 'aria-labelledby': 'suspects-title' },
    h('h2', { id: 'suspects-title' }, 'Suspect lines'),
    h(
      'p',
      { class: 'lead' },
      'Most suspicious first, from the replays’ line coverage and the crash stack. Lines with the same score and the same evidence are tied: Pinpoint cannot tell them apart.',
    ),
    h(
      'ol',
      { class: 'suspects' },
      ...tieGroups(ranked).map((group) => {
        const last = group.first + group.lines.length - 1;
        const tied = group.lines.length > 1;
        const shown = group.lines.slice(0, TIE_SHOWN);
        const folded = group.lines.slice(TIE_SHOWN);
        return h(
          'li',
          { class: `suspect-group${group.first === 1 ? ' top' : ''}` },
          h(
            'div',
            { class: 'rank' },
            h('span', { class: 'rank-no' }, tied ? `${group.first}–${last}` : String(group.first)),
            h('span', { class: 'score' }, `score ${group.lines[0].score.toFixed(3)}`),
            tied ? h('span', { class: 'tie' }, `${group.lines.length} lines tied`) : null,
          ),
          h(
            'div',
            { class: 'evidence' },
            ...shown.map((line) => suspectLine(line, code)),
            folded.length
              ? h(
                  'details',
                  { class: 'more' },
                  h(
                    'summary',
                    {},
                    `Show ${folded.length} more tied line${folded.length === 1 ? '' : 's'}`,
                  ),
                  ...folded.map((line) => suspectLine(line, code)),
                )
              : null,
            h('ul', { class: 'reasons' }, ...group.lines[0].reasons.map((r) => h('li', {}, r))),
          ),
        );
      }),
    ),
  );
}

const OP_TEXT = {
  '==0': 'is 0',
  '<0': 'is below 0',
  '>0': 'is above 0',
  empty: 'is empty',
  nonempty: 'is not empty',
};

function values(detail) {
  const predicates = detail.predicates ?? [];
  if (predicates.length === 0) return null;
  return h(
    'section',
    { 'aria-labelledby': 'values-title' },
    h('h2', { id: 'values-title' }, 'Values at the failure'),
    h(
      'p',
      { class: 'lead' },
      'Inputs that were true more often in failing replays than passing ones.',
    ),
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          h('th', {}, 'Input'),
          h('th', { class: 'num' }, 'Failing'),
          h('th', { class: 'num' }, 'Passing'),
          h('th', { class: 'num' }, 'Increase'),
        ),
      ),
      h(
        'tbody',
        {},
        ...predicates
          .slice(0, 8)
          .map((p) =>
            h(
              'tr',
              {},
              h(
                'td',
                {},
                h('code', {}, p.pointer),
                ` ${OP_TEXT[p.op] ?? p.op} on `,
                h('code', {}, p.stepRoute),
              ),
              h('td', { class: 'num' }, `${p.failTrue}/${p.failObserved}`),
              h('td', { class: 'num' }, `${p.passTrue}/${p.passObserved}`),
              h('td', { class: 'num' }, p.increase.toFixed(2)),
            ),
          ),
      ),
    ),
  );
}

/** A unified diff, line by line, each marked as file header, hunk, added, removed or context. */
function diffView(diff) {
  const lines = diff.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const kind = (line) =>
    line.startsWith('+++') || line.startsWith('---')
      ? 'file'
      : line.startsWith('@@')
        ? 'hunk'
        : line.startsWith('+')
          ? 'add'
          : line.startsWith('-')
            ? 'del'
            : 'ctx';
  return h(
    'pre',
    { class: 'diff', 'data-testid': 'patch-diff' },
    ...lines.map((line) => h('span', { class: kind(line) }, `${line}\n`)),
  );
}

function fixes(detail) {
  if (detail.patches.length === 0) return null;
  return h(
    'section',
    { 'aria-labelledby': 'fixes-title' },
    h('h2', { id: 'fixes-title' }, 'Fixes and their checks'),
    h('p', { class: 'lead' }, 'Only a fix that passes all eight checks is offered for applying.'),
    ...detail.patches.map(({ patch, report }) =>
      h(
        'div',
        { class: 'patch' },
        h(
          'h3',
          {},
          `${patch.id} (${patch.origin}${patch.round === undefined ? '' : `, round ${patch.round}`}): ${report ? (report.allGreen ? 'all checks pass' : 'some checks fail') : 'not checked'}`,
        ),
        report
          ? h(
              'ul',
              { class: 'gates', 'data-testid': 'gates' },
              ...report.results.map((r) =>
                h(
                  'li',
                  { class: r.pass ? 'pass' : 'fail' },
                  h('span', { class: 'mark', 'aria-hidden': 'true' }, r.pass ? '✓' : '✗'),
                  `${r.gate}. ${r.name}`,
                  h('span', { class: 'visually-hidden' }, r.pass ? ' (passed)' : ' (failed)'),
                  r.detail ? h('span', { class: 'detail' }, r.detail) : null,
                ),
              ),
            )
          : null,
        patch.diff
          ? report?.allGreen
            ? h('div', { class: 'patch-body' }, h('h4', {}, 'The change'), diffView(patch.diff))
            : h(
                'details',
                { class: 'patch-body' },
                h('summary', {}, 'Show the change'),
                diffView(patch.diff),
              )
          : null,
      ),
    ),
  );
}

function replay(detail) {
  const frame = h('div', { class: 'replay-frame', 'data-testid': 'replay' });
  const section = h(
    'section',
    { 'aria-labelledby': 'replay-title' },
    h('h2', { id: 'replay-title' }, 'Session replay'),
    frame,
  );
  if (!detail.rrweb || !window.rrweb) {
    frame.append(
      h(
        'p',
        { class: 'empty' },
        'No recording for this case. UI sessions recorded in test mode keep one; API-only sessions have none.',
      ),
    );
    return section;
  }
  const play = h('button', { type: 'button' }, 'Play');
  const slider = h('input', {
    type: 'range',
    min: '0',
    max: '0',
    value: '0',
    'aria-label': 'Replay position',
  });
  const clock = h('span', { class: 'now' }, '0.0 s');
  section.append(h('div', { class: 'replay-controls' }, play, slider, clock));
  getJson(`/api/cases/${encodeURIComponent(detail.case.id)}/rrweb`).then(({ events }) => {
    const replayer = new window.rrweb.Replayer(events, { root: frame, mouseTail: false });
    const total = replayer.getMetaData().totalTime;
    slider.max = String(total);
    let playing = false;
    let raf;
    const tick = () => {
      const t = Math.min(replayer.getCurrentTime(), total);
      slider.value = String(t);
      clock.textContent = `${(t / 1000).toFixed(1)} s`;
      if (playing && t < total) raf = requestAnimationFrame(tick);
      else stop();
    };
    const stop = () => {
      playing = false;
      play.textContent = 'Play';
      cancelAnimationFrame(raf);
      replayer.pause();
    };
    play.addEventListener('click', () => {
      if (playing) return stop();
      const from = Number(slider.value) >= total ? 0 : Number(slider.value);
      playing = true;
      play.textContent = 'Pause';
      replayer.play(from);
      raf = requestAnimationFrame(tick);
    });
    slider.addEventListener('input', () => {
      stop();
      replayer.pause(Number(slider.value));
      clock.textContent = `${(Number(slider.value) / 1000).toFixed(1)} s`;
    });
    replayer.pause(0);
  });
  return section;
}

async function showCase(id) {
  stopCurrent();
  markCurrent(id);
  let detail;
  try {
    detail = await getJson(`/api/cases/${encodeURIComponent(id)}`);
  } catch {
    if (selectedId !== id) return;
    viewEl.replaceChildren(
      h('p', { class: 'empty' }, `There is no case ${id} in this project. Pick one from the list.`),
    );
    return;
  }
  if (selectedId !== id) return;
  const sections = [
    recipe(detail) ?? '',
    suspects(detail) ?? '',
    gel(detail),
    values(detail) ?? '',
    fixes(detail) ?? '',
    replay(detail),
  ].filter(Boolean);
  const jumps = h(
    'nav',
    { class: 'evidence-nav', 'aria-label': 'Case evidence' },
    ...sections.map((section) => {
      const title = section.querySelector('h2');
      return h(
        'button',
        {
          type: 'button',
          onclick: () => {
            title.tabIndex = -1;
            title.focus({ preventScroll: true });
            section.scrollIntoView({ block: 'start' });
          },
        },
        title.textContent,
      );
    }),
  );
  viewEl.replaceChildren(header(detail), jumps, ...sections);
  viewEl.focus({ preventScroll: true });
}

// Project checks -------------------------------------------------------------------------------

const checksLink = document.getElementById('checks-link');
function markChecks(on) {
  if (on) checksLink.setAttribute('aria-current', 'page');
  else checksLink.removeAttribute('aria-current');
}

const SEVERITIES = ['high', 'medium', 'low'];
const SEVERITY_TEXT = { high: 'High', medium: 'Medium', low: 'Low' };
const GUARD_TEXT = {
  package: 'package',
  api: 'API',
  redos: 'slow regex',
  crypto: 'crypto',
  secret: 'secret',
};

function findingCard(finding, snippet) {
  return h(
    'article',
    { class: `finding sev-${finding.severity}`, 'data-testid': 'finding' },
    h(
      'p',
      { class: 'finding-head' },
      h('span', { class: 'sev-pill' }, SEVERITY_TEXT[finding.severity] ?? finding.severity),
      h('span', { class: 'guard-name' }, GUARD_TEXT[finding.guard] ?? finding.guard),
      h('code', {}, `${finding.file}:${finding.line}`),
    ),
    h('p', { class: 'finding-message' }, finding.message),
    snippet
      ? h(
          'pre',
          { class: 'snippet' },
          ...snippet.lines.map((text, i) => {
            const no = snippet.start + i;
            return h(
              'span',
              { class: no === finding.line ? 'hit' : 'near' },
              h('span', { class: 'no', 'aria-hidden': 'true' }, String(no).padStart(4)),
              ` ${text}\n`,
            );
          }),
        )
      : finding.guard === 'secret'
        ? h('p', { class: 'withheld' }, 'Code not shown: it holds the secret.')
        : null,
  );
}

async function showChecks() {
  stopCurrent();
  markCurrent(undefined);
  markChecks(true);
  let report;
  try {
    report = await getJson('/api/checks');
  } catch {
    viewEl.replaceChildren(
      h('header', { class: 'failure' }, h('h1', {}, 'Project checks')),
      h(
        'p',
        { class: 'empty' },
        'No checks yet. Run ',
        h('code', {}, 'pinpoint guard src'),
        ' in this project, then reload this page.',
      ),
    );
    return;
  }
  if (location.hash !== '#/checks') return;
  const counts = Object.fromEntries(
    SEVERITIES.map((s) => [s, report.findings.filter((f) => f.severity === s).length]),
  );
  const sections = SEVERITIES.filter((s) => counts[s] > 0).map((s) =>
    h(
      'section',
      { 'aria-labelledby': `sev-${s}-title` },
      h('h2', { id: `sev-${s}-title` }, `${SEVERITY_TEXT[s]} (${counts[s]})`),
      ...report.findings
        .filter((f) => f.severity === s)
        .map((f) => findingCard(f, report.snippets[f.id])),
    ),
  );
  viewEl.replaceChildren(
    h(
      'header',
      { class: 'failure' },
      h('p', { class: 'failure-type' }, h('span', { class: 'type-pill checks' }, 'Guards')),
      h('h1', {}, 'Project checks'),
      h(
        'p',
        { class: 'lead' },
        `Mistakes AI-written code often makes, found by `,
        h('code', {}, `pinpoint guard ${report.paths.join(' ')}`),
        ` (${report.guards.map((g) => GUARD_TEXT[g] ?? g).join(', ')}). Run it again to refresh.`,
      ),
      h(
        'dl',
        { class: 'facts' },
        ...SEVERITIES.map((s) =>
          h('div', {}, h('dt', {}, SEVERITY_TEXT[s]), h('dd', {}, counts[s])),
        ),
      ),
    ),
    ...(sections.length
      ? sections
      : [h('p', { class: 'empty' }, 'No findings: every check passed on these files.')]),
  );
  viewEl.focus({ preventScroll: true });
}

function showHome() {
  stopCurrent();
  markCurrent(undefined);
  viewEl.replaceChildren(
    cases.length === 0
      ? h(
          'p',
          { class: 'empty' },
          'No cases yet. Run your app in test mode with the Pinpoint recorder, reproduce the failure, and it appears here. To check the code itself, run “pinpoint guard src” and open Project checks.',
        )
      : h(
          'p',
          { class: 'empty' },
          `${cases.length} case${cases.length === 1 ? '' : 's'}. Pick one to see how it was shrunk and where it points.`,
        ),
  );
}

async function route() {
  if (location.hash === '#/checks') return showChecks();
  markChecks(false);
  const match = /^#\/cases\/(.+)$/.exec(location.hash);
  if (match) await showCase(decodeURIComponent(match[1]));
  else if (cases.length) await showCase(cases[0].id);
  else {
    // A project with no recorded failures yet: its guard checks are the useful page.
    const hasChecks = await fetch('/api/checks').then(
      (res) => res.ok,
      () => false,
    );
    if (hasChecks) location.replace('#/checks');
    else showHome();
  }
}

addEventListener('hashchange', route);
await loadList().catch(() => {
  listEl.replaceChildren(h('li', { class: 'empty' }, 'Could not read the cases folder.'));
});
await route();
