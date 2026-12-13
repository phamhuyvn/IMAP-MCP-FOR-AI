import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';

const fileHash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const BACKUP_NAME = /^mailgateway-\d{8}T\d{9}Z\.sqlite$/;

/** Consistent online backup (WAL included) with a checksum; keeps the newest `keep` files. */
export async function backupDatabase(dbPath: string, outDir: string, keep: number): Promise<string> {
  if (!existsSync(dbPath)) throw new Error('Database not found');
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const target = join(outDir, `mailgateway-${new Date().toISOString().replace(/[-:.]/g, '')}.sqlite`);
  const source = new Database(dbPath, { readonly: true });
  try {
    await source.backup(target);
  } finally {
    source.close();
  }
  const copy = new Database(target);
  copy.pragma('journal_mode = DELETE');
  copy.close();
  chmodSync(target, 0o600);
  writeFileSync(`${target}.sha256`, `${fileHash(target)}  ${target.split('/').pop()}\n`, { mode: 0o600 });
  const backups = readdirSync(outDir).filter((name) => BACKUP_NAME.test(name)).sort();
  for (const old of backups.slice(0, Math.max(0, backups.length - keep))) {
    rmSync(join(outDir, old), { force: true });
    rmSync(join(outDir, `${old}.sha256`), { force: true });
  }
  return target;
}

export function verifyBackup(path: string): void {
  const expected = readFileSync(`${path}.sha256`, 'utf8').split(/\s+/)[0];
  if (fileHash(path) !== expected) throw new Error('Checksum mismatch');
  const db = new Database(path, { readonly: true });
  try {
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('Integrity check failed');
    db.prepare('select count(*) from users').get();
  } finally {
    db.close();
  }
}

/** The application must be stopped: the current database is replaced and kept as .pre-restore. */
export function restoreDatabase(backup: string, dbPath: string): void {
  verifyBackup(backup);
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  if (existsSync(dbPath)) {
    const current = new Database(dbPath);
    current.pragma('wal_checkpoint(TRUNCATE)');
    current.close();
    renameSync(dbPath, `${dbPath}.pre-restore`);
  }
  rmSync(`${dbPath}-wal`, { force: true });
  rmSync(`${dbPath}-shm`, { force: true });
  copyFileSync(backup, dbPath);
  chmodSync(dbPath, 0o600);
}

const MAGIC = Buffer.from('MGWSEC1\n');

/** Secret files are backed up separately from the database, encrypted with a passphrase. */
export function backupSecrets(files: string[], passphrase: string, out: string): void {
  const payload = JSON.stringify(
    files.map((path) => ({ name: path.split('/').pop(), data: readFileSync(path).toString('base64') })),
  );
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(passphrase, salt, 32, { N: 2 ** 15, maxmem: 64 * 1024 * 1024 }), nonce);
  const body = Buffer.concat([cipher.update(payload), cipher.final()]);
  writeFileSync(out, Buffer.concat([MAGIC, salt, nonce, cipher.getAuthTag(), body]), { mode: 0o600, flag: 'wx' });
}

export function restoreSecrets(file: string, passphrase: string, outDir: string): string[] {
  const raw = readFileSync(file);
  if (!raw.subarray(0, 8).equals(MAGIC)) throw new Error('Not a secrets backup');
  const salt = raw.subarray(8, 24);
  const decipher = createDecipheriv(
    'aes-256-gcm',
    scryptSync(passphrase, salt, 32, { N: 2 ** 15, maxmem: 64 * 1024 * 1024 }),
    raw.subarray(24, 36),
  );
  decipher.setAuthTag(raw.subarray(36, 52));
  const entries = JSON.parse(Buffer.concat([decipher.update(raw.subarray(52)), decipher.final()]).toString()) as {
    name: string;
    data: string;
  }[];
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  return entries.map(({ name, data }) => {
    const target = join(outDir, name.replace(/[^A-Za-z0-9._-]/g, '_'));
    writeFileSync(target, Buffer.from(data, 'base64'), { mode: 0o400, flag: 'wx' });
    return target;
  });
}
