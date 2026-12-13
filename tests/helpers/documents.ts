// Builders for synthetic attachments and MIME messages used by tests only.
import yazl from 'yazl';

export function zip(files: Record<string, string | Buffer>): Promise<Buffer> {
  const archive = new yazl.ZipFile();
  for (const [name, content] of Object.entries(files)) archive.addBuffer(Buffer.from(content), name);
  archive.end();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    archive.outputStream.on('data', (chunk: Buffer) => chunks.push(chunk));
    archive.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    archive.outputStream.on('error', reject);
  });
}

export const docx = (paragraphs: string[]) =>
  zip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types/>',
    'word/document.xml': `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>${paragraphs
      .map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`)
      .join('')}</w:body></w:document>`,
  });

export const xlsx = () =>
  zip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types/>',
    'xl/workbook.xml': '<workbook><sheets><sheet name="Doanh thu" sheetId="1"/></sheets></workbook>',
    'xl/sharedStrings.xml': '<sst><si><t>Sản phẩm</t></si><si><t>Tổng</t></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
      '<row r="2"><c r="A2" t="inlineStr"><is><t>Widget</t></is></c><c r="B2"><f>40+2</f><v>42</v></c></row></sheetData></worksheet>',
  });

export function pdf(text: string): Buffer {
  const stream = text ? `BT /F1 12 Tf 72 700 Td (${text}) Tj ET` : '';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = out.length;
    out += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

export interface TestMail {
  from?: string;
  to?: string;
  subject: string;
  date?: Date;
  messageId?: string;
  inReplyTo?: string;
  references?: string;
  text?: string;
  html?: string;
  attachments?: { filename: string; mime: string; data: Buffer }[];
}

const encodedWord = (value: string) =>
  // eslint-disable-next-line no-control-regex
  /^[\x00-\x7f]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value).toString('base64')}?=`;
const base64Lines = (data: Buffer) => data.toString('base64').replace(/.{76}/g, '$&\r\n');

function bodyEntity(mail: TestMail): string {
  const [type, content] = mail.html !== undefined ? ['text/html', mail.html] : ['text/plain', mail.text ?? ''];
  return `Content-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64Lines(Buffer.from(content))}\r\n`;
}

export function mime(mail: TestMail): string {
  const headers = [
    `From: ${mail.from ?? 'Support <support@example.com>'}`,
    `To: ${mail.to ?? 'alice@test.local'}`,
    `Subject: ${encodedWord(mail.subject)}`,
    `Date: ${(mail.date ?? new Date()).toUTCString()}`,
    `Message-ID: ${mail.messageId ?? `<${Math.random().toString(36).slice(2)}@test.local>`}`,
    ...(mail.inReplyTo ? [`In-Reply-To: ${mail.inReplyTo}`] : []),
    ...(mail.references ? [`References: ${mail.references}`] : []),
    'MIME-Version: 1.0',
  ].join('\r\n');
  if (!mail.attachments?.length) return `${headers}\r\n${bodyEntity(mail)}`;
  const parts = mail.attachments.map(
    (a) =>
      `Content-Type: ${a.mime}; name="${encodedWord(a.filename)}"\r\n` +
      `Content-Disposition: attachment; filename="${encodedWord(a.filename)}"\r\n` +
      `Content-Transfer-Encoding: base64\r\n\r\n${base64Lines(a.data)}\r\n`,
  );
  const boundary = 'fixture-boundary';
  return `${headers}\r\nContent-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n${[bodyEntity(mail), ...parts]
    .map((part) => `--${boundary}\r\n${part}`)
    .join('')}--${boundary}--\r\n`;
}
