import { randomUUID } from 'node:crypto';
import { and, count, eq, isNull } from 'drizzle-orm';
import type { AdminUserDto, OneTimeLinkDto, Role, UserStatus } from '@mailgateway/contracts';
import { randomToken, sha256 } from '../../infrastructure/crypto/keys';
import { hashPassword } from '../../infrastructure/crypto/password';
import { imapAccounts, invitations, mcpKeys, passwordResets, users } from '../../infrastructure/db/schema';
import { AppError, notFound } from '../../shared/errors';
import { normalizeUsername, type AuthService } from '../auth/service';
import { inMs, nowIso, type AppContext } from '../context';

const RESET_HOURS = 24;

/** Administration of accounts and quotas. Deliberately has no access to mail or credentials. */
export class UsersService {
  constructor(
    private readonly ctx: AppContext,
    private readonly auth: AuthService,
  ) {}

  private get db() {
    return this.ctx.db;
  }

  list(): AdminUserDto[] {
    const tally = (rows: { owner: string; total: number }[]) => new Map(rows.map((row) => [row.owner, row.total]));
    const accounts = tally(
      this.db.select({ owner: imapAccounts.ownerUserId, total: count() }).from(imapAccounts).groupBy(imapAccounts.ownerUserId).all(),
    );
    const keys = tally(
      this.db
        .select({ owner: mcpKeys.ownerUserId, total: count() })
        .from(mcpKeys)
        .where(isNull(mcpKeys.revokedAt))
        .groupBy(mcpKeys.ownerUserId)
        .all(),
    );
    return this.db
      .select()
      .from(users)
      .orderBy(users.usernameNormalized)
      .all()
      .map((user) => ({
        id: user.id,
        username: user.usernameNormalized,
        display_name: user.displayName,
        role: user.role,
        status: user.status,
        quota_accounts: user.quotaAccounts,
        quota_keys: user.quotaKeys,
        account_count: accounts.get(user.id) ?? 0,
        key_count: keys.get(user.id) ?? 0,
        created_at: user.createdAt,
      }));
  }

  update(
    adminId: string,
    userId: string,
    patch: { status?: UserStatus | undefined; role?: Role | undefined; quota_accounts?: number | null | undefined; quota_keys?: number | null | undefined },
  ): void {
    const user = this.db.select().from(users).where(eq(users.id, userId)).get();
    if (!user) throw notFound();
    const changesAccess = (patch.status && patch.status !== user.status) || (patch.role && patch.role !== user.role);
    if (changesAccess && userId === adminId) {
      throw new AppError('CONFLICT', 'Administrators cannot lock or demote themselves');
    }
    this.db
      .update(users)
      .set({
        ...(patch.status ? { status: patch.status } : {}),
        ...(patch.role ? { role: patch.role } : {}),
        ...(patch.quota_accounts !== undefined ? { quotaAccounts: patch.quota_accounts } : {}),
        ...(patch.quota_keys !== undefined ? { quotaKeys: patch.quota_keys } : {}),
        updatedAt: nowIso(),
      })
      .where(eq(users.id, userId))
      .run();
    if (changesAccess) {
      // A role change rotates sessions; a lock also cuts MCP calls and IMAP connections.
      this.auth.revokeAllSessions(userId);
      if (patch.status && patch.status !== 'ACTIVE') {
        this.ctx.activity.abort(`user:${userId}`);
        this.ctx.pool.closeUser(userId);
      }
    }
  }

  private link(path: 'register' | 'reset', token: string, extra = ''): string {
    // The token travels in the fragment, which browsers never send to servers or proxy logs.
    return `${this.ctx.config.baseUrl}/${path}#token=${token}${extra}`;
  }

  invite(adminId: string | null, username: string, role: Role, hours: number): OneTimeLinkDto {
    const name = normalizeUsername(username);
    if (this.db.select().from(users).where(eq(users.usernameNormalized, name)).get()) {
      throw new AppError('CONFLICT', 'That username already exists');
    }
    const token = randomToken();
    const expiresAt = inMs(hours * 3_600_000);
    this.db.transaction((tx) => {
      tx.delete(invitations).where(and(eq(invitations.intendedUsername, name), isNull(invitations.usedAt))).run();
      tx.insert(invitations)
        .values({ id: randomUUID(), tokenHash: sha256(token), intendedUsername: name, role, expiresAt, createdBy: adminId })
        .run();
    });
    return { url: this.link('register', token, `&username=${encodeURIComponent(name)}`), expires_at: expiresAt };
  }

  createReset(userId: string, revokeKeys: boolean): OneTimeLinkDto {
    if (!this.db.select().from(users).where(eq(users.id, userId)).get()) throw notFound();
    const token = randomToken();
    const expiresAt = inMs(RESET_HOURS * 3_600_000);
    this.db.transaction((tx) => {
      tx.delete(passwordResets).where(eq(passwordResets.userId, userId)).run();
      tx.insert(passwordResets)
        .values({ id: randomUUID(), userId, tokenHash: sha256(token), revokeKeys, expiresAt })
        .run();
    });
    return { url: this.link('reset', token), expires_at: expiresAt };
  }

  /** Used by the CLI only; refuses once any administrator exists. */
  async bootstrapAdmin(username: string, displayName: string, password: string): Promise<void> {
    if (this.db.select().from(users).where(eq(users.role, 'ADMIN')).get()) {
      throw new AppError('CONFLICT', 'An administrator already exists');
    }
    const now = nowIso();
    this.db
      .insert(users)
      .values({
        id: randomUUID(),
        usernameNormalized: normalizeUsername(username),
        displayName,
        passwordHash: await hashPassword(password),
        role: 'ADMIN',
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }
}
