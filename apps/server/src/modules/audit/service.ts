import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, lt, lte, or, type SQL } from 'drizzle-orm';
import type { AuditDto, Page } from '@mailgateway/contracts';
import type { Db } from '../../infrastructure/db';
import { auditLogs, users } from '../../infrastructure/db/schema';

export interface AuditEntry {
  event: string;
  status: 'ok' | 'error' | 'denied';
  requestId: string;
  actorUserId?: string | null;
  keyId?: string | null;
  accountId?: string | null;
  errorCode?: string | null;
  durationMs?: number | null;
  bytesReturned?: number | null;
}

export interface AuditQuery {
  limit: number;
  cursor?: string | undefined;
  event?: string | undefined;
  status?: 'ok' | 'error' | 'denied' | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

/** Metadata only: ids, tool or event names and outcomes. Never subjects, queries or bodies. */
export class AuditService {
  constructor(private readonly db: Db) {}

  record(entry: AuditEntry): void {
    this.db
      .insert(auditLogs)
      .values({ id: randomUUID(), createdAt: new Date().toISOString(), ...entry })
      .run();
  }

  /** ownerId null returns system-wide metadata and is only reachable through admin routes. */
  list(ownerId: string | null, query: AuditQuery): Page<AuditDto> {
    const filters: (SQL | undefined)[] = [];
    if (ownerId !== null) filters.push(eq(auditLogs.actorUserId, ownerId));
    if (query.event) filters.push(eq(auditLogs.event, query.event));
    if (query.status) filters.push(eq(auditLogs.status, query.status));
    if (query.from) filters.push(gte(auditLogs.createdAt, query.from));
    if (query.to) filters.push(lte(auditLogs.createdAt, query.to));
    if (query.cursor) {
      const [time = '', id = ''] = query.cursor.split('|');
      filters.push(or(lt(auditLogs.createdAt, time), and(eq(auditLogs.createdAt, time), lt(auditLogs.id, id))));
    }
    const rows = this.db
      .select({ log: auditLogs, username: users.usernameNormalized })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorUserId))
      .where(and(...filters))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(query.limit + 1)
      .all();
    const page = rows.slice(0, query.limit);
    const last = page.at(-1)?.log;
    return {
      items: page.map(({ log, username }) => ({
        id: log.id,
        event: log.event,
        status: log.status,
        error_code: log.errorCode,
        actor_user_id: log.actorUserId,
        actor_username: username,
        key_id: log.keyId,
        account_id: log.accountId,
        duration_ms: log.durationMs,
        bytes_returned: log.bytesReturned,
        request_id: log.requestId,
        created_at: log.createdAt,
      })),
      next_cursor: rows.length > query.limit && last ? `${last.createdAt}|${last.id}` : null,
    };
  }

  purge(retentionDays: number): void {
    const cutoff = new Date(Date.now() - retentionDays * 86_400_000).toISOString();
    this.db.delete(auditLogs).where(lt(auditLogs.createdAt, cutoff)).run();
  }
}
