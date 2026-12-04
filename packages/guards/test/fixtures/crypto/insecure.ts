// Each line marked `expect: <rule>` must get exactly that crypto finding, and no other line any.
import crypto, { createCipheriv, createHash, generateKeyPairSync } from 'node:crypto';
import jwt from 'jsonwebtoken';

export function keys() {
  return generateKeyPairSync('rsa', { modulusLength: 1024 }); // expect: rsa-key-size
}

export function hashPassword(password: string): string {
  return createHash('md5').update(password).digest('hex'); // expect: weak-password-hash
}

export function etag(body: string): string {
  return crypto.createHash('sha1').update(body).digest('hex'); // expect: weak-hash
}

const KEY = crypto.randomBytes(16);
const IV = Buffer.alloc(16, 0);

export function encryptEcb(text: string): Buffer {
  const cipher = crypto.createCipheriv('aes-128-ecb', KEY, null); // expect: ecb-mode
  return Buffer.concat([cipher.update(text), cipher.final()]);
}

export function encryptFixedIv(text: string): Buffer {
  const cipher = createCipheriv('aes-128-cbc', KEY, IV); // expect: static-iv
  return Buffer.concat([cipher.update(text), cipher.final()]);
}

export function sessionToken(): string {
  return Math.random().toString(36).slice(2); // expect: math-random-token
}

export const user = {
  apiKey: Math.random().toString(16), // expect: math-random-token
};

export function sign(payload: object): string {
  return jwt.sign(payload, 'super-secret-signing-key'); // expect: jwt-literal-secret
}

export const agent = { rejectUnauthorized: false }; // expect: tls-verify-off

export function insecureEverywhere(): void {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // expect: tls-verify-off
}

// The random value reaches the secret through other variables (the pattern of a React password
// generator): it is flagged where Math.random is called.
const setPassword = (value: string): string => value;

export function generatePass(size: number, alphabet: string): void {
  let generated = '';
  for (let i = 0; i < size; i++) {
    const randomIndex = Math.floor(Math.random() * alphabet.length); // expect: math-random-token
    generated += alphabet[randomIndex];
  }
  setPassword(generated);
}

export function makeCode(length: number): string {
  const digits: string[] = [];
  for (let i = 0; i < length; i++) {
    const digit = Math.floor(Math.random() * 10); // expect: math-random-token
    digits.push(String(digit));
  }
  return digits.join('');
}
