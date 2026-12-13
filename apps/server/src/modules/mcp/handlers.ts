import {
  BODY_MAX_CHARS,
  type McpToolName,
  type MessageRef,
  type ToolInput,
  type ToolOutput,
} from '@mailgateway/contracts';
import { AppError, toAppError } from '../../shared/errors';
import type { AccountRow } from '../accounts/types';
import type { AccountsService } from '../accounts/service';
import { listAttachments, readAttachment } from '../attachments/service';
import type { AppContext } from '../context';
import type { ReadOnlyImapConnection } from '../imap/connection';
import type { KeyPrincipal } from '../keys/service';
import { extract } from '../messages/extract';
import { previewMessages } from '../messages/preview';
import { readMessage } from '../messages/read';
import { byDate, searchMessages } from '../messages/search';
import { summarize } from '../messages/stats';
import { toListItem, UNTRUSTED_NOTICE } from '../messages/summary';
import { getThread } from '../messages/thread';

const AGGREGATE_MAX_CHARS = 80_000;
/** Headers counted by one email_stats call, and candidates shared by one search over all accounts. */
const STATS_MAX = 3000;
const SHARED_CANDIDATES = 5000;
const SHARED_CHUNKS = 60;

export interface Call {
  principal: KeyPrincipal;
  requestId: string;
  signal: AbortSignal;
  accountId?: string;
}

export interface Outcome<K extends McpToolName> {
  output: ToolOutput<K>;
  image?: { data: string; mimeType: string } | undefined;
}

/** What a handler may reach. ToolService implements it: the only place that decides what a key may see. */
export interface ToolAccess {
  /** Accounts in the key's grant that its user owns, enabled or not. */
  granted(call: Call): AccountRow[];
  /** One usable account of the grant, or an error. */
  account(call: Call, accountId: string): AccountRow;
  folder(account: AccountRow, folder: string): void;
  refAccount(call: Call, ref: MessageRef): AccountRow;
  imap<T>(call: Call, account: AccountRow, work: (connection: ReadOnlyImapConnection) => Promise<T>): Promise<T>;
}

export type ToolHandlers = { [K in McpToolName]: (call: Call, input: ToolInput<K>) => Promise<Outcome<K>> };

const maskUsername = (username: string) => {
  const [local = '', domain] = username.split('@');
  return `${local.slice(0, 2)}***${domain ? `@${domain}` : ''}`;
};

function failedPreview(ref: MessageRef, error: unknown, call: Call): ToolOutput<'preview_emails'>['results'][number] {
  const { code, message, retryable } = toAppError(error);
  return { ref, subject: null, from: null, date: null, preview: '', error: { code, message, retryable, request_id: call.requestId } };
}

export function createHandlers(ctx: AppContext, accounts: AccountsService, access: ToolAccess): ToolHandlers {
  function search(
    call: Call,
    tool: 'list_emails' | 'search_emails',
    input: ToolInput<'search_emails'>,
  ) {
    const account = access.account(call, input.account_id);
    input.folders.forEach((folder) => access.folder(account, folder));
    return access.imap(call, account, (connection) =>
      searchMessages(
        connection,
        ctx.sealer,
        {
          binding: { keyId: call.principal.keyId, accountId: account.id, revision: account.revision, tool },
          folders: [...new Set(input.folders)],
          filters: input.filters,
          limit: input.limit,
          sort: input.sort,
          cursor: input.cursor,
        },
        call.signal,
      ),
    );
  }

  return {
    list_accounts: async (call) => ({
      output: {
        accounts: access
          .granted(call)
          .map((row) => ({
            account_id: row.id,
            display_name: row.displayName,
            username_masked: maskUsername(row.username),
            status: !row.enabled ? 'disabled' : row.lastTestStatus === 'ok' ? 'active' : 'error',
          })),
      },
    }),
    list_folders: async (call, input) => {
      const account = access.account(call, input.account_id);
      const folders = await access.imap(call, account, (connection) => connection.list());
      return { output: { folders: accounts.visibleFolders(account, folders) } };
    },
    get_folder_status: async (call, input) => {
      const account = access.account(call, input.account_id);
      access.folder(account, input.folder);
      const status = await access.imap(call, account, (connection) => connection.status(input.folder));
      return {
        output: { exists: status.exists, unseen: status.unseen, uid_validity: status.uidValidity, uid_next: status.uidNext },
      };
    },
    list_emails: async (call, input) => {
      const result = await search(call, 'list_emails', {
        account_id: input.account_id,
        folders: [input.folder],
        filters: {},
        limit: input.limit,
        sort: input.sort,
        detail: input.detail,
        cursor: input.cursor,
      });
      return {
        output: {
          content_notice: UNTRUSTED_NOTICE,
          items: result.items.map((item) => toListItem(item, input.detail)),
          next_cursor: result.next_cursor,
          truncated: result.next_cursor !== null,
        },
      };
    },
    search_emails: async (call, input) => {
      const result = await search(call, 'search_emails', input);
      return {
        output: {
          content_notice: UNTRUSTED_NOTICE,
          items: result.items.map((item) => toListItem(item, input.detail)),
          next_cursor: result.next_cursor,
          truncated: result.next_cursor !== null,
          warnings: result.warnings,
          searched_folders: [...new Set(input.folders)],
          coverage: {
            complete: result.next_cursor === null,
            order: input.sort === 'oldest' ? 'uid_asc_per_folder' : 'uid_desc_per_folder',
          },
        },
      };
    },
    search_all_accounts: async (call, input) => {
      const granted = access.granted(call).filter((row) => row.enabled);
      const share = Math.max(1, granted.length);
      const found: Awaited<ReturnType<typeof searchMessages>>['items'] = [];
      const accounts: ToolOutput<'search_all_accounts'>['accounts'] = [];
      const warnings = new Set<string>();
      for (const row of granted) {
        try {
          const account = access.account(call, row.id);
          input.folders.forEach((folder) => access.folder(account, folder));
          const result = await access.imap(call, account, (connection) =>
            searchMessages(
              connection,
              ctx.sealer,
              {
                // Bound like search_emails, so that tool can continue one account from here.
                binding: { keyId: call.principal.keyId, accountId: account.id, revision: account.revision, tool: 'search_emails' },
                folders: [...new Set(input.folders)],
                filters: input.filters,
                limit: Math.ceil(input.limit / share),
                sort: input.sort,
                budget: {
                  candidates: Math.ceil(SHARED_CANDIDATES / share),
                  chunks: Math.max(3, Math.ceil(SHARED_CHUNKS / share)),
                },
              },
              call.signal,
            ),
          );
          found.push(...result.items);
          result.warnings.forEach((warning) => warnings.add(warning));
          accounts.push({ account_id: account.id, next_cursor: result.next_cursor, error: null });
        } catch (error) {
          call.signal.throwIfAborted();
          const { code, message, retryable } = toAppError(error);
          accounts.push({ account_id: row.id, next_cursor: null, error: { code, message, retryable, request_id: call.requestId } });
        }
      }
      // Several accounts were touched, so the audit entry names none.
      call.accountId = undefined;
      found.sort(byDate(input.sort === 'oldest'));
      return {
        output: {
          content_notice: UNTRUSTED_NOTICE,
          items: found.map((item) => toListItem(item, input.detail)),
          accounts,
          complete: accounts.every((a) => !a.next_cursor && !a.error),
          warnings: [...warnings],
        },
      };
    },
    email_stats: async (call, input) => {
      const account = access.account(call, input.account_id);
      access.folder(account, input.folder);
      const result = await access.imap(call, account, (connection) =>
        searchMessages(
          connection,
          ctx.sealer,
          {
            binding: { keyId: call.principal.keyId, accountId: account.id, revision: account.revision, tool: 'email_stats' },
            folders: [input.folder],
            filters: input.filters,
            limit: STATS_MAX,
            budget: { candidates: STATS_MAX, chunks: SHARED_CHUNKS },
          },
          call.signal,
        ),
      );
      return {
        output: {
          content_notice: UNTRUSTED_NOTICE,
          ...summarize(result.items),
          complete: result.next_cursor === null,
          warnings: result.next_cursor
            ? [...result.warnings, 'Only the newest matches were counted; narrow since/before for exact totals']
            : result.warnings,
        },
      };
    },
    preview_emails: async (call, { refs, max_chars }) => {
      // One mailbox open and one header fetch per folder, whatever the number of messages.
      const groups = new Map<string, MessageRef[]>();
      for (const ref of refs) {
        const key = JSON.stringify([ref.account_id, ref.folder, ref.uid_validity]);
        groups.set(key, [...(groups.get(key) ?? []), ref]);
      }
      const results = new Map<MessageRef, ToolOutput<'preview_emails'>['results'][number]>();
      for (const group of groups.values()) {
        call.signal.throwIfAborted();
        const first = group[0]!;
        try {
          const account = access.refAccount(call, first);
          const previews = await access.imap(call, account, (connection) =>
            connection.withMailbox(first.folder, (mailbox) => previewMessages(mailbox, group, max_chars, call.signal)),
          );
          for (const ref of group) {
            const preview = previews.get(ref.uid);
            if (preview) results.set(ref, { ref, ...preview, error: null });
            else results.set(ref, failedPreview(ref, new AppError('MESSAGE_NOT_FOUND', 'The message no longer exists'), call));
          }
        } catch (error) {
          call.signal.throwIfAborted();
          for (const ref of group) results.set(ref, failedPreview(ref, error, call));
        }
      }
      return { output: { content_notice: UNTRUSTED_NOTICE, results: refs.map((ref) => results.get(ref)!) } };
    },
    extract_from_email: async (call, { ref, kinds }) => {
      const account = access.refAccount(call, ref);
      const email = await access.imap(call, account, (connection) =>
        connection.withMailbox(ref.folder, (mailbox) => readMessage(mailbox, ref, BODY_MAX_CHARS)),
      );
      return {
        output: {
          content_notice: UNTRUSTED_NOTICE,
          subject: email.subject,
          matches: extract(`${email.subject ?? ''}\n${email.body_text}`, kinds),
          truncated: email.truncated,
        },
      };
    },
    read_email: async (call, { ref, max_chars }) => {
      const account = access.refAccount(call, ref);
      const email = await access.imap(call, account, (connection) =>
        connection.withMailbox(ref.folder, (mailbox) => readMessage(mailbox, ref, max_chars)),
      );
      return { output: { content_notice: UNTRUSTED_NOTICE, ...email } };
    },
    read_emails_batch: async (call, { refs, max_chars_per_email }) => {
      const results: ToolOutput<'read_emails_batch'>['results'] = [];
      let remaining = AGGREGATE_MAX_CHARS;
      for (const ref of refs) {
        call.signal.throwIfAborted();
        try {
          const account = access.refAccount(call, ref);
          const maxChars = Math.min(max_chars_per_email, remaining);
          const email = await access.imap(call, account, (connection) =>
            connection.withMailbox(ref.folder, (mailbox) => readMessage(mailbox, ref, maxChars)),
          );
          remaining -= email.body_text.length;
          results.push({ ref, email, error: null });
        } catch (error) {
          const { code, message, retryable } = toAppError(error);
          results.push({ ref, email: null, error: { code, message, retryable, request_id: call.requestId } });
        }
      }
      return { output: { content_notice: UNTRUSTED_NOTICE, results } };
    },
    get_email_thread: async (call, { ref, folders, limit }) => {
      const account = access.refAccount(call, ref);
      const searched = [...new Set(folders ?? [ref.folder])];
      searched.forEach((folder) => access.folder(account, folder));
      return {
        output: await access.imap(call, account, (connection) => getThread(connection, ref, searched, limit, call.signal)),
      };
    },
    list_attachments: async (call, { ref }) => {
      const account = access.refAccount(call, ref);
      const attachments = await access.imap(call, account, (connection) => listAttachments(connection, ref));
      return { output: { content_notice: UNTRUSTED_NOTICE, attachments } };
    },
    read_attachment: async (call, { ref, attachment_id, max_chars }) => {
      const account = access.refAccount(call, ref);
      return access.imap(call, account, (connection) =>
        readAttachment(connection, ctx.sandbox, ref, attachment_id, max_chars, call.signal),
      );
    },
  };
}
