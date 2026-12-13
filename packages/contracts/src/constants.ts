export const SCOPES = [
  'accounts:list',
  'folders:read',
  'emails:search',
  'emails:read',
  'threads:read',
  'attachments:read',
] as const;
export type Scope = (typeof SCOPES)[number];

export const ROLES = ['ADMIN', 'USER'] as const;
export type Role = (typeof ROLES)[number];

export const USER_STATUSES = ['ACTIVE', 'LOCKED', 'DISABLED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const TLS_MODES = ['tls', 'starttls'] as const;
export type TlsMode = (typeof TLS_MODES)[number];

export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'NOT_FOUND',
  'FORBIDDEN',
  'CONFLICT',
  'CSRF_FAILED',
  'QUOTA_EXCEEDED',
  'IMAP_AUTH_FAILED',
  'TLS_FAILED',
  'HOST_BLOCKED',
  'IMAP_TIMEOUT',
  'PROVIDER_UNAVAILABLE',
  'STALE_MESSAGE_REF',
  'MESSAGE_NOT_FOUND',
  'CURSOR_INVALID',
  'SEARCH_TOO_BROAD',
  'ATTACHMENT_TOO_LARGE',
  'UNSUPPORTED_FORMAT',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const MCP_TOOL_NAMES = [
  'list_accounts',
  'list_folders',
  'get_folder_status',
  'list_emails',
  'search_emails',
  'search_all_accounts',
  'email_stats',
  'preview_emails',
  'extract_from_email',
  'read_email',
  'read_emails_batch',
  'get_email_thread',
  'list_attachments',
  'read_attachment',
] as const;
export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

export const TOKEN_ENV_VAR = 'MAIL_MCP_TOKEN';
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
export const KEY_DEFAULT_DAYS = 90;
export const KEY_MAX_DAYS = 365;
