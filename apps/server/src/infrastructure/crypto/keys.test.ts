import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Keyring, TokenSealer } from './keys';
import { hashPassword, verifyPassword } from './password';

const k1 = randomBytes(32);
const ring = new Keyring(new Map([[1, k1]]), 1);

describe('Keyring', () => {
  it('round-trips with a unique nonce and tag per encryption', () => {
    const a = ring.encrypt('s3cret', 'owner', 'account');
    const b = ring.encrypt('s3cret', 'owner', 'account');
    expect(a.nonce).toHaveLength(12);
    expect(a.authTag).toHaveLength(16);
    expect(a.nonce.equals(b.nonce)).toBe(false);
    expect(ring.decrypt(a, 'owner', 'account')).toBe('s3cret');
  });

  it('binds the ciphertext to owner, account and key version', () => {
    const sealed = ring.encrypt('s3cret', 'owner', 'account');
    expect(() => ring.decrypt(sealed, 'other', 'account')).toThrow();
    expect(() => ring.decrypt(sealed, 'owner', 'other')).toThrow();
    expect(() => ring.decrypt({ ...sealed, keyVersion: 2 }, 'owner', 'account')).toThrow();
    const flipped = Buffer.from(sealed.passwordCiphertext);
    flipped[0]! ^= 1;
    expect(() => ring.decrypt({ ...sealed, passwordCiphertext: flipped }, 'owner', 'account')).toThrow();
  });

  it('reads old versions and writes the current one after rotation', () => {
    const old = ring.encrypt('pw', 'o', 'a');
    const rotated = new Keyring(new Map([[1, k1], [2, randomBytes(32)]]), 2);
    expect(rotated.decrypt(old, 'o', 'a')).toBe('pw');
    expect(rotated.encrypt('pw', 'o', 'a').keyVersion).toBe(2);
  });
});

describe('TokenSealer', () => {
  it('is opaque and rejects tampering and foreign keys', () => {
    const sealer = new TokenSealer(randomBytes(32));
    const token = sealer.sealJson({ folder: 'INBOX' });
    expect(Buffer.from(token, 'base64url').toString()).not.toContain('INBOX');
    expect(sealer.openJson(token)).toEqual({ folder: 'INBOX' });
    expect(() => new TokenSealer(randomBytes(32)).openJson(token)).toThrow();
    expect(() => sealer.openJson(`${token.slice(0, -3)}abc`)).toThrow();
  });
});

describe('password hashing', () => {
  it('uses Argon2id with a fresh salt', async () => {
    const [a, b] = await Promise.all([hashPassword('pw-value'), hashPassword('pw-value')]);
    expect(a).toMatch(/^\$argon2id\$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword(a, 'pw-value')).toBe(true);
    expect(await verifyPassword(a, 'other')).toBe(false);
    expect(await verifyPassword('garbage', 'pw-value')).toBe(false);
  });
});
