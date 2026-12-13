import type { MessageRef, ToolOutput } from '@mailgateway/contracts';
import { AppError } from '../../shared/errors';
import type { ReadOnlyImapConnection } from '../imap/connection';
import { analyzeStructure } from '../imap/structure';
import { fetchMessage } from '../messages/read';
import { UNTRUSTED_NOTICE } from '../messages/summary';
import type { ParserKind } from './extract';
import type { ParserSandbox } from './sandbox';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_ENCODED_BYTES = 15 * 1024 * 1024;
const MAX_IMAGE_BYTES = 1024 * 1024;

export interface AttachmentRead {
  output: ToolOutput<'read_attachment'>;
  image?: { data: string; mimeType: 'image/png' | 'image/jpeg' };
}

export async function listAttachments(connection: ReadOnlyImapConnection, ref: MessageRef) {
  const message = await connection.withMailbox(ref.folder, (mailbox) => fetchMessage(mailbox, ref));
  return analyzeStructure(message.bodyStructure).attachments.map(({ attachment_id, filename, mime, size }) => ({
    attachment_id,
    filename,
    mime,
    size,
  }));
}

/** The content decides the parser; the declared type and extension only break ties. */
export function detectFormat(data: Buffer, mime: string, filename: string | null): ParserKind | 'png' | 'jpeg' | null {
  const extension = filename?.toLowerCase().split('.').pop() ?? '';
  const head = data.subarray(0, 8);
  if (head.subarray(0, 5).toString() === '%PDF-') return 'pdf';
  if (head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'png';
  if (head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpeg';
  if (head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    if (extension === 'docx' || mime.includes('wordprocessingml')) return 'docx';
    if (extension === 'xlsx' || mime.includes('spreadsheetml')) return 'xlsx';
    return null;
  }
  // Binary formats (executables, legacy Office, archives) are never treated as text.
  if (data.subarray(0, 4096).includes(0) && !head.subarray(0, 2).equals(Buffer.from([0xff, 0xfe]))) return null;
  if (mime === 'message/rfc822' || extension === 'eml') return 'eml';
  if (mime === 'text/html' || extension === 'html' || extension === 'htm') return 'html';
  if (mime.startsWith('text/') || ['txt', 'csv', 'log', 'md'].includes(extension)) return 'text';
  return null;
}

export async function readAttachment(
  connection: ReadOnlyImapConnection,
  sandbox: ParserSandbox,
  ref: MessageRef,
  attachmentId: string,
  maxChars: number,
  signal: AbortSignal,
): Promise<AttachmentRead> {
  const tooLarge = () => new AppError('ATTACHMENT_TOO_LARGE', 'The attachment exceeds the 10 MiB limit');
  const { meta, data } = await connection.withMailbox(ref.folder, async (mailbox) => {
    const message = await fetchMessage(mailbox, ref);
    const meta = analyzeStructure(message.bodyStructure).attachments.find((item) => item.attachment_id === attachmentId);
    if (!meta) throw new AppError('NOT_FOUND', 'Attachment not found');
    if (meta.encodedSize > MAX_ENCODED_BYTES) throw tooLarge();
    const data = await mailbox.download(ref.uid, meta.attachment_id, MAX_ATTACHMENT_BYTES + 1);
    if (!data) throw new AppError('NOT_FOUND', 'Attachment not found');
    if (data.length > MAX_ATTACHMENT_BYTES) throw tooLarge();
    return { meta, data };
  });

  const base = {
    content_notice: UNTRUSTED_NOTICE,
    attachment_id: meta.attachment_id,
    filename: meta.filename,
    mime: meta.mime,
    extracted_text: null,
    truncated: false,
  };
  const format = detectFormat(data, meta.mime, meta.filename);
  if (format === null) {
    return {
      output: { ...base, format: 'metadata_only', warnings: ['UNSUPPORTED_FORMAT: the file was not opened or extracted'] },
    };
  }
  if (format === 'png' || format === 'jpeg') {
    if (data.length > MAX_IMAGE_BYTES) {
      return { output: { ...base, format: 'metadata_only', warnings: ['ATTACHMENT_TOO_LARGE: image over 1 MiB is not returned'] } };
    }
    return {
      output: { ...base, format: 'image', warnings: [] },
      image: { data: data.toString('base64'), mimeType: `image/${format}` },
    };
  }
  const extraction = await sandbox.extract(format, data, meta.charset, maxChars, signal);
  return {
    output: {
      ...base,
      format: 'text',
      extracted_text: extraction.text,
      truncated: extraction.truncated,
      warnings: extraction.warnings,
    },
  };
}
