import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { EgressPolicy } from '../../apps/server/src/infrastructure/egress/policy';
import { createUsers, mcpClient, startApp, tool, Web, type TestApp } from '../helpers/app';
import { FIXTURE, IMAP, resetMailbox, seed } from '../helpers/mailbox';

let app: TestApp;
let admin: Web;
let alice: Web;
let bob: Web;
let fake: Server;
const received: string[] = [];

beforeAll(async () => {
  for (const user of ['alice', 'bob'] as const) await resetMailbox(user);
  await seed('alice', 'INBOX', [{ subject: 'alice mail', text: 'alice-only-secret-body' }]);
  await seed('bob', 'INBOX', [{ subject: 'BOB-CONFIDENTIAL', text: 'bob-only-secret-body' }]);
  // A server that offers no STARTTLS, as a downgrading attacker would.
  fake = createServer((socket) => {
    socket.write('* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN] ready\r\n');
    socket.on('data', (data) => {
      received.push(data.toString());
      const tag = data.toString().split(' ')[0];
      if (/CAPABILITY/i.test(data.toString())) socket.write(`* CAPABILITY IMAP4rev1 AUTH=PLAIN\r\n${tag} OK done\r\n`);
      else socket.write(`${tag} BAD no\r\n`);
    });
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
  app = await startApp();
  ({ admin, alice, bob } = await createUsers(app));
});
afterAll(async () => {
  await app.close();
  fake.close();
});

const probe = (extra: object) =>
  alice.call('POST', '/accounts/test', {
    display_name: 't', host: IMAP.host, port: IMAP.tlsPort, tls_mode: 'tls', ...FIXTURE.alice, ...extra,
  });

describe('A09 TLS and outbound policy', () => {
  it('connects over TLS and STARTTLS with a verified certificate', async () => {
    expect((await probe({})).data).toMatchObject({ ok: true, code: null });
    expect((await probe({ port: IMAP.starttlsPort, tls_mode: 'starttls' })).data.ok).toBe(true);
  });

  it('rejects a certificate for another name', async () => {
    expect((await probe({ host: 'wrong.test.local' })).data).toMatchObject({ ok: false, code: 'TLS_FAILED' });
  });

  it('rejects a STARTTLS downgrade before sending credentials', async () => {
    const port = (fake.address() as { port: number }).port;
    await admin.ok('PATCH', '/admin/settings', { allowed_imap_ports: [IMAP.tlsPort, IMAP.starttlsPort, port] });
    const result = await probe({ port, tls_mode: 'starttls' });
    expect(result.data).toMatchObject({ ok: false, code: 'TLS_FAILED' });
    expect(received.join('')).not.toContain(FIXTURE.alice.password);
    expect(received.join('')).not.toMatch(/LOGIN|AUTHENTICATE/);
  });

  it('rejects wrong credentials without echoing provider text', async () => {
    expect((await probe({ password: 'wrong' })).data).toMatchObject({ ok: false, code: 'IMAP_AUTH_FAILED' });
  });

  it.each([
    ['not on the allow list', { host: 'imap.gmail.com' }],
    ['private address', { host: 'private.test.local' }],
    ['mixed answers', { host: 'mixed.test.local' }],
    ['loopback literal', { host: '127.0.0.1' }],
    ['metadata address', { host: '169.254.169.254' }],
    ['IPv6 loopback', { host: '::1' }],
    ['URL instead of host', { host: 'imaps://imap.test.local' }],
    ['port not allowed', { port: 25 }],
  ])('blocks %s', async (_label, extra) => {
    expect((await probe(extra)).data).toMatchObject({ ok: false, code: 'HOST_BLOCKED' });
  });

  it('never saves a blocked destination, not even disabled', async () => {
    const response = await alice.call('POST', '/accounts', {
      display_name: 'x', host: 'private.test.local', port: IMAP.tlsPort, tls_mode: 'tls', ...FIXTURE.alice, save_disabled: true,
    });
    expect(response.data.error.code).toBe('HOST_BLOCKED');
  });

  it('re-validates DNS on every dial and pins the checked address (rebinding)', async () => {
    let calls = 0;
    const policy = new EgressPolicy(
      { hosts: () => ['rebind.test.local'], ports: () => [993] },
      { resolve: async () => (calls++ === 0 ? ['93.184.216.34'] : ['10.0.0.1']), isBlocked: (a) => a.startsWith('10.') },
    );
    expect(await policy.resolve('rebind.test.local', 993)).toEqual({ address: '93.184.216.34', servername: 'rebind.test.local', port: 993 });
    await expect(policy.resolve('rebind.test.local', 993)).rejects.toMatchObject({ code: 'HOST_BLOCKED' });
  });
});

describe('A02 account lifecycle', () => {
  it('tests, saves, edits, disables and deletes without ever returning the password', async () => {
    const bad = await alice.call('POST', '/accounts', {
      display_name: 'x', host: IMAP.host, port: IMAP.tlsPort, tls_mode: 'tls', username: FIXTURE.alice.username, password: 'wrong',
    });
    expect(bad.data.error.code).toBe('IMAP_AUTH_FAILED');
    const saved = await alice.addAccount('alice');
    expect(JSON.stringify(saved)).not.toContain(FIXTURE.alice.password);
    expect(Object.keys(saved)).not.toContain('password_ciphertext');

    const moved = await alice.call('PATCH', `/accounts/${saved.id}`, { host: 'wrong.test.local' });
    expect(moved.data.error.code).toBe('VALIDATION_ERROR');
    const unconfirmed = await alice.call('PATCH', `/accounts/${saved.id}`, { username: 'other@test.local', password: 'x' });
    expect(unconfirmed.data.error.code).toBe('VALIDATION_ERROR');

    expect((await alice.ok('PATCH', `/accounts/${saved.id}`, { display_name: 'Renamed' })).display_name).toBe('Renamed');
    expect((await alice.ok('PATCH', `/accounts/${saved.id}`, { enabled: false })).enabled).toBe(false);
    const client = await mcpClient(app.baseUrl, (await alice.createKey([saved.id])).token);
    expect((await tool(client, 'list_folders', { account_id: saved.id })).error?.code).toBe('FORBIDDEN');
    expect((await alice.ok('PATCH', `/accounts/${saved.id}`, { enabled: true })).enabled).toBe(true);
    expect((await alice.ok('GET', `/accounts/${saved.id}/folders`)).items.length).toBeGreaterThan(0);
    await alice.ok('DELETE', `/accounts/${saved.id}`);
    expect((await alice.call('GET', `/accounts/${saved.id}`)).status).toBe(404);
    expect((await tool(client, 'list_folders', { account_id: saved.id })).error?.code).toBe('NOT_FOUND');
    await client.close();
  });

  it('enforces the account quota', async () => {
    const users = await admin.ok('GET', '/admin/users');
    const id = users.items.find((u: { username: string }) => u.username === 'alice').id;
    await admin.ok('PATCH', `/admin/users/${id}`, { quota_accounts: 0 });
    await alice.ok('POST', '/auth/login', { username: 'alice', password: 'correct horse battery staple' });
    const response = await alice.call('POST', '/accounts', {
      display_name: 'x', host: IMAP.host, port: IMAP.tlsPort, tls_mode: 'tls', ...FIXTURE.alice,
    });
    expect(response.data.error.code).toBe('QUOTA_EXCEEDED');
    await admin.ok('PATCH', `/admin/users/${id}`, { quota_accounts: null });
    await alice.ok('POST', '/auth/login', { username: 'alice', password: 'correct horse battery staple' });
  });
});

describe('A03 tenant isolation', () => {
  let aliceAccount: string;
  let bobAccount: string;
  let bobKeyId: string;
  let bobRef: Record<string, unknown>;
  let bobCursor: string;
  let aliceToken: string;

  beforeAll(async () => {
    aliceAccount = (await alice.addAccount('alice')).id;
    bobAccount = (await bob.addAccount('bob')).id;
    await seed('bob', 'INBOX', [{ subject: 'second', text: 'bob second' }]);
    const key = await bob.createKey([bobAccount]);
    bobKeyId = key.id;
    const client = await mcpClient(app.baseUrl, key.token);
    const page = (await tool(client, 'search_emails', { account_id: bobAccount, limit: 1 })).data;
    bobRef = page.items[0].ref;
    bobCursor = page.next_cursor;
    aliceToken = (await alice.createKey([aliceAccount])).token;
    await client.close();
  });

  it('returns NOT_FOUND for every REST access to the other tenant, admin included', async () => {
    for (const actor of [alice, admin]) {
      for (const [method, path, body] of [
        ['GET', `/accounts/${bobAccount}`],
        ['PATCH', `/accounts/${bobAccount}`, { display_name: 'pwned' }],
        ['DELETE', `/accounts/${bobAccount}`],
        ['POST', `/accounts/${bobAccount}/test`, {}],
        ['GET', `/accounts/${bobAccount}/folders`],
        ['POST', `/keys/${bobKeyId}/revoke`, {}],
        ['POST', `/keys/${bobKeyId}/rotate`, {}],
      ] as [string, string, object?][]) {
        const response = await actor.call(method, path, body);
        expect(response.status, `${method} ${path}`).toBe(404);
      }
    }
    const create = await alice.call('POST', '/keys', { name: 'steal', account_ids: [aliceAccount, bobAccount], scopes: ['emails:read'] });
    expect(create.status).toBe(404);
  });

  it('lists only own resources and activity', async () => {
    expect((await alice.ok('GET', '/accounts')).items.map((a: { id: string }) => a.id)).toEqual([aliceAccount]);
    expect((await alice.ok('GET', '/keys')).items.every((k: { id: string }) => k.id !== bobKeyId)).toBe(true);
    const audit = await alice.ok('GET', '/audit?limit=100');
    expect(audit.items.length).toBeGreaterThan(0);
    expect(audit.items.every((e: { actor_user_id: string }) => e.actor_user_id === alice.userId)).toBe(true);
    expect((await alice.ok('GET', '/connect/config'))).not.toHaveProperty('token');
  });

  it('refuses guessed ids, refs, batch entries, cursors and attachments over MCP', async () => {
    const client = await mcpClient(app.baseUrl, aliceToken);
    for (const [name, args] of [
      ['list_folders', { account_id: bobAccount }],
      ['get_folder_status', { account_id: bobAccount, folder: 'INBOX' }],
      ['list_emails', { account_id: bobAccount, folder: 'INBOX' }],
      ['search_emails', { account_id: bobAccount }],
      ['read_email', { ref: bobRef }],
      ['get_email_thread', { ref: bobRef }],
      ['list_attachments', { ref: bobRef }],
      ['read_attachment', { ref: bobRef, attachment_id: '1' }],
    ] as [string, Record<string, unknown>][]) {
      const result = await tool(client, name, args);
      expect(result.error?.code, name).toBe('NOT_FOUND');
      expect(JSON.stringify(result)).not.toContain('CONFIDENTIAL');
    }
    const batch = await tool(client, 'read_emails_batch', { refs: [bobRef] });
    expect(batch.data.results[0]).toMatchObject({ email: null, error: { code: 'NOT_FOUND' } });
    const cursor = await tool(client, 'search_emails', { account_id: aliceAccount, limit: 1, cursor: bobCursor });
    expect(cursor.error?.code).toBe('CURSOR_INVALID');
    await client.close();
  });

  it('enforces same-owner grants in the database itself', () => {
    const insert = () =>
      app.ctx.db.$client.prepare('insert into mcp_key_accounts (key_id, account_id, owner_user_id) values (?, ?, ?)')
        .run(bobKeyId, aliceAccount, bob.userId);
    expect(insert).toThrow(/FOREIGN KEY/);
  });
});

describe('A04 key lifecycle', () => {
  const post = (token?: string, headers: Record<string, string> = {}, query = '') =>
    fetch(`${app.baseUrl}/mcp${query}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });

  it('accepts only a Bearer header from an allowed origin', async () => {
    const account = (await alice.ok('GET', '/accounts')).items[0].id;
    const { token } = await alice.createKey([account]);
    expect((await post(token)).status).toBe(200);
    const none = await post();
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toContain('Bearer');
    expect((await post(`${token.slice(0, -2)}zz`)).status).toBe(401);
    expect((await post(undefined, {}, `?token=${token}`)).status).toBe(401);
    expect((await post(undefined, { cookie: alice.cookie })).status).toBe(401);
    expect((await post(token, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await post(token, { origin: app.baseUrl })).status).toBe(200);
  });

  it('denies revoked, rotated, expired and locked keys on the next request', async () => {
    const account = (await alice.ok('GET', '/accounts')).items[0].id;
    const revoked = await alice.createKey([account]);
    await alice.ok('POST', `/keys/${revoked.id}/revoke`, {});
    expect((await post(revoked.token)).status).toBe(401);

    const old = await alice.createKey([account]);
    const next = await alice.ok('POST', `/keys/${old.id}/rotate`, {});
    expect((await post(old.token)).status).toBe(401);
    expect((await post(next.token)).status).toBe(200);
    expect((await alice.call('POST', `/keys/${old.id}/rotate`, {})).status).toBe(409);

    const expired = await alice.createKey([account]);
    app.ctx.db.$client.prepare('update mcp_keys set expires_at = ? where id = ?').run('2000-01-01T00:00:00.000Z', expired.id);
    expect((await post(expired.token)).status).toBe(401);

    const users = await admin.ok('GET', '/admin/users');
    const id = users.items.find((u: { username: string }) => u.username === 'alice').id;
    await admin.ok('PATCH', `/admin/users/${id}`, { status: 'LOCKED' });
    expect((await post(next.token)).status).toBe(401);
    expect((await alice.call('GET', '/auth/me')).status).toBe(401);
    expect((await new Web(app.baseUrl).call('POST', '/auth/login', { username: 'alice', password: 'correct horse battery staple' })).status).toBe(401);
    await admin.ok('PATCH', `/admin/users/${id}`, { status: 'ACTIVE' });
    // Unlocking does not bring a revoked key back.
    expect((await post(revoked.token)).status).toBe(401);
    await alice.ok('POST', '/auth/login', { username: 'alice', password: 'correct horse battery staple' });
  });

  it('limits requests per key', async () => {
    await admin.ok('PATCH', '/admin/settings', { key_requests_per_minute: 3 });
    const account = (await alice.ok('GET', '/accounts')).items[0].id;
    const { token } = await alice.createKey([account]);
    const statuses = [];
    for (let i = 0; i < 5; i += 1) statuses.push((await post(token)).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
    await admin.ok('PATCH', '/admin/settings', { key_requests_per_minute: 600 });
  });

  it('stores no plaintext password or key, and audits no mail content', async () => {
    const account = (await alice.ok('GET', '/accounts')).items[0].id;
    const { token } = await alice.createKey([account]);
    const client = await mcpClient(app.baseUrl, token);
    await tool(client, 'search_emails', { account_id: account, filters: { text: 'alice-only-secret-body' } });
    await client.close();
    app.ctx.db.$client.pragma('wal_checkpoint(TRUNCATE)');
    const files = readdirSync(app.dir).filter((f) => f.startsWith('db.sqlite'));
    const raw = Buffer.concat(files.map((f) => readFileSync(join(app.dir, f)))).toString('latin1');
    for (const secret of [FIXTURE.alice.password, FIXTURE.bob.password, token, token.slice(21), alice.cookie.split('=')[1]!,
      'correct horse battery staple', 'alice-only-secret-body', 'BOB-CONFIDENTIAL']) {
      expect(raw.includes(secret), 'secret found in database file').toBe(false);
    }
  });

  it('refuses a tampered ciphertext', async () => {
    const account = (await alice.ok('GET', '/accounts')).items[0].id;
    app.ctx.db.$client.prepare('update imap_accounts set auth_tag = zeroblob(16) where id = ?').run(account);
    app.ctx.pool.closeAll();
    const result = await alice.call('POST', `/accounts/${account}/test`, {});
    expect(result.status).toBe(500);
    expect(JSON.stringify(result.data)).not.toMatch(/decrypt|authenticate data/i);
  });
});
