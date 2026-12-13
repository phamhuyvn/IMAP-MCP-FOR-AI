import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/client';
import { createUsers, mcpClient, startApp, tool, type TestApp, type Web } from '../helpers/app';
import { resetMailbox, seed } from '../helpers/mailbox';

let app: TestApp;
let alice: Web;
let client: Client;
let accountId: string;
let workId: string;
let bobClient: Client;
let bobId: string;

beforeAll(async () => {
  for (const user of ['alice', 'work', 'bob'] as const) await resetMailbox(user);
  const at = (day: number) => new Date(Date.UTC(2026, 10, day, 12));
  await seed('alice', 'INBOX', [
    { subject: 'Hóa đơn tiền điện tháng 11', from: 'Điện lực <billing@evn.example>', text: 'Mã khách hàng: PD0412345. Số tiền 1.250.000 đ, hạn 18/12/2026. Xem https://evn.example/hd/11.', date: at(1) },
    { subject: 'Đơn hàng đã giao', from: 'Shop <orders@shop.example>', text: 'Mã đơn hàng SPX-99812. Liên hệ 0912 345 678.', date: at(2), seen: true },
    {
      subject: 'Hợp đồng',
      from: 'Minh Anh <minhanh@partner.example>',
      text: 'Gửi anh bản hợp đồng.',
      date: at(3),
      attachments: [{ filename: 'Hợp-đồng-2026.txt', mime: 'text/plain', data: Buffer.from('noi dung') }],
    },
    { subject: 'Weekly offers', from: 'Shop <orders@shop.example>', html: `<p>${'Deal '.repeat(200)}</p>`, date: at(4) },
  ]);
  await seed('work', 'INBOX', [{ subject: 'Work invoice', from: 'billing@evn.example', text: 'work body', date: at(5) }]);
  await seed('bob', 'INBOX', [{ subject: 'BOB-CONFIDENTIAL', text: 'bob secret body' }]);

  app = await startApp();
  let bob: Web;
  ({ alice, bob } = await createUsers(app));
  accountId = (await alice.addAccount('alice')).id;
  workId = (await alice.addAccount('work')).id;
  bobId = (await bob.addAccount('bob')).id;
  client = await mcpClient(app.baseUrl, (await alice.createKey([accountId, workId])).token);
  bobClient = await mcpClient(app.baseUrl, (await bob.createKey([bobId])).token);
});

afterAll(async () => {
  await client?.close();
  await bobClient?.close();
  await app?.close();
});

const call = async (name: string, args: object) => (await tool(client, name, args as Record<string, unknown>)).data;
const search = (args: object) => call('search_emails', { account_id: accountId, ...args });
const subjects = (data: { items: { subject: string }[] }) => data.items.map((i) => i.subject);

describe('finding mail', () => {
  it('returns short rows on request and full rows by default', async () => {
    const compact = (await search({ detail: 'compact', limit: 1 })).items[0];
    expect(Object.keys(compact).sort()).toEqual(['date', 'from', 'has_attachments', 'ref', 'seen', 'size', 'subject']);
    expect(compact.size).toBeGreaterThan(0);
    expect((await search({ limit: 1 })).items[0]).toHaveProperty('to');
  });

  it('walks oldest first across pages', async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await search({ sort: 'oldest', limit: 2, ...(cursor ? { cursor } : {}) });
      expect(page.coverage.order).toBe('uid_asc_per_folder');
      seen.push(...subjects(page));
      cursor = page.next_cursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual(['Hóa đơn tiền điện tháng 11', 'Đơn hàng đã giao', 'Hợp đồng', 'Weekly offers']);
  });

  it('rejects a cursor reused with another order', async () => {
    const page = await search({ limit: 1 });
    const reused = await tool(client, 'search_emails', { account_id: accountId, limit: 1, sort: 'oldest', cursor: page.next_cursor });
    expect(reused.error?.code).toBe('CURSOR_INVALID');
  });

  it('matches Vietnamese typed without accents', async () => {
    expect(subjects(await search({ filters: { subject: 'hoa don', accent_insensitive: true } }))).toEqual(['Hóa đơn tiền điện tháng 11']);
    expect(subjects(await search({ filters: { from: 'dien luc', accent_insensitive: true } }))).toEqual(['Hóa đơn tiền điện tháng 11']);
    expect(subjects(await search({ filters: { attachment_name: 'hop-dong' } }))).toEqual(['Hợp đồng']);
  });

  it('accepts any of several senders, sizes and flags', async () => {
    const any = await search({ filters: { from_any: ['billing@evn.example', 'minhanh@partner.example'] } });
    expect(subjects(any)).toEqual(['Hợp đồng', 'Hóa đơn tiền điện tháng 11']);
    expect(subjects(await search({ filters: { larger_than: 900 } }))).toContain('Weekly offers');
    expect((await search({ filters: { smaller_than: 100 } })).items).toHaveLength(0);
    expect((await search({ filters: { flagged: true } })).items).toHaveLength(0);
    expect((await search({ filters: { answered: false } })).items).toHaveLength(4);
  });

  it('searches every granted account and only those', async () => {
    const data = await call('search_all_accounts', { filters: { from: 'billing@evn.example' } });
    expect(subjects(data)).toEqual(['Work invoice', 'Hóa đơn tiền điện tháng 11']);
    expect(data.complete).toBe(true);
    expect(data.accounts.map((a: { account_id: string }) => a.account_id).sort()).toEqual([accountId, workId].sort());
    expect(JSON.stringify(data)).not.toContain('BOB');
  });

  it('lets search_emails continue one account of a shared search', async () => {
    const data = await call('search_all_accounts', { limit: 2 });
    const mine = data.accounts.find((a: { account_id: string }) => a.account_id === accountId);
    const rest = await search({ limit: 10, detail: 'compact', cursor: mine.next_cursor });
    expect(rest.items).toHaveLength(3);
  });

  it('counts without listing', async () => {
    const stats = await call('email_stats', { account_id: accountId, folder: 'INBOX' });
    expect(stats).toMatchObject({ total: 4, unread: 3, with_attachments: 1, complete: true });
    expect(stats.top_senders[0]).toEqual({ address: 'orders@shop.example', name: 'Shop', count: 2 });
    expect(stats.per_day).toHaveLength(4);
  });
});

describe('reading a little', () => {
  it('previews several messages in the order asked, within the limit', async () => {
    const rows = (await search({ detail: 'compact' })).items;
    const refs = rows.map((r: { ref: unknown }) => r.ref);
    const data = await call('preview_emails', { refs: [...refs, { ...(refs[0] as object), uid: 999 }], max_chars: 60 });
    expect(data.results.slice(0, 4).map((r: { subject: string }) => r.subject)).toEqual(rows.map((r: { subject: string }) => r.subject));
    for (const result of data.results.slice(0, 4)) expect(result.preview.length).toBeLessThanOrEqual(60);
    expect(data.results[0].preview).toContain('Deal');
    expect(data.results[4].error.code).toBe('MESSAGE_NOT_FOUND');
  });

  it('extracts amounts, dates, codes, links and phone numbers', async () => {
    const [bill] = (await search({ filters: { subject: 'hoa don', accent_insensitive: true } })).items;
    const data = await call('extract_from_email', { ref: bill.ref });
    const value = (kind: string) => data.matches.filter((m: { kind: string }) => m.kind === kind).map((m: { value: string; normalized: string | null }) => m.normalized ?? m.value);
    expect(value('amount')).toEqual(['1250000 VND']);
    expect(value('date')).toEqual(['2026-12-18']);
    expect(value('code')).toEqual(['PD0412345']);
    expect(value('link')).toEqual(['https://evn.example/hd/11']);
    const [order] = (await search({ filters: { from: 'orders@shop.example', unseen: false } })).items;
    const phones = await call('extract_from_email', { ref: order.ref, kinds: ['phone', 'code'] });
    expect(phones.matches.map((m: { value: string }) => m.value).sort()).toEqual(['0912 345 678', 'SPX-99812']);
  });

  it("never reaches another user's mail through a forged reference", async () => {
    const bobRef = ((await tool(bobClient, 'search_emails', { account_id: bobId })).data.items[0] as { ref: object }).ref;
    const preview = await call('preview_emails', { refs: [bobRef] });
    expect(preview.results[0].error.code).toBe('NOT_FOUND');
    expect(JSON.stringify(preview)).not.toContain('secret');
    expect((await tool(client, 'extract_from_email', { ref: bobRef })).error?.code).toBe('NOT_FOUND');
    expect((await tool(client, 'email_stats', { account_id: bobId, folder: 'INBOX' })).error?.code).toBe('NOT_FOUND');
  });
});
