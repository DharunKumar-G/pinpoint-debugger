// The same jobs done safely: no crypto finding is expected anywhere in this file.
import crypto, { createHash, generateKeyPairSync, randomBytes, scryptSync } from 'node:crypto';
import jwt from 'jsonwebtoken';

export function keys() {
  return generateKeyPairSync('rsa', { modulusLength: 3072 });
}

export function hashPassword(password: string, salt: Buffer): Buffer {
  return scryptSync(password, salt, 64);
}

export function digest(body: string): string {
  return createHash('sha256').update(body).digest('hex');
}

export function encrypt(text: string, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  return Buffer.concat([iv, cipher.update(text), cipher.final(), cipher.getAuthTag()]);
}

export function sessionToken(): string {
  return randomBytes(32).toString('hex');
}

export function jitterMs(): number {
  return Math.random() * 100;
}

export function shuffle<T>(items: T[]): T[] {
  const index = Math.floor(Math.random() * items.length);
  return [...items.slice(index), ...items.slice(0, index)];
}

export function sign(payload: object): string {
  return jwt.sign(payload, process.env.JWT_SECRET ?? '');
}

export const agent = { rejectUnauthorized: true };

export function pickColour(colours: string[]): string | undefined {
  const colourIndex = Math.floor(Math.random() * colours.length);
  const chosen = colours[colourIndex];
  return chosen;
}

export function animate(setOffset: (n: number) => void): void {
  const step = Math.random() * 4;
  let offset = 0;
  offset += step;
  setOffset(offset);
}
