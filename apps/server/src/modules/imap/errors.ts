import { AppError } from '../../shared/errors';

interface ImapErrorShape {
  authenticationFailed?: boolean;
  tlsFailed?: boolean;
  mailboxMissing?: boolean;
  code?: string;
  message?: string;
}

const TIMEOUT_CODES = new Set(['ETIMEDOUT', 'ETIMEOUT', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT']);
const TLS_CODE = /^(ERR_TLS|ERR_SSL|CERT_|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO|HOSTNAME_MISMATCH|STARTTLS)/;

/** Maps library errors to stable codes. Provider error text is never forwarded. */
export function mapImapError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const shape = (error ?? {}) as ImapErrorShape;
  const code = shape.code ?? '';
  if (shape.authenticationFailed) return new AppError('IMAP_AUTH_FAILED', 'The mail server rejected the credentials');
  if (shape.tlsFailed || TLS_CODE.test(code)) return new AppError('TLS_FAILED', 'TLS negotiation or certificate check failed');
  if (TIMEOUT_CODES.has(code)) return new AppError('IMAP_TIMEOUT', 'The mail server did not respond in time');
  if (shape.mailboxMissing || code === 'NotFound') return new AppError('NOT_FOUND', 'Folder not found');
  return new AppError('PROVIDER_UNAVAILABLE', 'The mail server is unavailable');
}
