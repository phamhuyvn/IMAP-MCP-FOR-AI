import { ImapFlow, type FetchMessageObject, type FetchQueryObject, type SearchObject } from 'imapflow';
import type { TlsMode } from '@mailgateway/contracts';
import type { DialTarget } from '../../infrastructure/egress/policy';
import { AppError } from '../../shared/errors';
import { mapImapError } from './errors';

export interface ImapLogin {
  target: DialTarget;
  tlsMode: TlsMode;
  username: string;
  password: string;
  connectTimeoutMs: number;
  socketTimeoutMs: number;
}

export interface FolderInfo {
  path: string;
  name: string;
  special_use: string | null;
  selectable: boolean;
}

export interface FolderStatus {
  exists: number;
  unseen: number | null;
  uidValidity: string;
  uidNext: number;
}

/** A folder opened with EXAMINE. Every body read uses BODY.PEEK. */
export interface ReadOnlyMailbox {
  uidValidity: string;
  uidNext: number;
  exists: number;
  search(query: SearchObject): Promise<number[]>;
  fetch(uids: number[], query: FetchQueryObject): Promise<FetchMessageObject[]>;
  download(uid: number, part: string, maxBytes: number): Promise<Buffer | null>;
}

/**
 * The only IMAP surface in the gateway: connect, list, status, search, fetch, download, logout.
 * The underlying client is private, so no code outside this file can issue another command.
 */
export class ReadOnlyImapConnection {
  private constructor(private readonly client: ImapFlow) {}

  static async connect(login: ImapLogin, signal?: AbortSignal): Promise<ReadOnlyImapConnection> {
    signal?.throwIfAborted();
    const starttls = login.tlsMode === 'starttls';
    const client = new ImapFlow({
      // The socket goes to the verified IP while SNI and certificate checks use the host name.
      host: login.target.address,
      port: login.target.port,
      ...(login.target.servername ? { servername: login.target.servername } : {}),
      secure: !starttls,
      ...(starttls ? { doSTARTTLS: true } : {}),
      auth: { user: login.username, pass: login.password },
      tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
      logger: false,
      disableAutoIdle: true,
      connectionTimeout: login.connectTimeoutMs,
      greetingTimeout: login.connectTimeoutMs,
      socketTimeout: login.socketTimeoutMs,
    });
    // Socket errors surface through the pending command; without a listener they would crash.
    client.on('error', () => undefined);
    const abort = () => client.close();
    signal?.addEventListener('abort', abort, { once: true });
    try {
      await client.connect();
      signal?.throwIfAborted();
      return new ReadOnlyImapConnection(client);
    } catch (error) {
      client.close();
      throw signal?.aborted ? new AppError('IMAP_TIMEOUT', 'The request was cancelled') : mapImapError(error);
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }

  get usable(): boolean {
    return this.client.usable;
  }

  async list(): Promise<FolderInfo[]> {
    const folders = await this.client.list();
    return folders.map((folder) => ({
      path: folder.path,
      name: folder.name,
      special_use: folder.specialUse ?? null,
      selectable: !folder.flags?.has('\\Noselect') && !folder.flags?.has('\\NonExistent'),
    }));
  }

  async status(path: string): Promise<FolderStatus> {
    const status = await this.client.status(path, { messages: true, unseen: true, uidNext: true, uidValidity: true });
    if (!status || status.uidValidity === undefined) throw new AppError('NOT_FOUND', 'Folder not found');
    return {
      exists: status.messages ?? 0,
      unseen: status.unseen ?? null,
      uidValidity: status.uidValidity.toString(),
      uidNext: status.uidNext ?? 1,
    };
  }

  async withMailbox<T>(path: string, work: (mailbox: ReadOnlyMailbox) => Promise<T>): Promise<T> {
    const lock = await this.client.getMailboxLock(path, { readOnly: true });
    try {
      const mailbox = this.client.mailbox;
      if (!mailbox || !mailbox.readOnly) {
        throw new AppError('PROVIDER_UNAVAILABLE', 'The server did not open the folder read-only');
      }
      return await work({
        uidValidity: mailbox.uidValidity.toString(),
        uidNext: mailbox.uidNext,
        exists: mailbox.exists,
        search: async (query) => {
          const result = await this.client.search(query, { uid: true });
          if (!result) throw new AppError('PROVIDER_UNAVAILABLE', 'The mail server rejected the search');
          return result;
        },
        fetch: async (uids, query) => {
          if (uids.length === 0) return [];
          return this.client.fetchAll(uids.join(','), { ...query, uid: true }, { uid: true });
        },
        download: async (uid, part, maxBytes) => {
          const download = await this.client.download(String(uid), part, { uid: true, maxBytes });
          if (!download.content) return null;
          const chunks: Buffer[] = [];
          for await (const chunk of download.content) chunks.push(chunk as Buffer);
          return Buffer.concat(chunks);
        },
      });
    } finally {
      lock.release();
    }
  }

  /** LOGOUT never expunges: no folder is ever selected read-write. */
  async logout(): Promise<void> {
    try {
      await this.client.logout();
    } catch {
      this.client.close();
    }
  }

  destroy(): void {
    this.client.close();
  }
}
