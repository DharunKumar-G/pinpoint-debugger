// Pinpoint browser recorder. The recorder middleware serves it in test mode only, and the demo
// injects it ahead of the app's own scripts. It records page loads (goto), clicks on [data-testid]
// elements (click) and input changes (fill) as UI steps, and tags the app's same-origin fetch calls
// with the session id, so one trace holds the session's UI and HTTP steps in time order. It also
// runs rrweb (served at /__pinpoint/rrweb.js) for a visual replay in the dashboard: password inputs
// are masked, and the server drops any event that still carries a typed secret.

const SESSION_PARAM = 'pinpointSession';
const originalFetch = window.fetch.bind(window);

function readSession() {
  const fromQuery = new URLSearchParams(location.search).get(SESSION_PARAM);
  try {
    if (fromQuery) localStorage.setItem(SESSION_PARAM, fromQuery);
    return fromQuery || localStorage.getItem(SESSION_PARAM) || 'default';
  } catch {
    return fromQuery || 'default'; // storage can be blocked; the query parameter still works
  }
}

const session = readSession();
let pending = Promise.resolve();
let lastStep;

function record(step) {
  const repeat =
    lastStep?.action === 'fill' &&
    step.action === 'fill' &&
    lastStep.target === step.target &&
    lastStep.value === step.value;
  // A script-dispatched change is followed by the browser's own change on blur: record it once.
  if (repeat) return;
  lastStep = step;
  const sent = originalFetch('/__pinpoint/ui-events', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-pinpoint-session': session },
    body: JSON.stringify(step),
    keepalive: true,
  }).then(
    () => undefined,
    () => undefined, // recording must never break the app
  );
  pending = pending.then(() => sent);
}

function isSameOrigin(input) {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  return url.origin === location.origin;
}

// rrweb: events are buffered and posted in batches, always before the app's next request, so a
// case saved when that request fails already holds what led up to it.
let rrwebBuffer = [];
let rrwebSent = Promise.resolve();

function flushRrweb() {
  if (rrwebBuffer.length === 0) return rrwebSent;
  const events = rrwebBuffer;
  rrwebBuffer = [];
  const body = JSON.stringify({ events });
  const sent = originalFetch('/__pinpoint/rrweb-events', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-pinpoint-session': session },
    body,
    keepalive: body.length < 60_000, // the browser's keepalive budget is 64 KiB
  }).then(
    () => undefined,
    () => undefined,
  );
  rrwebSent = rrwebSent.then(() => sent);
  return rrwebSent;
}

function startRrweb() {
  const script = document.createElement('script');
  script.src = '/__pinpoint/rrweb.js';
  script.onload = () => {
    window.rrweb?.record({
      emit(event) {
        rrwebBuffer.push(event);
      },
      maskAllInputs: false,
      maskInputOptions: { password: true },
    });
    setInterval(flushRrweb, 1000);
    addEventListener('pagehide', () => {
      flushRrweb();
    });
  };
  document.head.append(script);
}

startRrweb();

window.fetch = async (input, init) => {
  if (!isSameOrigin(input)) return originalFetch(input, init);
  await pending; // the server sees each UI step before the requests it causes
  await flushRrweb();
  const headers = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  headers.set('x-pinpoint-session', session);
  return originalFetch(input, { ...init, headers });
};

document.addEventListener(
  'click',
  (event) => {
    const element = event.target instanceof Element ? event.target.closest('[data-testid]') : null;
    if (!element || element.matches('input, textarea, select')) return; // typing is recorded as fill
    record({ action: 'click', target: `testid=${element.getAttribute('data-testid')}` });
  },
  true,
);

document.addEventListener(
  'change',
  (event) => {
    const field = event.target;
    const isField =
      field instanceof HTMLInputElement ||
      field instanceof HTMLTextAreaElement ||
      field instanceof HTMLSelectElement;
    const id = isField ? field.getAttribute('data-testid') : null;
    if (!id) return;
    record({ action: 'fill', target: `testid=${id}`, value: field.value });
  },
  true,
);

record({ action: 'goto', value: location.pathname });
