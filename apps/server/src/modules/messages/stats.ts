import type { MessageSummary } from '@mailgateway/contracts';

const TOP = 20;
const MAX_DAYS = 62;

function count<T>(map: Map<string, { value: T; count: number }>, key: string, value: T): void {
  const entry = map.get(key);
  if (entry) entry.count += 1;
  else map.set(key, { value, count: 1 });
}

const top = <T>(map: Map<string, { value: T; count: number }>, limit: number) =>
  [...map].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0])).slice(0, limit);

/** Totals over message headers, so an agent does not have to page through them to count. */
export function summarize(items: MessageSummary[]) {
  const senders = new Map<string, { value: string | null; count: number }>();
  const domains = new Map<string, { value: null; count: number }>();
  const days = new Map<string, { value: null; count: number }>();
  let unread = 0;
  let attachments = 0;
  let size = 0;
  const dates: string[] = [];
  for (const item of items) {
    if (!item.seen) unread += 1;
    if (item.has_attachments) attachments += 1;
    size += item.size ?? 0;
    const from = item.from[0];
    const address = from?.address?.toLowerCase();
    if (address) {
      count(senders, address, from!.name);
      const domain = address.split('@')[1];
      if (domain) count(domains, domain, null);
    }
    if (item.internal_date) {
      dates.push(item.internal_date);
      count(days, item.internal_date.slice(0, 10), null);
    }
  }
  dates.sort();
  return {
    total: items.length,
    unread,
    with_attachments: attachments,
    total_size: size,
    oldest: dates[0] ?? null,
    newest: dates.at(-1) ?? null,
    top_senders: top(senders, TOP).map(([address, entry]) => ({ address, name: entry.value, count: entry.count })),
    top_domains: top(domains, TOP).map(([domain, entry]) => ({ domain, count: entry.count })),
    per_day: [...days]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, MAX_DAYS)
      .map(([date, entry]) => ({ date, count: entry.count })),
  };
}
