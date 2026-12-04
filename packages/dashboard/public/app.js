// Pinpoint dashboard: a case list and a case view, from the read-only JSON API. Everything from a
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

function suspects(detail) {
  const ranked = detail.ranked ?? [];
  if (ranked.length === 0) return null;
  return h(
    'section',
    { 'aria-labelledby': 'suspects-title' },
    h('h2', { id: 'suspects-title' }, 'Suspect lines'),
    h(
      'p',
      { class: 'lead' },
      'Most suspicious first, from the replays’ line coverage and the crash stack.',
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
          h('th', { class: 'num' }, 'Rank'),
          h('th', {}, 'Line'),
          h('th', { class: 'num' }, 'Score'),
          h('th', {}, 'Why'),
        ),
      ),
      h(
        'tbody',
        {},
        ...ranked
          .slice(0, 10)
          .map((line, i) =>
            h(
              'tr',
              { 'data-testid': 'suspect' },
              h('td', { class: 'num' }, String(i + 1)),
              h(
                'td',
                {},
                h('code', {}, `${line.file}:${line.line}`),
                line.fn ? ` in ${line.fn}` : '',
              ),
              h('td', { class: 'num' }, line.score.toFixed(3)),
              h(
                'td',
                {},
                h('ul', { class: 'reasons' }, ...line.reasons.map((r) => h('li', {}, r))),
              ),
            ),
          ),
      ),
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

function showHome() {
  stopCurrent();
  markCurrent(undefined);
  viewEl.replaceChildren(
    cases.length === 0
      ? h(
          'p',
          { class: 'empty' },
          'No cases yet. Run your app in test mode with the Pinpoint recorder, reproduce the failure, and it appears here.',
        )
      : h(
          'p',
          { class: 'empty' },
          `${cases.length} case${cases.length === 1 ? '' : 's'}. Pick one to see how it was shrunk and where it points.`,
        ),
  );
}

async function route() {
  const match = /^#\/cases\/(.+)$/.exec(location.hash);
  if (match) await showCase(decodeURIComponent(match[1]));
  else if (cases.length) await showCase(cases[0].id);
  else showHome();
}

addEventListener('hashchange', route);
await loadList().catch(() => {
  listEl.replaceChildren(h('li', { class: 'empty' }, 'Could not read the cases folder.'));
});
await route();
