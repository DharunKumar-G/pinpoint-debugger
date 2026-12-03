/** The error Pinpoint throws on purpose. Callers branch on `code`, which never changes once released. */
export class PinpointError extends Error {
  readonly code: string;

  constructor(code: string, message?: string, options?: ErrorOptions) {
    super(message ?? code, options);
    this.name = 'PinpointError';
    this.code = code;
  }
}
