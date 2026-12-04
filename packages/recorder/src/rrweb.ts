import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { isSecretKey, type Step } from '@pinpoint/core';

/** rrweb's self-contained browser bundle (sets `window.rrweb`) and its player stylesheet. */
export function rrwebAssets(): { script: string; css: string } {
  const dist = dirname(createRequire(import.meta.url).resolve('rrweb'));
  return { script: join(dist, 'rrweb.umd.min.cjs'), css: join(dist, 'style.css') };
}

/**
 * The values typed into secret fields during a session: string values of secret-looking keys in
 * request bodies (the login form's `password`) and fills of secret-looking fields.
 */
export function secretValues(steps: readonly Step[]): Set<string> {
  const found = new Set<string>();
  const walk = (value: unknown, key: string | undefined) => {
    if (typeof value === 'string') {
      if (key !== undefined && isSecretKey(key) && value.length > 0) found.add(value);
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, key);
    } else if (value !== null && typeof value === 'object') {
      for (const [inner, child] of Object.entries(value)) walk(child, inner);
    }
  };
  for (const step of steps) {
    if (step.kind === 'http') walk(step.body, undefined);
    else if (step.action === 'fill' && step.target !== undefined && isSecretKey(step.target)) {
      walk(step.value, step.target);
    }
  }
  return found;
}

/**
 * rrweb events without any event that carries a secret value. rrweb already masks password
 * inputs (`maskInputOptions.password`); this is the second line, in case a page copies a typed
 * password into the DOM or a non-password field.
 */
export function withoutSecrets(
  events: readonly unknown[],
  secrets: ReadonlySet<string>,
): unknown[] {
  if (secrets.size === 0) return [...events];
  return events.filter((event) => {
    const text = JSON.stringify(event);
    for (const secret of secrets) if (text.includes(secret)) return false;
    return true;
  });
}
