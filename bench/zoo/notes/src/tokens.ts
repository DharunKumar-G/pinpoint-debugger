// Compact HS256 JSON Web Tokens (header.payload.signature, base64url), enough for this app.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type Claims = { sub: string; iat: number };

const HEADER = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));

export const jwt = {
  sign(claims: Claims, secret: string): string {
    const body = `${HEADER}.${base64url(JSON.stringify(claims))}`;
    return `${body}.${signature(body, secret)}`;
  },
  verify(token: string, secret: string): Claims | undefined {
    const [header, payload, sig] = token.split('.');
    if (header !== HEADER || payload === undefined || sig === undefined) return undefined;
    const expected = Buffer.from(signature(`${header}.${payload}`, secret));
    const given = Buffer.from(sig);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Claims;
  },
};

/** The signing secret from NOTES_JWT_SECRET, or one made for this process. */
export const configuredSecret = (() => {
  const secret = process.env.NOTES_JWT_SECRET ?? randomBytes(32).toString('hex');
  return () => secret;
})();

export function issueToken(claims: Claims, fixed: boolean): string {
  if (fixed) return jwt.sign(claims, configuredSecret());
  return jwt.sign(claims, 'notes-dev-secret');
}

export function readToken(token: string, fixed: boolean): Claims | undefined {
  if (fixed) return jwt.verify(token, configuredSecret());
  return jwt.verify(token, 'notes-dev-secret');
}

/** A link token that lets anyone holding it read one note. */
export function newShareToken(fixed: boolean): string {
  if (fixed) return randomBytes(16).toString('hex');
  const shareToken = Math.random().toString(36).slice(2, 12);
  return shareToken;
}

function signature(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('base64url');
}

function base64url(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url');
}
