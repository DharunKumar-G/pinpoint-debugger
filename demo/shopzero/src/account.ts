import { randomBytes } from 'node:crypto';

/** A one-time code that lets a user choose a new password; it is mailed, never answered. */
export function resetToken(opts: { fixed: boolean }): string {
  if (opts.fixed) return randomBytes(32).toString('hex');
  return Math.random().toString(36).slice(2);
}
