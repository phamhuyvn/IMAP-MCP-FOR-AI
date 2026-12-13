/**
 * Size and time of five everyday tasks, using only the original tools and then the newer ones.
 * Needs the IMAP fixture. Run:
 *   NODE_EXTRA_CA_CERTS=tests/fixtures/imap/certs/ca.crt node --import tsx tests/eval/mcp-efficiency.ts
 */
import { createUsers, mcpClient, startApp, tool } from '../helpers/app';
import { resetMailbox, seed } from '../helpers/mailbox';

const SENDERS = ['Điện lực <billing@evn.example>', 'Shop <orders@shop.example>', 'Minh Anh <minhanh@partner.example>', 'News <news@letters.example>'];
const filler = 'Kính gửi quý khách, đây là nội dung thông báo định kỳ từ hệ thống. '.repeat(22);

async function main() {
  await resetMailbox('alice');
  const mails = Array.from({ length: 300 }, (_, i) => ({
    subject: i % 6 === 0 ? `Hóa đơn số ${i}` : `Thông báo ${i}`,
    from: SENDERS[i % 6 === 0 ? 0 : 1 + (i % 3)]!,
    text: i % 6 === 0 ? `Số tiền ${1 + (i % 9)}.250.000 đ, hạn 18/12/2026.\n${filler}` : filler,
    date: new Date(Date.UTC(2026, 10, 1, 0, i * 20)),
  }));
  await seed('alice', 'INBOX', mails);
  const app = await startApp();
  const { alice } = await createUsers(app);
  const accountId = (await alice.addAccount('alice')).id;
  const client = await mcpClient(app.baseUrl, (await alice.createKey([accountId])).token);

  let chars = 0;
  let calls = 0;
  const call = async (name: string, args: object) => {
    const result = await tool(client, name, args as Record<string, unknown>);
    if (result.error) throw new Error(`${name}: ${result.error.code}`);
    calls += 1;
    chars += JSON.stringify(result.data).length;
    return result.data;
  };
  const measure = async (work: () => Promise<string>) => {
    chars = 0;
    calls = 0;
    const started = Date.now();
    const answer = await work();
    return { answer, calls, chars, ms: Date.now() - started };
  };
  const search = (args: object) => call('search_emails', { account_id: accountId, ...args });
  const bills = { subject: 'Hóa đơn' };
  const refsOf = (data: { items: { ref: object }[] }) => data.items.map((i) => i.ref);

  const tasks: [string, () => Promise<string>, () => Promise<string>][] = [
    [
      'Liệt kê 50 hóa đơn',
      async () => `${(await search({ filters: bills, limit: 50 })).items.length} thư`,
      async () => `${(await search({ filters: bills, limit: 50, detail: 'compact' })).items.length} thư`,
    ],
    [
      'Ai gửi nhiều nhất (300 thư)',
      async () => {
        const count = new Map<string, number>();
        let cursor: string | undefined;
        do {
          const page = await call('list_emails', { account_id: accountId, folder: 'INBOX', limit: 100, ...(cursor ? { cursor } : {}) });
          for (const item of page.items) count.set(item.from[0].address, (count.get(item.from[0].address) ?? 0) + 1);
          cursor = page.next_cursor ?? undefined;
        } while (cursor);
        return [...count].sort((a, b) => b[1] - a[1])[0]!.join(' ');
      },
      async () => {
        const top = (await call('email_stats', { account_id: accountId, folder: 'INBOX' })).top_senders[0];
        return `${top.address} ${top.count}`;
      },
    ],
    [
      'Lướt 20 thư mới nhất',
      async () => {
        const refs = refsOf(await search({ limit: 20 }));
        for (const part of [refs.slice(0, 10), refs.slice(10)]) await call('read_emails_batch', { refs: part });
        return `${refs.length} thư`;
      },
      async () => {
        const refs = refsOf(await search({ limit: 20, detail: 'compact' }));
        await call('preview_emails', { refs });
        return `${refs.length} thư`;
      },
    ],
    [
      'Số tiền của 10 hóa đơn',
      async () => {
        const refs = refsOf(await search({ filters: bills, limit: 10 }));
        const data = await call('read_emails_batch', { refs });
        return `${data.results.length} thư, agent tự đọc và nhặt số`;
      },
      async () => {
        const refs = refsOf(await search({ filters: bills, limit: 10, detail: 'compact' }));
        let found = 0;
        for (const ref of refs) found += (await call('extract_from_email', { ref, kinds: ['amount'] })).matches.length;
        return `${found} số tiền`;
      },
    ],
    [
      'Tìm "hoa don" không dấu',
      async () => `${(await search({ filters: { subject: 'hoa don' }, limit: 100 })).items.length} thư`,
      async () => `${(await search({ filters: { subject: 'hoa don', accent_insensitive: true }, limit: 100, detail: 'compact' })).items.length} thư`,
    ],
  ];

  console.log('| Tác vụ | Cách cũ: lượt gọi / ký tự / ms / kết quả | Cách mới: lượt gọi / ký tự / ms / kết quả |');
  console.log('|---|---|---|');
  for (const [name, before, after] of tasks) {
    const cells = [await measure(before), await measure(after)].map((r) => `${r.calls} / ${r.chars} / ${r.ms} / ${r.answer}`);
    console.log(`| ${name} | ${cells.join(' | ')} |`);
  }
  await client.close();
  await app.close();
  await resetMailbox('alice');
}

void main();
