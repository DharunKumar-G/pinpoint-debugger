import { HttpError } from './errors';

export const DEMO_EMAIL = 'demo@shopzero.test';
export const DEMO_PASSWORD = 'shopzero-demo-42';
export const BUYER_EMAIL = 'buyer@shopzero.test';
export const BUYER_PASSWORD = 'shopzero-buyer-7';

type User = { userId: string; email: string; password: string };

const USERS: readonly User[] = [
  { userId: 'u1', email: DEMO_EMAIL, password: DEMO_PASSWORD },
  { userId: 'u2', email: BUYER_EMAIL, password: BUYER_PASSWORD },
];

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

/** The user with this email (any case), if there is one. */
export function userByEmail(email: string): { userId: string } | undefined {
  const user = USERS.find((candidate) => candidate.email === email.toLowerCase());
  return user === undefined ? undefined : { userId: user.userId };
}
