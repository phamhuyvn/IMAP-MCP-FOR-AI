import { describe, expect, it } from 'vitest';
import { docx, pdf, xlsx, zip } from '../../../../../tests/helpers/documents';
import { extract } from './extract';

describe('attachment extraction', () => {
  it('reads docx, xlsx and pdf text', async () => {
    expect((await extract('docx', await docx(['A &amp; B', 'C']), null, 1000)).text).toBe('A & B\nC');
    const sheet = await extract('xlsx', await xlsx(), null, 1000);
    expect(sheet.text).toBe('# Doanh thu\nSản phẩm\tTổng\nWidget\t42');
    expect((await extract('pdf', pdf('Hello 123'), null, 1000)).text).toBe('Hello 123');
  });

  it('truncates to the character budget', async () => {
    const result = await extract('text', Buffer.from('y'.repeat(500)), 'us-ascii', 100);
    expect(result).toMatchObject({ truncated: true, text: 'y'.repeat(100) });
  });

  it('rejects DTDs, zip bombs, too many entries and broken containers', async () => {
    const dtd = await zip({ 'word/document.xml': '<!DOCTYPE x [<!ENTITY a "aaaa">]><w:t>&a;</w:t>' });
    await expect(extract('docx', dtd, null, 100)).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
    const bomb = await zip({ 'word/document.xml': Buffer.alloc(8 * 1024 * 1024, ' ') });
    await expect(extract('docx', bomb, null, 100)).rejects.toMatchObject({ code: 'ATTACHMENT_TOO_LARGE' });
    const many = await zip(Object.fromEntries(Array.from({ length: 1001 }, (_, i) => [`f${i}`, 'x'])));
    await expect(extract('docx', many, null, 100)).rejects.toMatchObject({ code: 'ATTACHMENT_TOO_LARGE' });
    await expect(extract('xlsx', Buffer.from('PK\u0003\u0004junk'), null, 100)).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
    await expect(extract('pdf', Buffer.from('%PDF-broken'), null, 100)).rejects.toMatchObject({ code: 'UNSUPPORTED_FORMAT' });
  });
});
