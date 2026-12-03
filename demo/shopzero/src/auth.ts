import { HttpError } from './errors';

export const DEMO_EMAIL = 'demo@shopzero.test';
export const DEMO_PASSWORD = 'shopzero-demo-42';

type User = { userId: string; email: string; password: string };

const USERS: readonly User[] = [{ userId: 'u1', email: DEMO_EMAIL, password: DEMO_PASSWORD }];

/** Checks an email and password; answers the user id, or 400 BAD_EMAIL / 401 BAD_CREDENTIALS. */
export function login(
  email: unknown,
  password: unknown,
  opts: { fixed: boolean },
): {
  userId: string;
} {
  const pattern = opts.fixed
    ? /^[a-zA-Z0-9_.-]+@([a-zA-Z0-9-]+[.])+[a-zA-Z]{2,}$/
    : /^([a-zA-Z0-9_.-]+)+@([a-zA-Z0-9-]+[.])+[a-zA-Z]{2,}$/;
  if (typeof email !== 'string' || !pattern.test(email)) throw new HttpError(400, 'BAD_EMAIL');
  const user = USERS.find((candidate) => candidate.email === email.toLowerCase());
  if (user === undefined || user.password !== password) {
    throw new HttpError(401, 'BAD_CREDENTIALS');
  }
  return { userId: user.userId };
}
