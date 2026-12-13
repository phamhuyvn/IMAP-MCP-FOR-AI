import type { FetchMessageObject, SearchObject } from 'imapflow';
import type { MessageRef, ToolOutput } from '@mailgateway/contracts';
import type { ReadOnlyImapConnection } from '../imap/connection';
import { fetchMessage, readMessage } from './read';
import { SUMMARY_QUERY, toSummary, UNTRUSTED_NOTICE } from './summary';

const MAX_IDS = 20;
const MAX_PER_FOLDER = 100;
const CHARS_PER_MESSAGE = 4000;
const THREAD_HEADERS = { headers: ['references', 'in-reply-to'], threadId: true };

type Thread = ToolOutput<'get_email_thread'>;

function messageIds(message: FetchMessageObject): string[] {
  const header = message.headers?.toString('utf8') ?? '';
  const ids = `${message.envelope?.messageId ?? ''} ${message.envelope?.inReplyTo ?? ''} ${header}`.match(/<[^<>\s]{1,250}>/g);
  return ids ?? [];
}

const normalizeSubject = (subject: string | undefined) =>
  (subject ?? '')
    .replace(/^(\s*(re|fw|fwd|trả lời|tr|chuyển tiếp)\s*(\[\d+\])?\s*:)+/i, '')
    .trim()
    .toLowerCase();

export async function getThread(
  connection: ReadOnlyImapConnection,
  ref: MessageRef,
  folders: string[],
  limit: number,
  signal: AbortSignal,
): Promise<Thread> {
  const root = await connection.withMailbox(ref.folder, (mailbox) => fetchMessage(mailbox, ref, THREAD_HEADERS));
  const found = new Map<string, FetchMessageObject & { folder: string; uidValidity: string }>();
  const ids = new Set(messageIds(root));
  let limited = false;

  const collect = async (criteria: SearchObject, accept: (message: FetchMessageObject) => boolean = () => true) => {
    for (const folder of folders) {
      signal.throwIfAborted();
      await connection.withMailbox(folder, async (mailbox) => {
        if (mailbox.exists === 0) return;
        const uids = (await mailbox.search(criteria)).sort((a, b) => b - a);
        if (uids.length > MAX_PER_FOLDER) limited = true;
        for (const message of await mailbox.fetch(uids.slice(0, MAX_PER_FOLDER), { ...SUMMARY_QUERY, ...THREAD_HEADERS })) {
          if (accept(message)) {
            found.set(`${folder}\u0000${message.uid}`, { ...message, folder, uidValidity: mailbox.uidValidity });
          }
        }
      });
    }
  };

  let method: Thread['match_method'] = 'single';
  if (root.threadId) {
    await collect({ threadId: root.threadId });
    method = 'provider_thread_id';
  } else if (ids.size > 0) {
    // Two rounds: the second follows ids discovered in the first.
    const searched = new Set<string>();
    for (let round = 0; round < 2; round += 1) {
      const fresh = [...ids].filter((id) => !searched.has(id)).slice(0, MAX_IDS - searched.size);
      if (fresh.length === 0) break;
      fresh.forEach((id) => searched.add(id));
      await collect({
        or: fresh.flatMap((id) =>
          ['message-id', 'references', 'in-reply-to'].map((name): SearchObject => ({ header: { [name]: id } })),
        ),
      });
      for (const message of found.values()) messageIds(message).forEach((id) => ids.add(id));
    }
    if (ids.size > MAX_IDS) limited = true;
    method = 'references';
  }

  const others = () =>
    [...found.values()].filter((m) => !(m.folder === ref.folder && m.uid === ref.uid) && m.envelope?.messageId !== root.envelope?.messageId);
  const subject = normalizeSubject(root.envelope?.subject);
  if (others().length === 0 && subject) {
    await collect({ subject }, (message) => normalizeSubject(message.envelope?.subject) === subject);
    method = others().length > 0 ? 'subject_heuristic' : 'single';
  } else if (others().length === 0) {
    method = 'single';
  }

  // The requested message always wins when the same Message-ID also exists in another folder.
  const rootEntry = { ...root, folder: ref.folder, uidValidity: ref.uid_validity };
  const unique = new Map<string, typeof rootEntry>();
  for (const message of [rootEntry, ...found.values()]) {
    const key = message.envelope?.messageId ?? `${message.folder}\u0000${message.uid}`;
    if (!unique.has(key)) unique.set(key, message);
  }
  const ordered = [...unique.values()].sort(
    (a, b) => new Date(a.internalDate ?? 0).getTime() - new Date(b.internalDate ?? 0).getTime(),
  );
  if (ordered.length > limit) limited = true;
  const selected = ordered.slice(-limit);

  const messages: Thread['messages'] = [];
  for (const entry of selected) {
    signal.throwIfAborted();
    const summary = toSummary(ref.account_id, entry.folder, entry.uidValidity, entry);
    const content = await connection.withMailbox(entry.folder, (mailbox) =>
      readMessage(mailbox, summary.ref, CHARS_PER_MESSAGE),
    );
    messages.push({ ...summary, body_text: content.body_text, truncated: content.truncated });
  }

  const warnings: string[] = [];
  if (method === 'subject_heuristic') warnings.push('Matched by subject only; these messages may be unrelated');
  warnings.push(`Only the listed folders were searched: ${folders.join(', ')}`);
  return {
    content_notice: UNTRUSTED_NOTICE,
    messages,
    match_method: method,
    confidence: method === 'provider_thread_id' || method === 'references' || method === 'single' ? 'high' : 'low',
    completeness: limited || method === 'subject_heuristic' ? 'partial' : 'complete_within_folders',
    warnings,
  };
}
