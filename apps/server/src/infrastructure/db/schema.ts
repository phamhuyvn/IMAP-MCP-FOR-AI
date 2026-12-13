import {
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
  blob,
} from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  usernameNormalized: text('username_normalized').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['ADMIN', 'USER'] }).notNull(),
  status: text('status', { enum: ['ACTIVE', 'LOCKED', 'DISABLED'] }).notNull(),
  quotaAccounts: integer('quota_accounts'),
  quotaKeys: integer('quota_keys'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const invitations = sqliteTable('invitations', {
  id: text('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  intendedUsername: text('intended_username').notNull(),
  role: text('role', { enum: ['ADMIN', 'USER'] }).notNull(),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
});

export const passwordResets = sqliteTable(
  'password_resets',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    revokeKeys: integer('revoke_keys', { mode: 'boolean' }).notNull(),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
  },
  (table) => [index('password_resets_user').on(table.userId)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    idHash: text('id_hash').primaryKey(),
    publicId: text('public_id').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    lastSeenAt: text('last_seen_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    revokedAt: text('revoked_at'),
  },
  (table) => [index('sessions_user').on(table.userId), index('sessions_expiry').on(table.expiresAt)],
);

export const imapAccounts = sqliteTable(
  'imap_accounts',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    host: text('host').notNull(),
    port: integer('port').notNull(),
    tlsMode: text('tls_mode', { enum: ['tls', 'starttls'] }).notNull(),
    username: text('username').notNull(),
    passwordCiphertext: blob('password_ciphertext', { mode: 'buffer' }).notNull(),
    nonce: blob('nonce', { mode: 'buffer' }).notNull(),
    authTag: blob('auth_tag', { mode: 'buffer' }).notNull(),
    keyVersion: integer('key_version').notNull(),
    revision: integer('revision').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
    allowAllFolders: integer('allow_all_folders', { mode: 'boolean' }).notNull(),
    lastTestStatus: text('last_test_status'),
    lastTestAt: text('last_test_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('imap_accounts_owner').on(table.ownerUserId),
    uniqueIndex('imap_accounts_id_owner').on(table.id, table.ownerUserId),
  ],
);

export const accountFolders = sqliteTable(
  'account_folders',
  {
    accountId: text('account_id')
      .notNull()
      .references(() => imapAccounts.id, { onDelete: 'cascade' }),
    folderPath: text('folder_path').notNull(),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.folderPath] })],
);

export const mcpKeys = sqliteTable(
  'mcp_keys',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    prefix: text('prefix').notNull().unique(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: text('expires_at').notNull(),
    revokedAt: text('revoked_at'),
    lastUsedAt: text('last_used_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('mcp_keys_owner').on(table.ownerUserId),
    uniqueIndex('mcp_keys_id_owner').on(table.id, table.ownerUserId),
  ],
);

// The two composite foreign keys make "key and account share one owner" a database guarantee.
export const mcpKeyAccounts = sqliteTable(
  'mcp_key_accounts',
  {
    keyId: text('key_id').notNull(),
    accountId: text('account_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.keyId, table.accountId] }),
    foreignKey({
      columns: [table.keyId, table.ownerUserId],
      foreignColumns: [mcpKeys.id, mcpKeys.ownerUserId],
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.accountId, table.ownerUserId],
      foreignColumns: [imapAccounts.id, imapAccounts.ownerUserId],
    }).onDelete('cascade'),
  ],
);

export const mcpKeyScopes = sqliteTable(
  'mcp_key_scopes',
  {
    keyId: text('key_id')
      .notNull()
      .references(() => mcpKeys.id, { onDelete: 'cascade' }),
    scope: text('scope').notNull(),
  },
  (table) => [primaryKey({ columns: [table.keyId, table.scope] })],
);

// Public OAuth clients created by dynamic registration; they hold no secret.
export const oauthClients = sqliteTable('oauth_clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  redirectUris: text('redirect_uris').notNull(),
  createdAt: text('created_at').notNull(),
});

// Codes and tokens of an OAuth grant. The grant itself is an mcp_keys row, so revocation applies to both.
export const oauthTokens = sqliteTable(
  'oauth_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    kind: text('kind', { enum: ['code', 'access', 'refresh'] }).notNull(),
    keyId: text('key_id')
      .notNull()
      .references(() => mcpKeys.id, { onDelete: 'cascade' }),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.id, { onDelete: 'cascade' }),
    redirectUri: text('redirect_uri'),
    codeChallenge: text('code_challenge'),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('oauth_tokens_key').on(table.keyId),
    index('oauth_tokens_client').on(table.clientId),
    index('oauth_tokens_expiry').on(table.expiresAt),
  ],
);

// No foreign keys on purpose: audit rows outlive the resources they describe.
export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    actorUserId: text('actor_user_id'),
    keyId: text('key_id'),
    event: text('event').notNull(),
    accountId: text('account_id'),
    status: text('status', { enum: ['ok', 'error', 'denied'] }).notNull(),
    errorCode: text('error_code'),
    durationMs: integer('duration_ms'),
    bytesReturned: integer('bytes_returned'),
    requestId: text('request_id').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('audit_actor_time').on(table.actorUserId, table.createdAt),
    index('audit_time').on(table.createdAt),
  ],
);

export const systemSettings = sqliteTable('system_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedBy: text('updated_by'),
  updatedAt: text('updated_at').notNull(),
});
