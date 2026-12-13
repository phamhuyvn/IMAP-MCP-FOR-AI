import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

const KEY_BYTES = 32;

export function loadKeyFile(path: string, label: string): Buffer {
  let key: Buffer;
  try {
    key = readFileSync(path);
  } catch {
    throw new Error(`${label}: secret file is missing or unreadable`);
  }
  if (key.length !== KEY_BYTES) throw new Error(`${label}: secret file must contain exactly ${KEY_BYTES} bytes`);
  return key;
}

export interface Sealed {
  ciphertext: Buffer;
  nonce: Buffer;
  authTag: Buffer;
}

function seal(key: Buffer, plaintext: Buffer, aad: string): Sealed {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { ciphertext, nonce, authTag: cipher.getAuthTag() };
}

function open(key: Buffer, sealed: Sealed, aad: string): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.nonce, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(sealed.authTag);
  return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]);
}

/** Versioned master keys for IMAP credentials, bound to owner and account through AAD. */
export class Keyring {
  constructor(
    private readonly keys: Map<number, Buffer>,
    readonly currentVersion: number,
  ) {
    if (!keys.has(currentVersion)) throw new Error('Current master key version is missing');
  }

  private aad(ownerId: string, accountId: string, version: number): string {
    return `imap-password|${ownerId}|${accountId}|${version}`;
  }

  encrypt(password: string, ownerId: string, accountId: string) {
    const version = this.currentVersion;
    const sealed = seal(this.keys.get(version)!, Buffer.from(password), this.aad(ownerId, accountId, version));
    return { passwordCiphertext: sealed.ciphertext, nonce: sealed.nonce, authTag: sealed.authTag, keyVersion: version };
  }

  decrypt(
    row: { passwordCiphertext: Buffer; nonce: Buffer; authTag: Buffer; keyVersion: number },
    ownerId: string,
    accountId: string,
  ): string {
    const key = this.keys.get(row.keyVersion);
    if (!key) throw new Error('Master key version is not loaded');
    const sealed = { ciphertext: row.passwordCiphertext, nonce: row.nonce, authTag: row.authTag };
    return open(key, sealed, this.aad(ownerId, accountId, row.keyVersion)).toString();
  }
}

/** Opaque, tamper-proof pagination cursors and derived CSRF tokens. */
export class TokenSealer {
  constructor(private readonly key: Buffer) {}

  sealJson(value: unknown): string {
    const sealed = seal(this.key, Buffer.from(JSON.stringify(value)), 'cursor');
    return Buffer.concat([sealed.nonce, sealed.authTag, sealed.ciphertext]).toString('base64url');
  }

  openJson(token: string): unknown {
    const raw = Buffer.from(token, 'base64url');
    if (raw.length < 29) throw new Error('Invalid token');
    const sealed = { nonce: raw.subarray(0, 12), authTag: raw.subarray(12, 28), ciphertext: raw.subarray(28) };
    return JSON.parse(open(this.key, sealed, 'cursor').toString());
  }

  csrfToken(sessionHash: string): string {
    return createHmac('sha256', this.key).update(`csrf:${sessionHash}`).digest('base64url');
  }
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
