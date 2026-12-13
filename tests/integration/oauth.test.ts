import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { KeyDto } from '@mailgateway/contracts';
import { RateLimiter } from '../../apps/server/src/shared/limits';
import { createUsers, mcpClient, startApp, tool, type TestApp, type Web } from '../helpers/app';
import { resetMailbox, seed } from '../helpers/mailbox';

let app: TestApp;
let alice: Web;
let bob: Web;
let accountId: string;

const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

beforeAll(async () => {
  await resetMailbox('alice');
  await seed('alice', 'INBOX', [{ subject: 'oauth mail', text: 'body' }]);
  app = await startApp();
  ({ alice, bob } = await createUsers(app));
  accountId = (await alice.addAccount('alice')).id;
});
// Every test registers a client; the per-address limit is checked on its own below.
beforeEach(() => {
  app.ctx.limiter = new RateLimiter(60_000);
});
afterAll(() => app.close());

const register = async (redirect = CALLBACK, extra: object = {}) => {
  const response = await fetch(`${app.baseUrl}/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect], ...extra }),
  });
  return { status: response.status, body: (await response.json()) as Record<string, string> };
};

const token = async (params: Record<string, string>) => {
  const response = await fetch(`${app.baseUrl}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  expect(response.headers.get('cache-control')).toBe('no-store');
  return { status: response.status, body: (await response.json()) as Record<string, string> };
};

function authorization(clientId: string, extra: Record<string, string> = {}) {
  const verifier = randomBytes(32).toString('base64url');
  const request = {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state: 'xyz',
    resource: `${app.baseUrl}/mcp`,
    ...extra,
  };
  return { verifier, request };
}

const approve = (web: Web, request: object, extra: object = {}) =>
  web.call('POST', '/oauth/consent', {
    approve: true,
    request,
    account_ids: [accountId],
    scopes: ['accounts:list', 'emails:search'],
    ...extra,
  });

/** Registers a client, lets alice consent and exchanges the code. */
async function connect() {
  const clientId = (await register()).body['client_id']!;
  const { verifier, request } = authorization(clientId);
  const consent = await approve(alice, request);
  if (!consent.data.redirect_url) throw new Error(JSON.stringify(consent.data));
  const redirect = new URL(consent.data.redirect_url);
  const exchange = {
    grant_type: 'authorization_code',
    code: redirect.searchParams.get('code')!,
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_verifier: verifier,
  };
  const issued = await token(exchange);
  return { clientId, redirect, exchange, issued };
}

const refresh = (clientId: string, value: string) =>
  token({ grant_type: 'refresh_token', refresh_token: value, client_id: clientId });
const mcpStatus = async (bearer: string) =>
  (await fetch(`${app.baseUrl}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${bearer}` }, body: '{}' })).status;

describe('OAuth discovery and registration', () => {
  it('points an unauthenticated MCP client to the metadata', async () => {
    const response = await fetch(`${app.baseUrl}/mcp`, { method: 'POST', body: '{}' });
    expect(response.status).toBe(401);
    const url = /resource_metadata="([^"]+)"/.exec(response.headers.get('www-authenticate')!)![1]!;
    const resource = (await (await fetch(url)).json()) as { resource: string; authorization_servers: string[] };
    expect(resource).toMatchObject({ resource: `${app.baseUrl}/mcp`, authorization_servers: [app.baseUrl] });
    const server = await (await fetch(`${app.baseUrl}/.well-known/oauth-authorization-server`)).json();
    expect(server).toMatchObject({
      issuer: app.baseUrl,
      code_challenge_methods_supported: ['S256'],
      registration_endpoint: `${app.baseUrl}/oauth/register`,
      token_endpoint_auth_methods_supported: ['none'],
    });
    expect((await fetch(`${app.baseUrl}/.well-known/openid-configuration`)).status).toBe(404);
  });

  it('limits registrations per address', async () => {
    const statuses = [];
    for (let i = 0; i < 12; i += 1) statuses.push((await register()).status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(10);
    expect(statuses.at(-1)).toBe(429);
  });

  it('accepts only allowed redirect targets', async () => {
    expect((await register()).status).toBe(201);
    expect((await register('http://127.0.0.1:5555/callback')).status).toBe(201);
    for (const bad of ['https://evil.example/cb', 'https://claude.ai.evil.example/cb', 'http://claude.ai/cb', 'javascript:alert(1)', `${CALLBACK}#x`]) {
      expect(await register(bad)).toMatchObject({ status: 400, body: { error: 'invalid_redirect_uri' } });
    }
  });
});

describe('OAuth authorization code and tokens', () => {
  it('needs a signed-in user, CSRF, a registered redirect URI and the right resource', async () => {
    const clientId = (await register()).body['client_id']!;
    const { request } = authorization(clientId);
    expect((await fetch(`${app.baseUrl}/api/v1/oauth/request?${new URLSearchParams(request)}`)).status).toBe(401);
    const info = await alice.call('GET', `/oauth/request?${new URLSearchParams(request)}`);
    expect(info.data).toMatchObject({ client_name: 'Claude', redirect_host: 'claude.ai' });
    expect((await approve(alice, request, {})).status).toBe(200);
    expect((await alice.call('POST', '/oauth/consent', { approve: false, request }, { 'x-csrf-token': 'no' })).status).toBe(403);
    for (const change of [{ redirect_uri: 'https://claude.ai/other' }, { resource: 'https://else.example/mcp' }, { code_challenge_method: 'plain' }, { client_id: 'nobody' }]) {
      expect((await approve(alice, { ...request, ...change })).status).toBe(400);
    }
    const denied = await alice.call('POST', '/oauth/consent', { approve: false, request });
    const url = new URL(denied.data.redirect_url);
    expect([url.searchParams.get('error'), url.searchParams.get('code')]).toEqual(['access_denied', null]);
  });

  it('cannot grant a mailbox the user does not own', async () => {
    const { request } = authorization((await register()).body['client_id']!);
    expect((await approve(bob, request)).status).toBe(404);
  });

  it('issues tokens that work over MCP with exactly the consented scopes', async () => {
    const { redirect, issued } = await connect();
    expect([redirect.origin + redirect.pathname, redirect.searchParams.get('state'), redirect.searchParams.get('iss')]).toEqual([CALLBACK, 'xyz', app.baseUrl]);
    expect(issued).toMatchObject({ status: 200, body: { token_type: 'Bearer', expires_in: 3600, scope: expect.any(String) } });
    const client = await mcpClient(app.baseUrl, issued.body['access_token']!);
    expect((await tool(client, 'list_accounts')).data.accounts).toHaveLength(1);
    expect((await tool(client, 'list_folders', { account_id: accountId })).error?.code).toBe('FORBIDDEN');
    await client.close();
    // A refresh token or code is not an access token.
    expect(await mcpStatus(issued.body['refresh_token']!)).toBe(401);
  });

  it('replaces the earlier grant when the same client is authorized again', async () => {
    const { clientId, issued } = await connect();
    const { request } = authorization(clientId);
    expect((await approve(alice, request)).status).toBe(200);
    expect(await mcpStatus(issued.body['access_token']!)).toBe(401);
  });

  it('keeps the current grant when the new authorization is refused', async () => {
    const { clientId, issued } = await connect();
    const { request } = authorization(clientId);
    expect((await approve(alice, request, { account_ids: ['00000000-0000-4000-8000-000000000000'] })).status).toBe(404);
    expect(await mcpStatus(issued.body['access_token']!)).not.toBe(401);
  });

  it('refuses a wrong verifier and a replayed code, ending the grant', async () => {
    const clientId = (await register()).body['client_id']!;
    const { request } = authorization(clientId);
    const code = new URL((await approve(alice, request)).data.redirect_url).searchParams.get('code')!;
    const wrong = await token({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: CALLBACK, code_verifier: 'a'.repeat(43) });
    expect(wrong).toMatchObject({ status: 400, body: { error: 'invalid_grant' } });

    const { exchange, issued } = await connect();
    expect((await token(exchange)).body['error']).toBe('invalid_grant');
    expect(await mcpStatus(issued.body['access_token']!)).toBe(401);
  });

  it('rotates refresh tokens and treats reuse as theft', async () => {
    const { clientId, issued } = await connect();
    const first = issued.body['refresh_token']!;
    expect((await refresh((await register()).body['client_id']!, first)).body['error']).toBe('invalid_grant');
    const second = await refresh(clientId, first);
    expect(second.status).toBe(200);
    expect(second.body['refresh_token']).not.toBe(first);
    expect((await refresh(clientId, first)).body['error']).toBe('invalid_grant');
    expect((await refresh(clientId, second.body['refresh_token']!)).body['error']).toBe('invalid_grant');
    expect(await mcpStatus(second.body['access_token']!)).toBe(401);
  });

  it('is listed with the API keys, cannot be rotated and is revocable from the web', async () => {
    const { clientId, issued } = await connect();
    const { items } = (await alice.call('GET', '/keys')).data as { items: KeyDto[] };
    const grant = items.find((key) => key.kind === 'oauth' && key.status === 'active')!;
    expect(grant.name).toBe('Claude');
    expect((await alice.call('POST', `/keys/${grant.id}/rotate`, {})).status).toBe(409);
    for (const key of items.filter((k) => k.kind === 'oauth' && k.status === 'active')) {
      await alice.ok('POST', `/keys/${key.id}/revoke`, {});
    }
    expect(await mcpStatus(issued.body['access_token']!)).toBe(401);
    expect((await refresh(clientId, issued.body['refresh_token']!)).body['error']).toBe('invalid_grant');
  });

  it('can be revoked by the client, and stores no token in clear text', async () => {
    const { clientId, issued } = await connect();
    const rows = app.ctx.db.$client.prepare('select token_hash from oauth_tokens').all();
    expect(JSON.stringify(rows)).not.toContain(issued.body['access_token']);
    const revoked = await fetch(`${app.baseUrl}/oauth/revoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: issued.body['refresh_token']!, client_id: clientId }).toString(),
    });
    expect(revoked.status).toBe(200);
    expect(await mcpStatus(issued.body['access_token']!)).toBe(401);
  });
});
