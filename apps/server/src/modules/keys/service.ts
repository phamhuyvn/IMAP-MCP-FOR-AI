import { randomBytes, randomUUID } from 'node:crypto';
import { and, desc, eq, gt, inArray, isNull, count } from 'drizzle-orm';
import type { CreatedKeyDto, CreateKeyInput, KeyDto, Scope } from '@mailgateway/contracts';
import { randomToken, safeEqual, sha256 } from '../../infrastructure/crypto/keys';
import { imapAccounts, mcpKeyAccounts, mcpKeys, mcpKeyScopes, users } from '../../infrastructure/db/schema';
import { AppError, notFound } from '../../shared/errors';
import { inMs, nowIso, type AppContext } from '../context';
import { configSnippets } from './snippets';

const TOKEN_PATTERN = /^mgw_([a-f0-9]{16})_[A-Za-z0-9_-]{43}$/;
const LAST_USED_THROTTLE_MS = 60_000;
/** Grants made through OAuth have no static token: their prefix never matches TOKEN_PATTERN. */
export const OAUTH_GRANT_PREFIX = 'oauth_';

export interface KeyPrincipal {
  userId: string;
  keyId: string;
  accountIds: string[];
  scopes: Scope[];
}

export class KeysService {
  constructor(private readonly ctx: AppContext) {}

  private get db() {
    return this.ctx.db;
  }

  private grants(keyId: string) {
    return {
      accountIds: this.db.select().from(mcpKeyAccounts).where(eq(mcpKeyAccounts.keyId, keyId)).all().map((r) => r.accountId),
      scopes: this.db.select().from(mcpKeyScopes).where(eq(mcpKeyScopes.keyId, keyId)).all().map((r) => r.scope as Scope),
    };
  }

  private toDto(row: typeof mcpKeys.$inferSelect): KeyDto {
    const { accountIds, scopes } = this.grants(row.id);
    return {
      id: row.id,
      name: row.name,
      prefix: row.prefix,
      kind: row.prefix.startsWith(OAUTH_GRANT_PREFIX) ? 'oauth' : 'api_key',
      scopes,
      account_ids: accountIds,
      status: row.revokedAt ? 'revoked' : Date.parse(row.expiresAt) <= Date.now() ? 'expired' : 'active',
      expires_at: row.expiresAt,
      last_used_at: row.lastUsedAt,
      created_at: row.createdAt,
    };
  }

  list(ownerId: string): KeyDto[] {
    return this.db
      .select()
      .from(mcpKeys)
      .where(eq(mcpKeys.ownerUserId, ownerId))
      .orderBy(desc(mcpKeys.createdAt))
      .all()
      .map((row) => this.toDto(row));
  }

  private activeCount(ownerId: string): number {
    const row = this.db
      .select({ total: count() })
      .from(mcpKeys)
      .where(and(eq(mcpKeys.ownerUserId, ownerId), isNull(mcpKeys.revokedAt), gt(mcpKeys.expiresAt, nowIso())))
      .get();
    return row?.total ?? 0;
  }

  /** Inserts a key inside the caller's transaction and returns the raw token exactly once. */
  private insert(
    tx: Parameters<Parameters<AppContext['db']['transaction']>[0]>[0],
    ownerId: string,
    input: CreateKeyInput,
    oauth = false,
  ): CreatedKeyDto {
    const publicId = randomBytes(8).toString('hex');
    const token = `mgw_${publicId}_${randomToken(32)}`;
    const id = randomUUID();
    const expiresAt = inMs(input.expires_in_days * 86_400_000);
    const prefix = `${oauth ? OAUTH_GRANT_PREFIX : 'mgw_'}${publicId}`;
    tx.insert(mcpKeys)
      .values({ id, ownerUserId: ownerId, name: input.name, prefix, tokenHash: sha256(token), expiresAt, createdAt: nowIso() })
      .run();
    for (const accountId of new Set(input.account_ids)) {
      tx.insert(mcpKeyAccounts).values({ keyId: id, accountId, ownerUserId: ownerId }).run();
    }
    for (const scope of new Set(input.scopes)) tx.insert(mcpKeyScopes).values({ keyId: id, scope }).run();
    return { id, prefix, token, expires_at: expiresAt, config: configSnippets(this.ctx.config.baseUrl) };
  }

  create(ownerId: string, input: CreateKeyInput): CreatedKeyDto {
    return this.add(ownerId, input, false);
  }

  /** A grant for an OAuth client, under the same ownership and quota rules as an API key. */
  createOauthGrant(ownerId: string, input: CreateKeyInput): { id: string; expires_at: string } {
    const { id, expires_at } = this.add(ownerId, input, true);
    return { id, expires_at };
  }

  private add(ownerId: string, input: CreateKeyInput, oauth: boolean): CreatedKeyDto {
    return this.db.transaction((tx) => {
      const ids = [...new Set(input.account_ids)];
      const owned = tx
        .select({ id: imapAccounts.id })
        .from(imapAccounts)
        .where(and(eq(imapAccounts.ownerUserId, ownerId), inArray(imapAccounts.id, ids)))
        .all();
      if (owned.length !== ids.length) throw notFound();
      const user = tx.select().from(users).where(eq(users.id, ownerId)).get();
      const quota = user?.quotaKeys ?? this.ctx.settings.get().default_quota_keys;
      if (this.activeCount(ownerId) >= quota) throw new AppError('QUOTA_EXCEEDED', 'MCP key limit reached');
      return this.insert(tx, ownerId, input, oauth);
    });
  }

  private owned(ownerId: string, keyId: string) {
    const row = this.db
      .select()
      .from(mcpKeys)
      .where(and(eq(mcpKeys.id, keyId), eq(mcpKeys.ownerUserId, ownerId)))
      .get();
    if (!row) throw notFound();
    return row;
  }

  revoke(ownerId: string, keyId: string): void {
    const row = this.owned(ownerId, keyId);
    if (!row.revokedAt) this.db.update(mcpKeys).set({ revokedAt: nowIso() }).where(eq(mcpKeys.id, keyId)).run();
    this.ctx.activity.abort(`key:${keyId}`);
  }

  /** Atomically replaces a live key with a new one carrying the same grants. */
  rotate(ownerId: string, keyId: string, expiresInDays: number): CreatedKeyDto {
    const row = this.owned(ownerId, keyId);
    if (row.revokedAt) throw new AppError('CONFLICT', 'A revoked key cannot be rotated');
    if (row.prefix.startsWith(OAUTH_GRANT_PREFIX)) throw new AppError('CONFLICT', 'Reconnect the OAuth client instead');
    const { accountIds, scopes } = this.grants(keyId);
    if (accountIds.length === 0) throw new AppError('CONFLICT', 'The key no longer grants any account');
    const created = this.db.transaction((tx) => {
      tx.update(mcpKeys).set({ revokedAt: nowIso() }).where(eq(mcpKeys.id, keyId)).run();
      return this.insert(tx, ownerId, { name: row.name, account_ids: accountIds, scopes, expires_in_days: expiresInDays });
    });
    this.ctx.activity.abort(`key:${keyId}`);
    return created;
  }

  /** Checked on every MCP request, so revocation, expiry and user locks apply immediately. */
  authenticate(token: string): KeyPrincipal | null {
    const match = TOKEN_PATTERN.exec(token);
    if (!match) return null;
    const row = this.db
      .select({ key: mcpKeys, status: users.status })
      .from(mcpKeys)
      .innerJoin(users, eq(users.id, mcpKeys.ownerUserId))
      .where(eq(mcpKeys.prefix, `mgw_${match[1]}`))
      .get();
    if (!row || !safeEqual(row.key.tokenHash, sha256(token))) return null;
    return this.principal(row);
  }

  /** The grant behind an already verified token, if it may still be used. */
  authenticateGrant(keyId: string): KeyPrincipal | null {
    const row = this.db
      .select({ key: mcpKeys, status: users.status })
      .from(mcpKeys)
      .innerJoin(users, eq(users.id, mcpKeys.ownerUserId))
      .where(eq(mcpKeys.id, keyId))
      .get();
    return row ? this.principal(row) : null;
  }

  private principal(row: { key: typeof mcpKeys.$inferSelect; status: string }): KeyPrincipal | null {
    if (row.key.revokedAt || Date.parse(row.key.expiresAt) <= Date.now() || row.status !== 'ACTIVE') return null;
    if (!row.key.lastUsedAt || Date.now() - Date.parse(row.key.lastUsedAt) > LAST_USED_THROTTLE_MS) {
      this.db.update(mcpKeys).set({ lastUsedAt: nowIso() }).where(eq(mcpKeys.id, row.key.id)).run();
    }
    return { userId: row.key.ownerUserId, keyId: row.key.id, ...this.grants(row.key.id) };
  }
}
