// Runs inside the sandboxed parser process only. No environment, network or file access.
import { convert } from 'html-to-text';
import { simpleParser } from 'mailparser';
import { extractText, getDocumentProxy } from 'unpdf';
import yauzl from 'yauzl';

export type ParserKind = 'text' | 'html' | 'pdf' | 'docx' | 'xlsx' | 'eml';

export interface Extraction {
  text: string;
  truncated: boolean;
  warnings: string[];
}

export class ParseFailure extends Error {
  constructor(readonly code: 'UNSUPPORTED_FORMAT' | 'ATTACHMENT_TOO_LARGE') {
    super(code);
  }
}

const MAX_ENTRIES = 1000;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_XML_BYTES = 10 * 1024 * 1024;
const MAX_RATIO = 100;
const MAX_PDF_PAGES = 100;

function decode(data: Buffer, charset: string | null): string {
  // Servers report us-ascii when a part declares nothing; UTF-8 is a superset of it.
  const label = !charset || /^(us-)?ascii$/i.test(charset) ? 'utf-8' : charset;
  try {
    return new TextDecoder(label).decode(data);
  } catch {
    return new TextDecoder('utf-8').decode(data);
  }
}

const htmlText = (html: string) =>
  convert(html, {
    wordwrap: false,
    selectors: [{ selector: 'img', format: 'skip' }],
    limits: { maxInputLength: 2_000_000, maxDepth: 40, maxChildNodes: 5000 },
  });

/** Reads the wanted entries of an OOXML container after checking every entry against zip-bomb limits. */
function readZip(data: Buffer, wanted: (name: string) => boolean): Promise<Map<string, string>> {
  return new Promise((resolve, reject) => {
    const bomb = () => new ParseFailure('ATTACHMENT_TOO_LARGE');
    yauzl.fromBuffer(data, { lazyEntries: true, validateEntrySizes: true }, (openError, zip) => {
      if (openError || !zip) return reject(new ParseFailure('UNSUPPORTED_FORMAT'));
      const files = new Map<string, string>();
      let total = 0;
      if (zip.entryCount > MAX_ENTRIES) return reject(bomb());
      zip.on('error', () => reject(new ParseFailure('UNSUPPORTED_FORMAT')));
      zip.on('end', () => resolve(files));
      zip.on('entry', (entry: yauzl.Entry) => {
        total += entry.uncompressedSize;
        const ratio = entry.uncompressedSize / Math.max(entry.compressedSize, 1);
        if (total > MAX_TOTAL_BYTES || (entry.uncompressedSize > 1024 * 1024 && ratio > MAX_RATIO)) return reject(bomb());
        if (!wanted(entry.fileName)) return zip.readEntry();
        if (entry.uncompressedSize > MAX_XML_BYTES) return reject(bomb());
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) return reject(new ParseFailure('UNSUPPORTED_FORMAT'));
          const chunks: Buffer[] = [];
          stream.on('data', (chunk: Buffer) => chunks.push(chunk));
          stream.on('error', () => reject(new ParseFailure('UNSUPPORTED_FORMAT')));
          stream.on('end', () => {
            const xml = Buffer.concat(chunks).toString('utf8');
            // Office files never need a DTD; refusing it rules out entity expansion.
            if (xml.includes('<!DOCTYPE') || xml.includes('<!ENTITY')) return reject(new ParseFailure('UNSUPPORTED_FORMAT'));
            files.set(entry.fileName, xml);
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (value: string) =>
  value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, name: string) => {
    if (name[0] !== '#') return ENTITIES[name]!;
    const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });

const TOKEN = /<(\/?)([A-Za-z0-9_:.-]+)((?:[^<>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;

interface XmlToken {
  name: string;
  close: boolean;
  selfClosing: boolean;
  attributes: string;
  text: string;
}

function* tokens(xml: string): Generator<XmlToken> {
  for (const match of xml.matchAll(TOKEN)) {
    const [, slash, name, attributes, selfClosing, text] = match;
    yield text !== undefined
      ? { name: '', close: false, selfClosing: false, attributes: '', text }
      : { name: name!.replace(/^.*:/, ''), close: slash === '/', selfClosing: selfClosing === '/', attributes: attributes ?? '', text: '' };
  }
}

const attribute = (attributes: string, name: string) =>
  new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1];

function docxText(xml: string, limit: number): string {
  let out = '';
  let inText = false;
  for (const token of tokens(xml)) {
    if (out.length > limit) break;
    if (token.text) {
      if (inText) out += unescapeXml(token.text);
    } else if (token.name === 't') inText = !token.close && !token.selfClosing;
    else if (token.name === 'tab' && !token.close) out += '\t';
    else if (token.name === 'br' && !token.close) out += '\n';
    else if (token.name === 'p' && token.close) out += '\n';
    else if (token.name === 'tc' && token.close) out = `${out.replace(/\n$/, '')}\t`;
    else if (token.name === 'tr' && token.close) out = `${out.replace(/\t$/, '')}\n`;
  }
  return out.trim();
}

function sharedStrings(xml: string): string[] {
  const strings: string[] = [];
  let current = '';
  let inText = false;
  for (const token of tokens(xml)) {
    if (token.text) {
      if (inText) current += unescapeXml(token.text);
    } else if (token.name === 't') inText = !token.close && !token.selfClosing;
    else if (token.name === 'si' && (token.close || token.selfClosing)) {
      strings.push(current);
      current = '';
    }
  }
  return strings;
}

function sheetText(xml: string, shared: string[], limit: number): string {
  let out = '';
  let row: string[] = [];
  let type = '';
  let value = '';
  let capture = false;
  for (const token of tokens(xml)) {
    if (out.length > limit) break;
    if (token.text) {
      if (capture) value += unescapeXml(token.text);
    } else if (token.name === 'c' && !token.close) {
      type = attribute(token.attributes, 't') ?? '';
      value = '';
      if (token.selfClosing) row.push('');
    } else if (token.name === 'v' || token.name === 't') capture = !token.close && !token.selfClosing;
    else if (token.name === 'c' && token.close) {
      row.push(type === 's' ? (shared[Number(value)] ?? '') : value);
    } else if (token.name === 'row' && (token.close || token.selfClosing)) {
      out += `${row.join('\t')}\n`;
      row = [];
    }
  }
  return out;
}

async function parseDocx(data: Buffer, limit: number): Promise<Extraction> {
  const files = await readZip(data, (name) => name === 'word/document.xml' || name.endsWith('.rels'));
  const document = files.get('word/document.xml');
  if (!document) throw new ParseFailure('UNSUPPORTED_FORMAT');
  const external = [...files.values()].some((xml) => xml.includes('TargetMode="External"'));
  return {
    text: docxText(document, limit),
    truncated: false,
    warnings: external ? ['External links in the document were not opened'] : [],
  };
}

async function parseXlsx(data: Buffer, limit: number): Promise<Extraction> {
  const files = await readZip(
    data,
    (name) => name === 'xl/workbook.xml' || name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/[^/]+\.xml$/.test(name),
  );
  const workbook = files.get('xl/workbook.xml');
  if (!workbook) throw new ParseFailure('UNSUPPORTED_FORMAT');
  const names = [...tokens(workbook)]
    .filter((token) => token.name === 'sheet' && !token.close)
    .map((token) => unescapeXml(attribute(token.attributes, 'name') ?? ''));
  const shared = sharedStrings(files.get('xl/sharedStrings.xml') ?? '');
  const sheets = [...files.keys()]
    .filter((name) => name.startsWith('xl/worksheets/'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  let text = '';
  for (const [index, path] of sheets.entries()) {
    if (text.length > limit) break;
    text += `# ${names[index] ?? `Sheet ${index + 1}`}\n${sheetText(files.get(path)!, shared, limit - text.length)}\n`;
  }
  return {
    text: text.trim(),
    truncated: false,
    warnings: ['Formulas and macros are not executed; only stored values are shown and dates may appear as numbers'],
  };
}

async function parsePdf(data: Buffer): Promise<Extraction> {
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(data), { verbosity: 0 });
  } catch {
    throw new ParseFailure('UNSUPPORTED_FORMAT');
  }
  if (pdf.numPages > MAX_PDF_PAGES) throw new ParseFailure('ATTACHMENT_TOO_LARGE');
  const { text } = await extractText(pdf, { mergePages: true });
  const trimmed = text.trim();
  return {
    text: trimmed,
    truncated: false,
    warnings: trimmed ? [] : ['OCR_NOT_AVAILABLE: the PDF has no text layer (it is probably a scan)'],
  };
}

async function parseEml(data: Buffer): Promise<Extraction> {
  const mail = await simpleParser(data, { skipImageLinks: true, skipTextLinks: true, maxHtmlLengthToParse: 1_000_000 });
  const address = (value: typeof mail.to) => [value].flat().map((entry) => entry?.text ?? '').join(', ');
  const header = [
    `Subject: ${mail.subject ?? ''}`,
    `From: ${mail.from?.text ?? ''}`,
    `To: ${address(mail.to)}`,
    `Date: ${mail.date?.toISOString() ?? ''}`,
  ];
  if (mail.attachments.length) {
    header.push(`Attachments (not extracted): ${mail.attachments.map((a) => a.filename ?? a.contentType).join(', ')}`);
  }
  return { text: `${header.join('\n')}\n\n${mail.text ?? ''}`.trim(), truncated: false, warnings: [] };
}

export async function extract(kind: ParserKind, data: Buffer, charset: string | null, maxChars: number): Promise<Extraction> {
  const plain = (text: string): Extraction => ({ text, truncated: false, warnings: [] });
  const result = await {
    text: async () => plain(decode(data, charset)),
    html: async () => plain(htmlText(decode(data, charset))),
    pdf: () => parsePdf(data),
    docx: () => parseDocx(data, maxChars),
    xlsx: () => parseXlsx(data, maxChars),
    eml: () => parseEml(data),
  }[kind]();
  if (result.text.length > maxChars) {
    return { ...result, text: result.text.slice(0, maxChars), truncated: true };
  }
  return result;
}
