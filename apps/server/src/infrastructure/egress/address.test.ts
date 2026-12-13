import { describe, expect, it } from 'vitest';
import { isBlockedAddress, normalizeHost } from './address';

describe('isBlockedAddress', () => {
  it.each([
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '100.100.100.200', '127.0.0.1', '127.255.255.254', '169.254.169.254',
    '172.16.0.1', '172.31.255.255', '192.0.0.1', '192.0.2.1', '192.168.1.1', '198.18.0.1', '198.51.100.7',
    '203.0.113.9', '224.0.0.1', '240.0.0.1', '255.255.255.255', '168.63.129.16',
    '::', '::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '100::1', '2001:db8::1', '2002:7f00:1::',
    'fc00::1', 'fd12:3456::1', 'fe80::1', 'fe80::1%eth0', 'ff02::1', 'not-an-ip',
  ])('blocks %s', (address) => expect(isBlockedAddress(address)).toBe(true));

  it.each(['8.8.8.8', '93.184.216.34', '172.32.0.1', '2606:4700:4700::1111', '2a00:1450:4001:81b::200e'])(
    'allows %s',
    (address) => expect(isBlockedAddress(address)).toBe(false),
  );
});

describe('normalizeHost', () => {
  it('canonicalises case, trailing dot and IDNA', () => {
    expect(normalizeHost(' IMAP.Example.COM. ')).toBe('imap.example.com');
    expect(normalizeHost('thư.example.com')).toBe('xn--th-e0a.example.com');
    expect(normalizeHost('2606:4700::1')).toBe('2606:4700::1');
  });

  it.each([
    'imap://example.com', 'user@example.com', 'example.com/x', 'example.com:993', 'ex ample.com', 'a\u0000b.com',
    'localhost', '127.1', '2130706433', '0x7f.0.0.0x1', 'fe80::1%eth0', '[::1]', '-bad.example.com', '',
  ])('rejects %j', (host) => expect(() => normalizeHost(host)).toThrow());
});
