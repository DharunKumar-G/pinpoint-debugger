// Insecure crypto defaults that AI-written code often has (registry entry crypto-rules:
// reimplemented as TypeScript AST rules; Semgrep's registry was read for ideas only).
import type { Finding } from '@pinpoint/core';

export type CryptoRuleId =
  | 'ecb-mode'
  | 'jwt-literal-secret'
  | 'math-random-token'
  | 'rsa-key-size'
  | 'static-iv'
  | 'tls-verify-off'
  | 'weak-hash'
  | 'weak-password-hash';

export const CRYPTO_RULES: Record<
  CryptoRuleId,
  { severity: Finding['severity']; message: string }
> = {
  'ecb-mode': {
    severity: 'high',
    message: 'ECB mode encrypts equal blocks to equal ciphertext; use an AEAD mode such as GCM',
  },
  'jwt-literal-secret': {
    severity: 'high',
    message: 'JWT secret written in the source; read it from configuration',
  },
  'math-random-token': {
    severity: 'high',
    message:
      'Math.random() is predictable; use crypto.randomBytes (Node) or crypto.getRandomValues (browser) for tokens, codes and passwords',
  },
  'rsa-key-size': {
    severity: 'high',
    message: 'RSA key shorter than 2048 bits',
  },
  'static-iv': {
    severity: 'medium',
    message: 'fixed initialisation vector; generate a random IV for every encryption',
  },
  'tls-verify-off': {
    severity: 'high',
    message: 'TLS certificate verification switched off',
  },
  'weak-hash': {
    severity: 'low',
    message: 'MD5 and SHA-1 are broken for collision resistance; prefer SHA-256',
  },
  'weak-password-hash': {
    severity: 'high',
    message: 'password hashed with a fast, broken hash; use scrypt, bcrypt or argon2 with a salt',
  },
};

/** Name words that mark a value as a secret (split from camelCase, snake_case and kebab-case). */
export const SECRET_WORDS: ReadonlySet<string> = new Set([
  'code',
  'csrf',
  'key',
  'nonce',
  'otp',
  'pass',
  'passwd',
  'password',
  'pwd',
  'reset',
  'salt',
  'secret',
  'session',
  'token',
  'tokens',
]);

export const PASSWORD_WORDS: ReadonlySet<string> = new Set(['pass', 'passwd', 'password', 'pwd']);

/** `resetToken` -> ["reset", "token"]; `API_KEY` -> ["api", "key"]. */
export function nameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word !== '')
    .map((word) => word.toLowerCase());
}

export function hasWord(name: string, words: ReadonlySet<string>): boolean {
  return nameWords(name).some((word) => words.has(word));
}
