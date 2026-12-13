import { AppError } from '../../shared/errors';
import { ReadOnlyImapConnection, type ImapLogin } from './connection';
import { mapImapError } from './errors';

export interface PoolTarget {
  ownerId: string;
  accountId: string;
  revision: number;
  /** Resolves and validates the address again and decrypts the password just in time. */
  login(): Promise<ImapLogin>;
}

interface Slot {
  ownerId: string;
  accountId: string;
  idle: { connection: ReadOnlyImapConnection; timer: NodeJS.Timeout }[];
  busy: Set<ReadOnlyImapConnection>;
  opening: number;
  waiters: (() => void)[];
  authFailedUntil: number;
  closed: boolean;
}

const IDLE_MS = 60_000;
const MAX_WAITERS = 10;
const AUTH_BACKOFF_MS = 60_000;

export class ImapPool {
  private readonly slots = new Map<string, Slot>();

  constructor(private readonly perAccount: number) {}

  /** Runs one read-only operation, retrying once when the connection itself broke. */
  async run<T>(
    target: PoolTarget,
    signal: AbortSignal,
    work: (connection: ReadOnlyImapConnection) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.attempt(target, signal, work);
      } catch (error) {
        if (signal.aborted) throw new AppError('IMAP_TIMEOUT', 'The request was cancelled or timed out');
        const mapped = mapImapError(error);
        if (attempt > 1 || mapped.code !== 'PROVIDER_UNAVAILABLE') throw mapped;
      }
    }
  }

  private async attempt<T>(
    target: PoolTarget,
    signal: AbortSignal,
    work: (connection: ReadOnlyImapConnection) => Promise<T>,
  ): Promise<T> {
    const slot = this.slot(target);
    const connection = await this.acquire(slot, target, signal);
    // Destroying the socket is the only reliable way to cancel an IMAP command in flight.
    const abort = () => connection.destroy();
    signal.addEventListener('abort', abort, { once: true });
    try {
      signal.throwIfAborted();
      return await work(connection);
    } finally {
      signal.removeEventListener('abort', abort);
      this.release(slot, connection);
    }
  }

  private slot(target: PoolTarget): Slot {
    const key = `${target.ownerId}:${target.accountId}:${target.revision}`;
    let slot = this.slots.get(key);
    if (!slot) {
      slot = {
        ownerId: target.ownerId,
        accountId: target.accountId,
        idle: [],
        busy: new Set(),
        opening: 0,
        waiters: [],
        authFailedUntil: 0,
        closed: false,
      };
      this.slots.set(key, slot);
    }
    return slot;
  }

  private async acquire(slot: Slot, target: PoolTarget, signal: AbortSignal): Promise<ReadOnlyImapConnection> {
    for (;;) {
      signal.throwIfAborted();
      if (slot.closed) throw new AppError('PROVIDER_UNAVAILABLE', 'The account connection was closed');
      const idle = slot.idle.pop();
      if (idle) {
        clearTimeout(idle.timer);
        if (!idle.connection.usable) continue;
        slot.busy.add(idle.connection);
        return idle.connection;
      }
      if (slot.busy.size + slot.opening < this.perAccount) break;
      if (slot.waiters.length >= MAX_WAITERS) throw new AppError('RATE_LIMITED', 'Too many requests for this account');
      await this.wait(slot, signal);
    }
    if (slot.authFailedUntil > Date.now()) {
      throw new AppError('IMAP_AUTH_FAILED', 'The mail server rejected the credentials recently; not retrying yet');
    }
    slot.opening += 1;
    try {
      const connection = await ReadOnlyImapConnection.connect(await target.login(), signal);
      if (slot.closed) {
        connection.destroy();
        throw new AppError('PROVIDER_UNAVAILABLE', 'The account connection was closed');
      }
      slot.busy.add(connection);
      return connection;
    } catch (error) {
      if (error instanceof AppError && error.code === 'IMAP_AUTH_FAILED') slot.authFailedUntil = Date.now() + AUTH_BACKOFF_MS;
      slot.waiters.shift()?.();
      throw error;
    } finally {
      slot.opening -= 1;
    }
  }

  private wait(slot: Slot, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const wake = () => {
        signal.removeEventListener('abort', cancel);
        resolve();
      };
      const cancel = () => {
        const index = slot.waiters.indexOf(wake);
        if (index >= 0) slot.waiters.splice(index, 1);
        reject(new AppError('IMAP_TIMEOUT', 'The request was cancelled or timed out'));
      };
      slot.waiters.push(wake);
      signal.addEventListener('abort', cancel, { once: true });
    });
  }

  private release(slot: Slot, connection: ReadOnlyImapConnection): void {
    slot.busy.delete(connection);
    if (slot.closed || !connection.usable) {
      connection.destroy();
    } else {
      const entry = {
        connection,
        timer: setTimeout(() => {
          const index = slot.idle.indexOf(entry);
          if (index >= 0) slot.idle.splice(index, 1);
          void connection.logout();
        }, IDLE_MS),
      };
      entry.timer.unref();
      slot.idle.push(entry);
    }
    slot.waiters.shift()?.();
  }

  private close(matches: (slot: Slot) => boolean): void {
    for (const [key, slot] of this.slots) {
      if (!matches(slot)) continue;
      this.slots.delete(key);
      slot.closed = true;
      for (const { connection, timer } of slot.idle.splice(0)) {
        clearTimeout(timer);
        void connection.logout();
      }
      for (const connection of slot.busy) connection.destroy();
      for (const wake of slot.waiters.splice(0)) wake();
    }
  }

  closeAccount(accountId: string): void {
    this.close((slot) => slot.accountId === accountId);
  }

  closeUser(userId: string): void {
    this.close((slot) => slot.ownerId === userId);
  }

  closeAll(): void {
    this.close(() => true);
  }

  get waitingRequests(): number {
    let total = 0;
    for (const slot of this.slots.values()) total += slot.waiters.length;
    return total;
  }

  get activeConnections(): number {
    let total = 0;
    for (const slot of this.slots.values()) total += slot.busy.size + slot.idle.length;
    return total;
  }
}
