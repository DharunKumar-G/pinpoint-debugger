const SECRET_KEY = /pass(word)?|secret|token|api[-_]?key/i;

/**
 * True for a key whose value is likely a secret (password, token, API key...). Exported tests
 * read such values from the environment, and value shrinking never edits them.
 */
export function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(key);
}
