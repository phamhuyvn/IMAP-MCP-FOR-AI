import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { buildApp } from '../../apps/server/src/app';
import { isBlockedAddress } from '../../apps/server/src/infrastructure/egress/address';
import type { NetworkRules } from '../../apps/server/src/infrastructure/egress/policy';
import { loadConfig } from '../../apps/server/src/shared/config';
import { FIXTURE, IMAP, type FixtureUser } from './mailbox';

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

/**
 * Reaches the local fixture without weakening production: only these names resolve, and only the
 * loopback address is exempted. The server entrypoint cannot be configured this way.
 */
export const fixtureRules: NetworkRules = {
  resolve: async (host) => {
    if (['imap.test.local', 'wrong.test.local'].includes(host)) return ['127.0.0.1'];
    if (host === 'private.test.local') return ['10.0.0.5'];
    if (host === 'mixed.test.local') return ['93.184.216.34', '127.0.0.2'];
    throw new Error('unknown test host');
  },
  isBlocked: (address) => address !== '127.0.0.1' && isBlockedAddress(address),
};

export async function startApp(env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mgw-it-'));
  writeFileSync(join(dir, 'master_key'), randomBytes(32));
  writeFileSync(join(dir, 'cursor_key'), randomBytes(32));
  const port = env['PORT'] ? Number(env['PORT']) : await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const config = loadConfig({
    NODE_ENV: 'test',
    PUBLIC_BASE_URL: baseUrl,
    PORT: String(port),
    DB_PATH: join(dir, 'db.sqlite'),
    MASTER_KEY_FILE: join(dir, 'master_key'),
    CURSOR_KEY_FILE: join(dir, 'cursor_key'),
    LOG_LEVEL: 'silent',
    TESTS_PER_MINUTE: '60',
    ALLOWED_IMAP_HOSTS: 'imap.test.local,wrong.test.local,private.test.local,mixed.test.local',
    ...env,
  });
  const built = await buildApp({ config, networkRules: fixtureRules });
  built.ctx.settings.update(
    { allowed_imap_ports: [IMAP.tlsPort, IMAP.starttlsPort], key_requests_per_minute: 600 },
    null,
  );
  await built.app.listen({ host: '127.0.0.1', port });
  return {
    ...built,
    baseUrl,
    dir,
    close: async () => {
      await built.app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
export type TestApp = Awaited<ReturnType<typeof startApp>>;

/** A browser-like REST client: cookie jar, Origin header and CSRF token. */
export class Web {
  cookie = '';
  csrf = '';
  userId = '';

  constructor(readonly baseUrl: string) {}

  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const response = await fetch(`${this.baseUrl}/api/v1${path}`, {
      method,
      headers: {
        origin: this.baseUrl,
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(this.csrf ? { 'x-csrf-token': this.csrf } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const set = response.headers.getSetCookie()[0];
    if (set) this.cookie = set.split(';')[0]!;
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (data?.csrf_token) {
      this.csrf = data.csrf_token;
      this.userId = data.user.id;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, data: data as any, headers: response.headers };
  }

  async ok(method: string, path: string, body?: unknown) {
    const response = await this.call(method, path, body);
    if (response.status >= 300) {
      throw new Error(`${method} ${path} -> ${response.status} ${JSON.stringify(response.data)}`);
    }
    return response.data;
  }

  addAccount(user: FixtureUser, extra: object = {}) {
    return this.ok('POST', '/accounts', {
      display_name: user,
      host: IMAP.host,
      port: IMAP.tlsPort,
      tls_mode: 'tls',
      ...FIXTURE[user],
      ...extra,
    });
  }

  createKey(accountIds: string[], scopes: string[] = ALL_SCOPES) {
    return this.ok('POST', '/keys', { name: 'test key', account_ids: accountIds, scopes });
  }
}

export const ALL_SCOPES = ['accounts:list', 'folders:read', 'emails:search', 'emails:read', 'threads:read', 'attachments:read'];
export const PASSWORD = 'correct horse battery staple';

/** Creates the admin and two ordinary users through the real invitation flow. */
export async function createUsers(app: TestApp) {
  await app.services.users.bootstrapAdmin('admin', 'Admin', PASSWORD);
  const admin = new Web(app.baseUrl);
  await admin.ok('POST', '/auth/login', { username: 'admin', password: PASSWORD });
  const invite = async (username: string) => {
    const link = await admin.ok('POST', '/admin/invitations', { username });
    const token = new URLSearchParams(new URL(link.url).hash.slice(1)).get('token');
    const web = new Web(app.baseUrl);
    await web.ok('POST', '/auth/register', { token, username, display_name: username, password: PASSWORD });
    return web;
  };
  return { admin, alice: await invite('alice'), bob: await invite('bob') };
}

export async function mcpClient(baseUrl: string, token: string, mode: 'legacy' | 'auto' = 'legacy') {
  const client = new Client({ name: 'mgw-test', version: '1.0.0' }, { versionNegotiation: { mode } });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

/** Calls a tool and returns its structured output, or the error payload. */
export async function tool(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as { type: string; text?: string }[];
  if (result.isError) {
    const text = content[0]?.text ?? '';
    return { error: (text.startsWith('{') ? JSON.parse(text) : { code: 'SDK_VALIDATION', message: text }) as { code: string; message: string } };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { data: result.structuredContent as any, content };
}
