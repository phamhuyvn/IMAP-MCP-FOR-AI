import { convert } from 'html-to-text';
import type { EmailContent, MessageRef } from '@mailgateway/contracts';
import { AppError } from '../../shared/errors';
import type { ReadOnlyMailbox } from '../imap/connection';
import { analyzeStructure } from '../imap/structure';
import { addresses, SUMMARY_QUERY, toSummary } from './summary';

const MAX_PART_BYTES = 2 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES = 1024 * 1024;
const MAX_BODY_PARTS = 5;

export function htmlToPlainText(html: string): string {
  return convert(html, {
    wordwrap: false,
    selectors: [{ selector: 'img', format: 'skip' }],
    limits: { maxInputLength: MAX_DOWNLOAD_BYTES, maxDepth: 40, maxChildNodes: 5000 },
  });
}

export function assertFresh(mailbox: ReadOnlyMailbox, ref: MessageRef): void {
  if (mailbox.uidValidity !== ref.uid_validity) {
    throw new AppError('STALE_MESSAGE_REF', 'The folder changed on the server; search again for a new reference');
  }
}

export async function fetchMessage(mailbox: ReadOnlyMailbox, ref: MessageRef, extra: object = {}) {
  assertFresh(mailbox, ref);
  const [message] = await mailbox.fetch([ref.uid], { ...SUMMARY_QUERY, ...extra });
  if (!message || message.uid !== ref.uid) throw new AppError('MESSAGE_NOT_FOUND', 'The message no longer exists');
  return message;
}

export async function readMessage(mailbox: ReadOnlyMailbox, ref: MessageRef, maxChars: number): Promise<EmailContent> {
  const message = await fetchMessage(mailbox, ref);
  const parts = analyzeStructure(message.bodyStructure);
  const { body, truncated, warnings, format } = await readBody(mailbox, ref.uid, parts, maxChars);
  return {
    ...toSummary(ref.account_id, ref.folder, ref.uid_validity, message),
    cc: addresses(message.envelope?.cc),
    body_text: body,
    body_format: format,
    attachments: parts.attachments.map(({ attachment_id, filename, mime, size }) => ({ attachment_id, filename, mime, size })),
    truncated,
    warnings,
  };
}

/** Text of the body parts, preferring plain text; never downloads more than `maxBytes` of one part. */
export async function readBody(
  mailbox: ReadOnlyMailbox,
  uid: number,
  parts: ReturnType<typeof analyzeStructure>,
  maxChars: number,
  maxBytes = MAX_DOWNLOAD_BYTES,
) {
  const usePlain = parts.plain.length > 0;
  const bodies = (usePlain ? parts.plain : parts.html).slice(0, MAX_BODY_PARTS);
  const warnings: string[] = [];
  let body = '';
  let truncated = false;
  for (const part of bodies) {
    if (body.length > maxChars) break;
    // A partial download is fine for a preview, so only full reads skip oversized parts.
    if (maxBytes === MAX_DOWNLOAD_BYTES && part.encodedSize > MAX_PART_BYTES) {
      warnings.push(`BODY_PART_TOO_LARGE: a ${part.encodedSize} byte body part was not downloaded`);
      truncated = true;
      continue;
    }
    const data = await mailbox.download(uid, part.part, maxBytes);
    if (!data) continue;
    if (data.length >= maxBytes) truncated = true;
    const text = data.toString('utf8');
    body += (body ? '\n\n' : '') + (usePlain ? text : htmlToPlainText(text));
  }
  if (body.length > maxChars) {
    body = body.slice(0, maxChars);
    truncated = true;
  }
  const format = bodies.length === 0 ? ('none' as const) : usePlain ? ('plain' as const) : ('html_converted' as const);
  return { body, truncated, warnings, format };
}
