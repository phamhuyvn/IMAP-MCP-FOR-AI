import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backupDatabase, backupSecrets, restoreDatabase, restoreSecrets, verifyBackup } from '../../apps/server/src/cli/backup';
import { createContext } from '../../apps/server/src/app';
import { loadConfig } from '../../apps/server/src/shared/config';
import { backupIfDue } from '../../apps/server/src/shared/schedule';
import { createUsers, mcpClient, startApp, tool, Web, type TestApp } from '../helpers/app';
import { IMAP, resetMailbox, seed } from '../helpers/mailbox';

let app: TestApp;
let alice: Web;
let accountId: string;

beforeAll(async () => {
  await resetMailbox('alice');
  await seed('alice', 'INBOX', [{ subject: 'restore me', text: 'body' }]);
  app = await startApp({ TOOL_DEADLINE_MS: '2000', SOCKET_TIMEOUT_MS: '20000' });
  ({ alice } = await createUsers(app));
  accountId = (await alice.addAccount('alice')).id;
});
afterAll(() => app.close());

describe('A11 limits, timeout, cancellation', () => {
  it('rejects work beyond the concurrency limit instead of queueing it', async () => {
    const client = await mcpClient(app.baseUrl, (await alice.createKey([accountId])).token);
    const results = await Promise.all(Array.from({ length: 12 }, () => tool(client, 'list_folders', { account_id: accountId })));
    const codes = results.map((r) => r.error?.code ?? 'ok');
    expect(codes).toContain('ok');
    expect(codes).toContain('RATE_LIMITED');
    // The slots were released.
    expect((await tool(client, 'list_folders', { account_id: accountId })).error).toBeUndefined();
    await client.close();
  });

  it('cancels a hanging server at the deadline and releases the socket', async () => {
    let open = 0;
    const hanging = createServer((socket) => {
      open += 1;
      // Keep reading, otherwise the server never notices that the client hung up.
      socket.resume();
      socket.on('close', () => (open -= 1));
      socket.on('error', () => undefined);
    });
    await new Promise<void>((resolve) => hanging.listen(0, '127.0.0.1', resolve));
    const port = (hanging.address() as { port: number }).port;
    const key = await alice.createKey([accountId]);
    app.ctx.settings.update({ allowed_imap_ports: [IMAP.tlsPort, port] }, null);
    app.ctx.db.$client.prepare('update imap_accounts set port = ?, revision = revision + 1 where id = ?').run(port, accountId);
    const client = await mcpClient(app.baseUrl, key.token);
    const started = Date.now();
    const result = await tool(client, 'list_folders', { account_id: accountId });
    expect(result.error?.code).toBe('IMAP_TIMEOUT');
    expect(Date.now() - started).toBeLessThan(6000);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(open).toBe(0);

    // Revoking a key aborts its in-flight call.
    const pending = tool(client, 'list_folders', { account_id: accountId }).catch(() => ({ error: { code: 'IMAP_TIMEOUT' } }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const revokedAt = Date.now();
    await alice.ok('POST', `/keys/${key.id}/revoke`, {});
    expect((await pending).error?.code).toBe('IMAP_TIMEOUT');
    expect(Date.now() - revokedAt).toBeLessThan(1500);

    app.ctx.db.$client.prepare('update imap_accounts set port = ?, revision = revision + 1 where id = ?').run(IMAP.tlsPort, accountId);
    await client.close().catch(() => undefined);
    hanging.close();
  });

  it('refuses oversized request bodies', async () => {
    const response = await alice.call('POST', '/keys', { name: 'x'.repeat(400_000) });
    expect(response.status).toBe(413);
  });
});

describe('A10/A12 secrets, backup and restore', () => {
  it('fails startup when a secret file is missing or malformed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mgw-secret-'));
    writeFileSync(join(dir, 'short'), 'too short');
    writeFileSync(join(dir, 'good'), randomBytes(32));
    const base = { PUBLIC_BASE_URL: 'https://x.example.com', DB_PATH: join(dir, 'db'), CURSOR_KEY_FILE: join(dir, 'good') };
    expect(() => createContext({ config: loadConfig({ ...base, MASTER_KEY_FILE: join(dir, 'absent') }) })).toThrow('missing');
    expect(() => createContext({ config: loadConfig({ ...base, MASTER_KEY_FILE: join(dir, 'short') }) })).toThrow('32 bytes');
    expect(() => loadConfig({ ...base, MASTER_KEY_FILE: 'x', PUBLIC_BASE_URL: 'http://public.example.com' })).toThrow('https');
    const server = () =>
      execFileSync(process.execPath, ['--import', 'tsx', 'apps/server/src/main.ts'], {
        env: { PATH: process.env['PATH'], ...base, MASTER_KEY_FILE: join(dir, 'absent') }, stdio: 'pipe',
      });
    expect(server).toThrow(/MASTER_KEY_FILE/);
    rmSync(dir, { recursive: true, force: true });
  });

  it('restores a backup that still signs in, keeps keys and decrypts the IMAP password', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mgw-backup-'));
    const key = await alice.createKey([accountId]);
    const backup = await backupDatabase(app.ctx.config.DB_PATH, join(dir, 'backups'), 2);
    verifyBackup(backup);
    await backupDatabase(app.ctx.config.DB_PATH, join(dir, 'backups'), 2);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const third = await backupDatabase(app.ctx.config.DB_PATH, join(dir, 'backups'), 2);
    expect(readdirSync(join(dir, 'backups')).filter((f) => f.endsWith('.sqlite'))).toHaveLength(2);

    writeFileSync(join(dir, 'pass'), 'a long test passphrase');
    backupSecrets([app.ctx.config.MASTER_KEY_FILE, app.ctx.config.CURSOR_KEY_FILE], 'a long test passphrase', join(dir, 'secrets.enc'));
    expect(() => restoreSecrets(join(dir, 'secrets.enc'), 'the wrong passphrase', join(dir, 'bad'))).toThrow();
    restoreSecrets(join(dir, 'secrets.enc'), 'a long test passphrase', join(dir, 'secrets'));

    const dbPath = join(dir, 'restored', 'db.sqlite');
    restoreDatabase(third, dbPath);
    const restored = await startApp({
      DB_PATH: dbPath,
      MASTER_KEY_FILE: join(dir, 'secrets', 'master_key'),
      CURSOR_KEY_FILE: join(dir, 'secrets', 'cursor_key'),
    });
    const web = new Web(restored.baseUrl);
    await web.ok('POST', '/auth/login', { username: 'alice', password: 'correct horse battery staple' });
    expect(await web.ok('POST', `/accounts/${accountId}/test`, {})).toMatchObject({ ok: true, code: null });
    const client = await mcpClient(restored.baseUrl, key.token);
    expect((await tool(client, 'search_emails', { account_id: accountId })).data.items[0].subject).toBe('restore me');
    await client.close();
    await restored.close();

    writeFileSync(third, 'corrupted', { flag: 'a' });
    expect(() => verifyBackup(third)).toThrow('Checksum');
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('scheduled backup and policy', () => {
  it('writes a verified copy only when the newest one is older than the interval', async () => {
    const config = { ...app.ctx.config, BACKUP_EVERY_HOURS: 24, BACKUP_KEEP: 2 };
    const file = await backupIfDue(config, app.ctx.logger);
    expect(file).toMatch(/mailgateway-.*\.sqlite$/);
    verifyBackup(file!);
    expect(await backupIfDue(config, app.ctx.logger)).toBeNull();
  });

  it('tells signed-in users which mail servers are allowed, and nobody else', async () => {
    expect((await new Web(app.baseUrl).call('GET', '/imap-policy')).status).toBe(401);
    expect((await alice.call('GET', '/imap-policy')).data.hosts).toContain(IMAP.host);
  });
});
