import { describe, expect, it } from 'vitest';
import { detectFormat } from '../attachments/service';
import { isFolderAllowed, type AccountRow } from '../accounts/types';
import { textFallback } from '../mcp/tools';
import { analyzeStructure, cleanFilename } from './structure';

describe('MIME structure', () => {
  it('separates bodies from attachments without opening attached messages', () => {
    const parts = analyzeStructure({
      type: 'multipart/mixed',
      childNodes: [
        { part: '1', type: 'multipart/alternative', childNodes: [{ part: '1.1', type: 'text/plain', size: 5 }, { part: '1.2', type: 'text/html', size: 9 }] },
        { part: '2', type: 'text/plain', disposition: 'attachment', dispositionParameters: { filename: 'a.txt' }, size: 10 },
        { part: '3', type: 'message/rfc822', size: 50, childNodes: [{ part: '3.1', type: 'text/plain' }] },
      ],
    });
    expect(parts.plain.map((p) => p.part)).toEqual(['1.1']);
    expect(parts.html.map((p) => p.part)).toEqual(['1.2']);
    expect(parts.attachments.map((p) => p.attachment_id)).toEqual(['2', '3']);
    expect(analyzeStructure({ type: 'text/plain', size: 1 }).plain[0]?.part).toBe('1');
  });

  it('strips paths, control and bidi characters from file names', () => {
    expect(cleanFilename('../../etc/passwd')).toBe('passwd');
    expect(cleanFilename('C:\\temp\\..hidden')).toBe('hidden');
    expect(cleanFilename('invoice\u202Efdp.exe\u0000')).toBe('invoicefdp.exe');
    expect(cleanFilename('...')).toBeNull();
  });

  it('trusts magic bytes over the declared type', () => {
    expect(detectFormat(Buffer.from('%PDF-1.4'), 'text/plain', 'a.txt')).toBe('pdf');
    expect(detectFormat(Buffer.from([0x4d, 0x5a, 0, 0]), 'text/plain', 'a.txt')).toBeNull();
    expect(detectFormat(Buffer.from([0x50, 0x4b, 3, 4]), 'application/zip', 'a.zip')).toBeNull();
    expect(detectFormat(Buffer.from('a,b'), 'application/octet-stream', 'a.csv')).toBe('text');
  });

  it('matches INBOX case-insensitively and other folders exactly', () => {
    const row = { allowAllFolders: false, allowedFolders: ['INBOX', 'Sent'] } as AccountRow;
    expect(isFolderAllowed(row, 'inbox')).toBe(true);
    expect(isFolderAllowed(row, 'sent')).toBe(false);
    expect(isFolderAllowed({ ...row, allowedFolders: [] }, 'INBOX')).toBe(false);
  });

  it('does not repeat large bodies in the text block', () => {
    const big = { body_text: 'x'.repeat(20_000), subject: 's' };
    expect(textFallback(big).length).toBeLessThan(200);
    expect(JSON.parse(textFallback({ body_text: 'short' }))).toEqual({ body_text: 'short' });
  });
});
