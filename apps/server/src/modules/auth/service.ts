import { randomUUID } from 'node:crypto';
import { and, eq, isNull, ne } from 'drizzle-orm';
import type { Principal, SessionDto } from '@mailgateway/contracts';
import { randomToken, sha256 } from '../../infrastructure/crypto/keys';
import { hashPassword, verifyPassword } from '../../infrastructure/crypto/password';
import { invitations, mcpKeys, passwordResets, sessions, users } from '../../infrastructure/db/schema';
import { AppError, notFound } from '../../shared/errors';
import { inMs, nowIso, type AppContext } from '../context';

const LAST_SEEN_THROTTLE_MS = 60_000;
const invalidLogin = () => new AppError('UNAUTHORIZED', 'Invalid username or password');
const invalidToken = () => new AppError('VALIDATION_ERROR', 'The link is invalid or has expired');

export type UserRow = typeof users.$inferSelect;
export interface WebSession {
  user: Principal;
  idHash: string;
}

export const normalizeUsername = (username: string) => username.trim().toLowerCase();

export const toPrincipal = (user: UserRow): Principal => ({
  id: user.id,
  username: user.usernameNormalized,
  display_name: user.displayName,
  role: user.role,
});

export class AuthService {
  private dummyHash: Promise<string> | undefined;

  constructor(private readonly ctx: AppContext) {}

  private get db() {
    return this.ctx.db;
  }

  async login(username: string, password: string, ip: string) {
    const name = normalizeUsername(username);
    this.ctx.limiter.consume(`login-ip:${ip}`, 30);
    this.ctx.limiter.consume(`login-user:${name}`, 10);
    const user = this.db.select().from(users).where(eq(users.usernameNormalized, name)).get();
    // Unknown users cost one Argon2 verification too, so timing does not reveal them.
    this.dummyHash ??= hashPassword(randomToken());
    const valid = await verifyPassword(user?.passwordHash ?? (await this.dummyHash), password);
    if (!user || !valid || user.status !== 'ACTIVE') throw invalidLogin();
    return { user, token: this.createSession(user.id) };
  }

  createSession(userId: string): string {
    const token = randomToken();
    const now = nowIso();
    this.db
      .insert(sessions)
      .values({
        idHash: sha256(token),
        publicId: randomUUID(),
        userId,
        createdAt: now,
        lastSeenAt: now,
        expiresAt: inMs(this.ctx.config.SESSION_ABSOLUTE_DAYS * 86_400_000),
      })
      .run();
    return token;
  }

  authenticate(token: string): WebSession | null {
    const idHash = sha256(token);
    const row = this.db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.idHash, idHash), isNull(sessions.revokedAt)))
      .get();
    if (!row || row.user.status !== 'ACTIVE') return null;
    const now = Date.now();
    const lastSeen = Date.parse(row.session.lastSeenAt);
    if (Date.parse(row.session.expiresAt) <= now) return null;
    if (now - lastSeen > this.ctx.config.SESSION_IDLE_HOURS * 3_600_000) return null;
    if (now - lastSeen > LAST_SEEN_THROTTLE_MS) {
      this.db.update(sessions).set({ lastSeenAt: nowIso() }).where(eq(sessions.idHash, idHash)).run();
    }
    return { user: toPrincipal(row.user), idHash };
  }

  revokeSession(idHash: string): void {
    this.db.update(sessions).set({ revokedAt: nowIso() }).where(eq(sessions.idHash, idHash)).run();
  }

  revokeAllSessions(userId: string, exceptHash?: string): void {
    const filters = [eq(sessions.userId, userId), isNull(sessions.revokedAt)];
    if (exceptHash) filters.push(ne(sessions.idHash, exceptHash));
    this.db.update(sessions).set({ revokedAt: nowIso() }).where(and(...filters)).run();
  }

  revokeAllKeys(userId: string): void {
    this.db
      .update(mcpKeys)
      .set({ revokedAt: nowIso() })
      .where(and(eq(mcpKeys.ownerUserId, userId), isNull(mcpKeys.revokedAt)))
      .run();
    this.ctx.activity.abort(`user:${userId}`);
    this.ctx.pool.closeUser(userId);
  }

  listSessions(userId: string, currentHash: string): SessionDto[] {
    const now = Date.now();
    return this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .all()
      .filter((row) => Date.parse(row.expiresAt) > now)
      .filter((row) => now - Date.parse(row.lastSeenAt) <= this.ctx.config.SESSION_IDLE_HOURS * 3_600_000)
      .map((row) => ({
        id: row.publicId,
        created_at: row.createdAt,
        last_seen_at: row.lastSeenAt,
        expires_at: row.expiresAt,
        current: row.idHash === currentHash,
      }))
      .sort((a, b) => b.last_seen_at.localeCompare(a.last_seen_at));
  }

  revokeOwnSession(userId: string, publicId: string): void {
    const result = this.db
      .update(sessions)
      .set({ revokedAt: nowIso() })
      .where(and(eq(sessions.publicId, publicId), eq(sessions.userId, userId), isNull(sessions.revokedAt)))
      .run();
    if (result.changes === 0) throw notFound();
  }

  async register(input: { token: string; username: string; display_name: string; password: string }) {
    const name = normalizeUsername(input.username);
    const passwordHash = await hashPassword(input.password);
    const id = randomUUID();
    this.db.transaction((tx) => {
      const invite = tx.select().from(invitations).where(eq(invitations.tokenHash, sha256(input.token))).get();
      if (!invite || invite.usedAt || Date.parse(invite.expiresAt) <= Date.now() || invite.intendedUsername !== name) {
        throw invalidToken();
      }
      if (tx.select().from(users).where(eq(users.usernameNormalized, name)).get()) throw invalidToken();
      const now = nowIso();
      tx.insert(users)
        .values({
          id,
          usernameNormalized: name,
          displayName: input.display_name,
          passwordHash,
          role: invite.role,
          status: 'ACTIVE',
          createdAt: now,
          updatedAt: now,
        })
        .run();
      tx.update(invitations).set({ usedAt: now }).where(eq(invitations.id, invite.id)).run();
    });
    const user = this.db.select().from(users).where(eq(users.id, id)).get()!;
    return { user, token: this.createSession(id) };
  }

  async reset(token: string, password: string): Promise<string> {
    const passwordHash = await hashPassword(password);
    const row = this.db.transaction((tx) => {
      const reset = tx.select().from(passwordResets).where(eq(passwordResets.tokenHash, sha256(token))).get();
      if (!reset || reset.usedAt || Date.parse(reset.expiresAt) <= Date.now()) throw invalidToken();
      tx.update(passwordResets).set({ usedAt: nowIso() }).where(eq(passwordResets.id, reset.id)).run();
      tx.update(users).set({ passwordHash, updatedAt: nowIso() }).where(eq(users.id, reset.userId)).run();
      return reset;
    });
    this.revokeAllSessions(row.userId);
    if (row.revokeKeys) this.revokeAllKeys(row.userId);
    return row.userId;
  }

  async changePassword(userId: string, sessionHash: string, current: string, next: string, revokeKeys: boolean) {
    this.ctx.limiter.consume(`password:${userId}`, 10);
    const user = this.db.select().from(users).where(eq(users.id, userId)).get();
    if (!user || !(await verifyPassword(user.passwordHash, current))) {
      throw new AppError('VALIDATION_ERROR', 'The current password is incorrect');
    }
    const passwordHash = await hashPassword(next);
    this.db.update(users).set({ passwordHash, updatedAt: nowIso() }).where(eq(users.id, userId)).run();
    this.revokeAllSessions(userId, sessionHash);
    if (revokeKeys) this.revokeAllKeys(userId);
  }
}
