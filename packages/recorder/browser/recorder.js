// Pinpoint browser recorder. The recorder middleware serves it in test mode only, and the demo
// injects it ahead of the app's own scripts. It records page loads (goto), clicks on [data-testid]
// elements (click) and input changes (fill) as UI steps, and tags the app's same-origin fetch calls
// with the session id, so one trace holds the session's UI and HTTP steps in time order.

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

window.fetch = async (input, init) => {
  if (!isSameOrigin(input)) return originalFetch(input, init);
  await pending; // the server sees each UI step before the requests it causes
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
