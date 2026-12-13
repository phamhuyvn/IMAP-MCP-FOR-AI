import { EXTRACT_KINDS, type ExtractKind } from '@mailgateway/contracts';

export interface Match {
  kind: ExtractKind;
  value: string;
  normalized: string | null;
  context: string;
}

const MAX_PER_KIND = 50;
const CONTEXT = 40;

/*
 * The input is untrusted mail, so every repetition is bounded: no pattern can backtrack
 * over more than a fixed window.
 */
const NUMBER = String.raw`(?:\d{1,3}(?:[.,]\d{3}){1,5}(?:[.,]\d{1,2})?|\d{1,15}(?:[.,]\d{1,2})?)`;
const PREFIX_CURRENCY = String.raw`(?:US\$|\$|€|£|¥|USD|VND|VNĐ|EUR)`;
const SUFFIX_CURRENCY = String.raw`(?:(?:triệu|tỷ|nghìn|ngàn)(?: ?(?:đồng|VND|VNĐ))?|đồng|đ|₫|VND|VNĐ|USD|EUR)`;

const PATTERNS: Record<ExtractKind, RegExp> = {
  link: /\bhttps?:\/\/[^\s<>"'`\])}]{1,2000}/giu,
  email: /[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24}/gu,
  phone: /(?<![\w+.,/-])(?:\+\d{1,3}|0)(?:[ .-]?\(?\d\)?){8,11}(?![\d.,/-]\d)/gu,
  amount: new RegExp(
    String.raw`(?<![\w.,])(?:${PREFIX_CURRENCY} ?${NUMBER}|${NUMBER} ?${SUFFIX_CURRENCY}(?![\p{L}\d]))`,
    'giu',
  ),
  date: /(?<![\d/.-])(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{4}|ngày \d{1,2} tháng \d{1,2} năm \d{4})(?![\d/.-]\d)/giu,
  // A code is only taken when a label announces it. One-time passwords are deliberately not listed.
  code: /(?:mã (?:đơn hàng|đơn|vận đơn|hóa đơn|khách hàng|giao dịch|đặt chỗ)|số hóa đơn|order(?: id| number| no\.?)?|invoice(?: number| no\.?)?|tracking(?: number| no\.?)?|booking (?:code|reference))(?: (?:của bạn|is|là))?[ \t]{0,3}[:#]?[ \t]{0,3}#?([A-Z0-9][A-Z0-9-]{3,30})/giu,
};

const iso = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
};

/** Dates are read day first, as Vietnamese mail writes them. */
function normalizeDate(value: string): string | null {
  const parts = (value.match(/\d+/g) ?? []).map(Number);
  const [a = 0, b = 0, c = 0] = parts;
  return /^\d{4}-/.test(value) ? iso(a, b, c) : iso(c, b, a);
}

function normalizeAmount(value: string): string | null {
  const raw = value.match(new RegExp(NUMBER))?.[0];
  if (!raw) return null;
  const unit = value.replace(raw, ' ').toLowerCase();
  // A final group of one or two digits is a decimal part; other separators group thousands.
  const decimal = raw.match(/[.,](\d{1,2})$/);
  const whole = (decimal ? raw.slice(0, decimal.index) : raw).replace(/[.,]/g, '');
  const scale = unit.includes('tỷ') ? 1e9 : unit.includes('triệu') ? 1e6 : /nghìn|ngàn/.test(unit) ? 1e3 : 1;
  const amount = Number(decimal ? `${whole}.${decimal[1]}` : whole) * scale;
  const currency = /\$|usd/.test(unit) ? 'USD' : /€|eur/.test(unit) ? 'EUR' : /£/.test(unit) ? 'GBP' : /¥/.test(unit) ? 'JPY' : 'VND';
  return `${amount} ${currency}`;
}

function contextOf(text: string, start: number, length: number): string {
  return text
    .slice(Math.max(0, start - CONTEXT), start + Math.min(length, 120) + CONTEXT)
    .replace(/\s+/g, ' ')
    .trim();
}

/** Structured values found in a message. Nothing is opened or fetched. */
export function extract(input: string, kinds: readonly ExtractKind[] = EXTRACT_KINDS): Match[] {
  const text = input.normalize('NFC');
  const matches: Match[] = [];
  for (const kind of kinds) {
    const seen = new Set<string>();
    for (const found of text.matchAll(PATTERNS[kind])) {
      let value = kind === 'code' ? found[1]! : found[0];
      if (kind === 'link') value = value.replace(/[.,;:!?]{1,10}$/, '');
      // "mã đơn hàng nhanh" has no code in it: require a digit.
      if (kind === 'code' && !/\d/.test(value)) continue;
      const normalized = kind === 'date' ? normalizeDate(value) : kind === 'amount' ? normalizeAmount(value) : null;
      if (kind === 'date' && !normalized) continue;
      const key = normalized ?? value;
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push({ kind, value, normalized, context: contextOf(text, found.index, found[0].length) });
      if (seen.size >= MAX_PER_KIND) break;
    }
  }
  return matches;
}
