import { z } from 'zod';
import {
  KEY_DEFAULT_DAYS,
  KEY_MAX_DAYS,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  ROLES,
  SCOPES,
  TLS_MODES,
  USER_STATUSES,
  type ErrorCode,
  type Role,
  type Scope,
  type TlsMode,
  type UserStatus,
} from './constants';

// eslint-disable-next-line no-control-regex
const NO_CONTROL_CHARS = /^[^\u0000-\u001f\u007f]*$/;
const singleLine = (max: number) => z.string().min(1).max(max).regex(NO_CONTROL_CHARS);

export const uuidSchema = z.uuid();
export const usernameSchema = z
  .string()
  .trim()
  .min(3)
  .max(254)
  .regex(/^[A-Za-z0-9._@+-]+$/);
export const passwordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);
export const tokenSchema = z.string().min(20).max(200).regex(/^[A-Za-z0-9_-]+$/);

export const loginSchema = z.strictObject({
  username: usernameSchema,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});
export const registerSchema = z.strictObject({
  token: tokenSchema,
  username: usernameSchema,
  display_name: singleLine(100),
  password: passwordSchema,
});
export const resetSchema = z.strictObject({ token: tokenSchema, password: passwordSchema });
export const changePasswordSchema = z.strictObject({
  current_password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  new_password: passwordSchema,
  revoke_keys: z.boolean().default(false),
});
export const logoutSchema = z.strictObject({ all: z.boolean().default(false), revoke_keys: z.boolean().default(false) });

export const folderPathSchema = z.string().min(1).max(500).regex(NO_CONTROL_CHARS);
export const imapPasswordSchema = z.string().min(1).max(1024).regex(NO_CONTROL_CHARS);

const accountFields = {
  display_name: singleLine(100),
  host: singleLine(253),
  port: z.number().int().min(1).max(65535),
  tls_mode: z.enum(TLS_MODES),
  username: singleLine(254),
};
export const createAccountSchema = z.strictObject({
  ...accountFields,
  password: imapPasswordSchema,
  allowed_folders: z.array(folderPathSchema).min(0).max(200).nullable().default(null),
  save_disabled: z.boolean().default(false),
});
export const testAccountSchema = z.strictObject({ ...accountFields, password: imapPasswordSchema });
export const updateAccountSchema = z.strictObject({
  display_name: accountFields.display_name.optional(),
  host: accountFields.host.optional(),
  port: accountFields.port.optional(),
  tls_mode: accountFields.tls_mode.optional(),
  username: accountFields.username.optional(),
  password: imapPasswordSchema.optional(),
  allowed_folders: z.array(folderPathSchema).max(200).nullable().optional(),
  enabled: z.boolean().optional(),
  confirm_connection_change: z.boolean().optional(),
});

export const scopeSchema = z.enum(SCOPES);
export const createKeySchema = z.strictObject({
  name: singleLine(100),
  account_ids: z.array(uuidSchema).min(1).max(50),
  scopes: z.array(scopeSchema).min(1).max(SCOPES.length),
  expires_in_days: z.number().int().min(1).max(KEY_MAX_DAYS).default(KEY_DEFAULT_DAYS),
});
export const rotateKeySchema = z.strictObject({
  expires_in_days: z.number().int().min(1).max(KEY_MAX_DAYS).default(KEY_DEFAULT_DAYS),
});

/** Parameters of an authorization request, as the client put them on the authorize URL. */
export const oauthRequestSchema = z.object({
  response_type: z.literal('code'),
  client_id: z.string().min(1).max(100),
  redirect_uri: z.string().min(1).max(500),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal('S256'),
  state: z.string().max(2000).optional(),
  scope: z.string().max(500).optional(),
  resource: z.string().max(500).optional(),
});
export const oauthConsentSchema = z.discriminatedUnion('approve', [
  z.strictObject({ approve: z.literal(false), request: oauthRequestSchema }),
  z.strictObject({
    approve: z.literal(true),
    request: oauthRequestSchema,
    account_ids: z.array(uuidSchema).min(1).max(50),
    scopes: z.array(scopeSchema).min(1).max(SCOPES.length),
    expires_in_days: z.number().int().min(1).max(KEY_MAX_DAYS).default(KEY_DEFAULT_DAYS),
  }),
]);
export type OauthRequest = z.infer<typeof oauthRequestSchema>;
export interface OauthRequestDto {
  client_name: string;
  redirect_host: string;
  scopes: Scope[];
}

export const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(200).optional(),
});
export const auditQuerySchema = paginationSchema.extend({
  event: z.string().max(100).optional(),
  status: z.enum(['ok', 'error', 'denied']).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
});

export const createInvitationSchema = z.strictObject({
  username: usernameSchema,
  role: z.enum(ROLES).default('USER'),
  expires_in_hours: z.number().int().min(1).max(168).default(72),
});
export const updateUserSchema = z.strictObject({
  status: z.enum(USER_STATUSES).optional(),
  role: z.enum(ROLES).optional(),
  quota_accounts: z.number().int().min(0).max(50).nullable().optional(),
  quota_keys: z.number().int().min(0).max(100).nullable().optional(),
});
export const adminResetSchema = z.strictObject({ revoke_keys: z.boolean().default(true) });

export const hostnameListSchema = z.array(singleLine(253)).max(200);
export const settingsSchema = z.strictObject({
  allowed_imap_hosts: hostnameListSchema.optional(),
  allowed_imap_ports: z.array(z.number().int().min(1).max(65535)).min(1).max(20).optional(),
  default_quota_accounts: z.number().int().min(0).max(50).optional(),
  default_quota_keys: z.number().int().min(0).max(100).optional(),
  key_requests_per_minute: z.number().int().min(1).max(600).optional(),
  audit_retention_days: z.number().int().min(1).max(365).optional(),
});

export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;
export type CreateKeyInput = z.infer<typeof createKeySchema>;

export interface ApiError {
  error: { code: ErrorCode; message: string; request_id: string };
}
export interface Principal {
  id: string;
  username: string;
  display_name: string;
  role: Role;
}
export interface AuthResponse {
  user: Principal;
  csrf_token: string;
}
export interface SessionDto {
  id: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  current: boolean;
}
export interface TestResultDto {
  ok: boolean;
  code: ErrorCode | null;
  folder_count: number | null;
}
export interface AccountDto {
  id: string;
  display_name: string;
  host: string;
  port: number;
  tls_mode: TlsMode;
  username: string;
  enabled: boolean;
  allowed_folders: string[] | null;
  last_test_status: string | null;
  last_test_at: string | null;
  created_at: string;
  updated_at: string;
}
export interface ImapPolicyDto {
  hosts: string[];
  ports: number[];
}
export interface FolderDto {
  path: string;
  name: string;
  special_use: string | null;
  selectable: boolean;
}
export type KeyStatus = 'active' | 'expired' | 'revoked';
export interface KeyDto {
  id: string;
  name: string;
  prefix: string;
  scopes: Scope[];
  account_ids: string[];
  status: KeyStatus;
  kind: 'api_key' | 'oauth';
  expires_at: string;
  last_used_at: string | null;
  created_at: string;
}
export type InstallClient = 'claude_code' | 'codex';
/** One-line commands: they ask for the token themselves, so a pasted block cannot feed it the next line. */
export interface InstallCommands {
  bash: string;
  powershell: string;
}
export interface ConfigSnippets {
  url: string;
  install: Record<InstallClient, InstallCommands>;
  env_var: string;
  codex_toml: string;
  powershell: string;
  bash: string;
  generic_json: string;
}
export interface CreatedKeyDto {
  id: string;
  prefix: string;
  token: string;
  expires_at: string;
  config: ConfigSnippets;
}
export interface AuditDto {
  id: string;
  event: string;
  status: string;
  error_code: string | null;
  actor_user_id: string | null;
  actor_username?: string | null;
  key_id: string | null;
  account_id: string | null;
  duration_ms: number | null;
  bytes_returned: number | null;
  request_id: string;
  created_at: string;
}
export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}
export interface DashboardDto {
  active_accounts: number;
  active_keys: number;
  recent_activity: AuditDto[];
}
export interface AdminUserDto {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  status: UserStatus;
  quota_accounts: number | null;
  quota_keys: number | null;
  account_count: number;
  key_count: number;
  created_at: string;
}
export interface OneTimeLinkDto {
  url: string;
  expires_at: string;
}
export interface SettingsDto {
  allowed_imap_hosts: string[];
  allowed_imap_ports: number[];
  default_quota_accounts: number;
  default_quota_keys: number;
  key_requests_per_minute: number;
  audit_retention_days: number;
  public_base_url: string;
}
