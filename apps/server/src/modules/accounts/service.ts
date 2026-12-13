import { randomUUID } from 'node:crypto';
import { and, count, eq, inArray } from 'drizzle-orm';
import type { AccountDto, CreateAccountInput, FolderDto, TestResultDto, TlsMode, UpdateAccountInput } from '@mailgateway/contracts';
import { accountFolders, imapAccounts, users } from '../../infrastructure/db/schema';
import { AppError, notFound } from '../../shared/errors';
import { nowIso, type AppContext } from '../context';
import { ReadOnlyImapConnection, type ImapLogin } from '../imap/connection';
import type { PoolTarget } from '../imap/pool';
import { isFolderAllowed, type AccountRow } from './types';

export interface ConnectionSettings {
  host: string;
  port: number;
  tls_mode: TlsMode;
  username: string;
  password: string;
}

export const toAccountDto = (row: AccountRow): AccountDto => ({
  id: row.id,
  display_name: row.displayName,
  host: row.host,
  port: row.port,
  tls_mode: row.tlsMode,
  username: row.username,
  enabled: row.enabled,
  allowed_folders: row.allowAllFolders ? null : row.allowedFolders,
  last_test_status: row.lastTestStatus,
  last_test_at: row.lastTestAt,
  created_at: row.createdAt,
  updated_at: row.updatedAt,
});

export class AccountsService {
  constructor(private readonly ctx: AppContext) {}

  private get db() {
    return this.ctx.db;
  }

  private withFolders(rows: (typeof imapAccounts.$inferSelect)[]): AccountRow[] {
    if (rows.length === 0) return [];
    const folders = this.db
      .select()
      .from(accountFolders)
      .where(inArray(accountFolders.accountId, rows.map((row) => row.id)))
      .all();
    return rows.map((row) => ({
      ...row,
      allowedFolders: folders.filter((f) => f.accountId === row.id).map((f) => f.folderPath),
    }));
  }

  listRows(ownerId: string): AccountRow[] {
    return this.withFolders(
      this.db.select().from(imapAccounts).where(eq(imapAccounts.ownerUserId, ownerId)).orderBy(imapAccounts.displayName).all(),
    );
  }

  /** The only way to load an account: the owner is part of the query. */
  getRow(ownerId: string, accountId: string): AccountRow {
    const row = this.db
      .select()
      .from(imapAccounts)
      .where(and(eq(imapAccounts.id, accountId), eq(imapAccounts.ownerUserId, ownerId)))
      .get();
    if (!row) throw notFound();
    return this.withFolders([row])[0]!;
  }

  private async login(settings: ConnectionSettings): Promise<ImapLogin> {
    return {
      target: await this.ctx.egress.resolve(settings.host, settings.port),
      tlsMode: settings.tls_mode,
      username: settings.username,
      password: settings.password,
      connectTimeoutMs: this.ctx.config.CONNECT_TIMEOUT_MS,
      socketTimeoutMs: this.ctx.config.SOCKET_TIMEOUT_MS,
    };
  }

  private stored(row: AccountRow): ConnectionSettings {
    return {
      host: row.host,
      port: row.port,
      tls_mode: row.tlsMode,
      username: row.username,
      password: this.ctx.keyring.decrypt(row, row.ownerUserId, row.id),
    };
  }

  poolTarget(row: AccountRow): PoolTarget {
    return { ownerId: row.ownerUserId, accountId: row.id, revision: row.revision, login: () => this.login(this.stored(row)) };
  }

  /** Same outbound policy as tool calls: resolve, TLS, auth, LIST, logout. No message access. */
  async test(ownerId: string, settings: ConnectionSettings): Promise<TestResultDto> {
    this.ctx.limiter.consume(`test:${ownerId}`, this.ctx.config.TESTS_PER_MINUTE);
    const signal = AbortSignal.timeout(this.ctx.config.TOOL_DEADLINE_MS);
    let connection: ReadOnlyImapConnection | undefined;
    try {
      connection = await ReadOnlyImapConnection.connect(await this.login(settings), signal);
      const folders = await connection.list();
      return { ok: true, code: null, folder_count: folders.length };
    } catch (error) {
      if (!(error instanceof AppError)) return { ok: false, code: 'PROVIDER_UNAVAILABLE', folder_count: null };
      return { ok: false, code: error.code, folder_count: null };
    } finally {
      await connection?.logout();
    }
  }

  private recordTest(ownerId: string, accountId: string, result: TestResultDto): void {
    this.db
      .update(imapAccounts)
      .set({ lastTestStatus: result.ok ? 'ok' : result.code, lastTestAt: nowIso() })
      .where(and(eq(imapAccounts.id, accountId), eq(imapAccounts.ownerUserId, ownerId)))
      .run();
  }

  async testSaved(ownerId: string, accountId: string): Promise<TestResultDto> {
    const row = this.getRow(ownerId, accountId);
    const result = await this.test(ownerId, this.stored(row));
    this.recordTest(ownerId, accountId, result);
    return result;
  }

  async create(ownerId: string, input: CreateAccountInput): Promise<AccountDto> {
    const checkQuota = () => {
      const user = this.db.select().from(users).where(eq(users.id, ownerId)).get();
      const quota = user?.quotaAccounts ?? this.ctx.settings.get().default_quota_accounts;
      const used = this.db.select({ total: count() }).from(imapAccounts).where(eq(imapAccounts.ownerUserId, ownerId)).get();
      if ((used?.total ?? 0) >= quota) throw new AppError('QUOTA_EXCEEDED', 'Mail account limit reached');
    };
    checkQuota();
    // Policy violations are never saved, not even as a disabled account.
    await this.ctx.egress.resolve(input.host, input.port).catch((error: unknown) => {
      if (!input.save_disabled || !(error instanceof AppError) || error.code !== 'PROVIDER_UNAVAILABLE') throw error;
    });
    const result = await this.test(ownerId, input);
    if (!result.ok && !input.save_disabled) throw new AppError(result.code ?? 'PROVIDER_UNAVAILABLE', 'The connection test failed');

    const id = randomUUID();
    const now = nowIso();
    this.db.transaction((tx) => {
      checkQuota();
      tx.insert(imapAccounts)
        .values({
          id,
          ownerUserId: ownerId,
          displayName: input.display_name,
          host: input.host.trim().toLowerCase(),
          port: input.port,
          tlsMode: input.tls_mode,
          username: input.username,
          ...this.ctx.keyring.encrypt(input.password, ownerId, id),
          revision: 1,
          enabled: result.ok,
          allowAllFolders: input.allowed_folders === null,
          lastTestStatus: result.ok ? 'ok' : result.code,
          lastTestAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      for (const folderPath of new Set(input.allowed_folders ?? [])) {
        tx.insert(accountFolders).values({ accountId: id, folderPath }).run();
      }
    });
    return toAccountDto(this.getRow(ownerId, id));
  }

  async update(ownerId: string, accountId: string, patch: UpdateAccountInput): Promise<AccountDto> {
    const row = this.getRow(ownerId, accountId);
    const next = {
      host: patch.host?.trim().toLowerCase() ?? row.host,
      port: patch.port ?? row.port,
      tls_mode: patch.tls_mode ?? row.tlsMode,
      username: patch.username ?? row.username,
    };
    const destinationChanged =
      next.host !== row.host || next.port !== row.port || next.username !== row.username || next.tls_mode !== row.tlsMode;
    // The stored password is never sent to a destination the user has not confirmed it for.
    if (destinationChanged && (!patch.confirm_connection_change || patch.password === undefined)) {
      throw new AppError('VALIDATION_ERROR', 'Changing the server or username requires confirmation and the password again');
    }
    const mustTest = destinationChanged || patch.password !== undefined || (patch.enabled === true && !row.enabled);
    let result: TestResultDto | undefined;
    if (mustTest) {
      await this.ctx.egress.resolve(next.host, next.port);
      result = await this.test(ownerId, { ...next, password: patch.password ?? this.stored(row).password });
      if (!result.ok && patch.enabled !== false) {
        throw new AppError(result.code ?? 'PROVIDER_UNAVAILABLE', 'The connection test failed');
      }
    }
    const now = nowIso();
    this.db.transaction((tx) => {
      tx.update(imapAccounts)
        .set({
          displayName: patch.display_name ?? row.displayName,
          host: next.host,
          port: next.port,
          tlsMode: next.tls_mode,
          username: next.username,
          enabled: patch.enabled ?? row.enabled,
          revision: row.revision + 1,
          updatedAt: now,
          ...(patch.password !== undefined ? this.ctx.keyring.encrypt(patch.password, ownerId, accountId) : {}),
          ...(patch.allowed_folders !== undefined ? { allowAllFolders: patch.allowed_folders === null } : {}),
          ...(result ? { lastTestStatus: result.ok ? 'ok' : result.code, lastTestAt: now } : {}),
        })
        .where(and(eq(imapAccounts.id, accountId), eq(imapAccounts.ownerUserId, ownerId)))
        .run();
      if (patch.allowed_folders !== undefined) {
        tx.delete(accountFolders).where(eq(accountFolders.accountId, accountId)).run();
        for (const folderPath of new Set(patch.allowed_folders ?? [])) {
          tx.insert(accountFolders).values({ accountId, folderPath }).run();
        }
      }
    });
    this.ctx.activity.abort(`account:${accountId}`);
    this.ctx.pool.closeAccount(accountId);
    return toAccountDto(this.getRow(ownerId, accountId));
  }

  /** Removes the gateway's copy only. Nothing is ever changed on the mail provider. */
  delete(ownerId: string, accountId: string): void {
    this.getRow(ownerId, accountId);
    this.db.delete(imapAccounts).where(and(eq(imapAccounts.id, accountId), eq(imapAccounts.ownerUserId, ownerId))).run();
    this.ctx.activity.abort(`account:${accountId}`);
    this.ctx.pool.closeAccount(accountId);
  }

  /** Folder list for the owner in the web UI; unrestricted so they can choose the allowed set. */
  async folders(ownerId: string, accountId: string): Promise<FolderDto[]> {
    const row = this.getRow(ownerId, accountId);
    this.ctx.limiter.consume(`folders:${ownerId}`, 30);
    const signal = AbortSignal.timeout(this.ctx.config.TOOL_DEADLINE_MS);
    return this.ctx.pool.run(this.poolTarget(row), signal, (connection) => connection.list());
  }

  visibleFolders(row: AccountRow, folders: FolderDto[]): FolderDto[] {
    return folders.filter((folder) => isFolderAllowed(row, folder.path));
  }
}
