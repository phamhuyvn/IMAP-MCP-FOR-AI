import type { MessageStructureObject } from 'imapflow';
import type { AttachmentMeta } from '@mailgateway/contracts';

const MAX_PARTS = 200;
const MAX_DEPTH = 12;

export interface BodyPart {
  part: string;
  mime: string;
  encodedSize: number;
  charset: string | null;
}

export interface MessageParts {
  plain: BodyPart[];
  html: BodyPart[];
  attachments: (AttachmentMeta & { encodedSize: number; charset: string | null })[];
}

export function cleanFilename(value: string | undefined): string | null {
  if (!value) return null;
  const base = value
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '')
    .split(/[/\\]/)
    .pop()!
    .replace(/^\.+/, '')
    .slice(0, 200);
  return base || null;
}

/** Splits BODYSTRUCTURE into readable body parts and attachments without downloading anything. */
export function analyzeStructure(root: MessageStructureObject | undefined): MessageParts {
  const result: MessageParts = { plain: [], html: [], attachments: [] };
  let seen = 0;
  const walk = (node: MessageStructureObject, depth: number) => {
    seen += 1;
    if (seen > MAX_PARTS || depth > MAX_DEPTH) return;
    const mime = (node.type || 'text/plain').toLowerCase();
    // An attached message is one attachment; its inner parts are not exposed separately.
    if (node.childNodes?.length && mime !== 'message/rfc822') {
      for (const child of node.childNodes) walk(child, depth + 1);
      return;
    }
    const part = node.part ?? '1';
    const filename = cleanFilename(node.dispositionParameters?.['filename'] ?? node.parameters?.['name']);
    const encodedSize = node.size ?? 0;
    const charset = node.parameters?.['charset'] ?? null;
    const isBody = (mime === 'text/plain' || mime === 'text/html') && node.disposition !== 'attachment' && !filename;
    if (isBody) {
      (mime === 'text/plain' ? result.plain : result.html).push({ part, mime, encodedSize, charset });
    } else if (mime !== 'multipart/signed' && mime !== 'application/pgp-signature') {
      const size = (node.encoding ?? '').toLowerCase() === 'base64' ? Math.floor(encodedSize * 0.73) : encodedSize;
      result.attachments.push({ attachment_id: part, filename, mime, size, encodedSize, charset });
    }
  };
  if (root) walk(root, 0);
  return result;
}
