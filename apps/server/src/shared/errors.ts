import type { ErrorCode } from '@mailgateway/contracts';

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  CONFLICT: 409,
  CSRF_FAILED: 403,
  QUOTA_EXCEEDED: 409,
  IMAP_AUTH_FAILED: 422,
  TLS_FAILED: 422,
  HOST_BLOCKED: 422,
  IMAP_TIMEOUT: 504,
  PROVIDER_UNAVAILABLE: 502,
  STALE_MESSAGE_REF: 409,
  MESSAGE_NOT_FOUND: 404,
  CURSOR_INVALID: 400,
  SEARCH_TOO_BROAD: 422,
  ATTACHMENT_TOO_LARGE: 413,
  UNSUPPORTED_FORMAT: 415,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
};

const RETRYABLE = new Set<ErrorCode>(['IMAP_TIMEOUT', 'PROVIDER_UNAVAILABLE', 'RATE_LIMITED']);

/** The only error type whose message is allowed to reach a client. */
export class AppError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = STATUS[code];
    this.retryable = RETRYABLE.has(code);
  }
}

export const notFound = () => new AppError('NOT_FOUND', 'Resource not found');

export function toAppError(error: unknown): AppError {
  return error instanceof AppError ? error : new AppError('INTERNAL_ERROR', 'Internal error');
}
