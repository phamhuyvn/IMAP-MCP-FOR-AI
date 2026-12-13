import type { MessageRef } from '@mailgateway/contracts';
import type { ReadOnlyMailbox } from '../imap/connection';
import { analyzeStructure } from '../imap/structure';
import { assertFresh, readBody } from './read';
import { sender, SUMMARY_QUERY, toSummary } from './summary';

/** Enough to reach the visible text of most HTML mail without downloading all of it. */
const PREVIEW_BYTES = 64 * 1024;

export interface Preview {
  subject: string | null;
  from: string | null;
  date: string | null;
  preview: string;
}

/** The first characters of several messages of one folder; missing messages are simply absent. */
export async function previewMessages(
  mailbox: ReadOnlyMailbox,
  refs: MessageRef[],
  maxChars: number,
  signal: AbortSignal,
): Promise<Map<number, Preview>> {
  const first = refs[0]!;
  assertFresh(mailbox, first);
  const messages = await mailbox.fetch(refs.map((ref) => ref.uid), SUMMARY_QUERY);
  const previews = new Map<number, Preview>();
  for (const message of messages) {
    signal.throwIfAborted();
    const summary = toSummary(first.account_id, first.folder, first.uid_validity, message);
    const parts = analyzeStructure(message.bodyStructure);
    const { body } = await readBody(mailbox, message.uid, parts, maxChars * 4, PREVIEW_BYTES);
    previews.set(message.uid, {
      subject: summary.subject,
      from: sender(summary.from),
      date: summary.internal_date,
      preview: body.replace(/\s+/g, ' ').trim().slice(0, maxChars),
    });
  }
  return previews;
}
