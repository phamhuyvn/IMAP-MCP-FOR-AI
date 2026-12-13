import { describe, expect, it } from 'vitest';
import { extract } from './extract';

const values = (text: string, kind: Parameters<typeof extract>[1]) => extract(text, kind).map((m) => m.normalized ?? m.value);

describe('extract', () => {
  it('reads Vietnamese and English amounts', () => {
    expect(values('Tổng 1.250.000 đ, phí 50.000₫, vay 2,5 triệu đồng và $1,299.50 hoặc 20 USD', ['amount'])).toEqual([
      '1250000 VND',
      '50000 VND',
      '2500000 VND',
      '1299.5 USD',
      '20 USD',
    ]);
    expect(values('Có 5 đơn hàng và 3 đợt giao', ['amount'])).toEqual([]);
  });

  it('reads dates day first and drops impossible ones', () => {
    expect(values('Hạn 18/12/2026, ký ngày 5 tháng 3 năm 2026, ISO 2026-01-31, sai 31/02/2026', ['date'])).toEqual([
      '2026-12-18',
      '2026-03-05',
      '2026-01-31',
    ]);
  });

  it('takes codes only after a label and never one-time passwords', () => {
    expect(values('Invoice number: INV-2026-0042. Tracking #1Z999AA10123456784. Mã OTP: 482913', ['code'])).toEqual([
      'INV-2026-0042',
      '1Z999AA10123456784',
    ]);
    expect(values('mã đơn hàng nhanh chóng', ['code'])).toEqual([]);
  });

  it('finds addresses, links and phone numbers without duplicates', () => {
    const text = 'Mail a@b.example, a@b.example. Xem https://x.example/p?q=1. Gọi +84 912 345 678';
    expect(values(text, ['email', 'link', 'phone'])).toEqual(['a@b.example', 'https://x.example/p?q=1', '+84 912 345 678']);
  });

  it('stays fast on hostile input', () => {
    const started = Date.now();
    for (const text of ['a'.repeat(30_000), '1.'.repeat(15_000), '0 '.repeat(15_000), 'http://'.repeat(4000), 'a.'.repeat(15_000) + '@']) {
      extract(text);
    }
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
