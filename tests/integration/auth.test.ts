import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUsers, PASSWORD, startApp, Web, type TestApp } from '../helpers/app';

let app: TestApp;
let admin: Web;

beforeAll(async () => {
  app = await startApp();
  ({ admin } = await createUsers(app));
});
afterAll(() => app.close());

const tokenOf = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get('token')!;
const signIn = async (username: string, password = PASSWORD) => {
  const web = new Web(app.baseUrl);
  const response = await web.call('POST', '/auth/login', { username, password });
  return { web, response };
};

describe('A01 bootstrap, invitation, login, reset', () => {
  it('has no public registration and bootstraps only one admin', async () => {
    const anonymous = new Web(app.baseUrl);
    const response = await anonymous.call('POST', '/auth/register', {
      token: 'x'.repeat(43), username: 'mallory', display_name: 'm', password: PASSWORD,
    });
    expect(response.status).toBe(400);
    await expect(app.services.users.bootstrapAdmin('other', 'o', PASSWORD)).rejects.toThrow('already exists');
  });

  it('uses an invitation once and only for the intended username', async () => {
    const link = await admin.ok('POST', '/admin/invitations', { username: 'carol' });
    const body = { token: tokenOf(link.url), display_name: 'Carol', password: PASSWORD };
    expect((await new Web(app.baseUrl).call('POST', '/auth/register', { ...body, username: 'eve' })).status).toBe(400);
    expect((await new Web(app.baseUrl).call('POST', '/auth/register', { ...body, username: 'carol' })).status).toBe(200);
    expect((await new Web(app.baseUrl).call('POST', '/auth/register', { ...body, username: 'carol' })).status).toBe(400);
  });

  it('answers wrong password and unknown user identically', async () => {
    const wrong = await signIn('alice', 'wrong password value');
    const unknown = await signIn('nobody', 'wrong password value');
    expect(wrong.response.status).toBe(401);
    expect(unknown.response.data.error.message).toBe(wrong.response.data.error.message);
  });

  it('sets a hardened cookie and rotates the session on login', async () => {
    const first = await signIn('alice');
    const cookie = first.response.headers.getSetCookie()[0]!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const old = first.web.cookie;
    await first.web.ok('POST', '/auth/login', { username: 'alice', password: PASSWORD });
    expect(first.web.cookie).not.toBe(old);
    const stale = new Web(app.baseUrl);
    stale.cookie = old;
    expect((await stale.call('GET', '/auth/me')).status).toBe(401);
  });

  it('logs out and revokes individual and all sessions', async () => {
    const a = await signIn('alice');
    const b = await signIn('alice');
    const { items } = await a.web.ok('GET', '/auth/sessions');
    const other = items.find((s: { current: boolean }) => !s.current);
    await a.web.ok('DELETE', `/auth/sessions/${other.id}`);
    await a.web.ok('POST', '/auth/logout', { all: true });
    expect((await a.web.call('GET', '/auth/me')).status).toBe(401);
    expect((await b.web.call('GET', '/auth/me')).status).toBe(401);
  });

  it('resets a password with a one-time admin link and revokes sessions', async () => {
    const before = await signIn('carol');
    const users = await admin.ok('GET', '/admin/users');
    const carol = users.items.find((u: { username: string }) => u.username === 'carol');
    const link = await admin.ok('POST', `/admin/users/${carol.id}/reset`, {});
    const body = { token: tokenOf(link.url), password: 'a brand new long password' };
    expect((await new Web(app.baseUrl).call('POST', '/auth/reset', body)).status).toBe(204);
    expect((await new Web(app.baseUrl).call('POST', '/auth/reset', body)).status).toBe(400);
    expect((await before.web.call('GET', '/auth/me')).status).toBe(401);
    expect((await signIn('carol', body.password)).response.status).toBe(200);
  });

  it('changes the password only with the current one', async () => {
    const session = await signIn('alice');
    const wrong = await session.web.call('POST', '/auth/change-password', { current_password: 'nope', new_password: 'another long password' });
    expect(wrong.status).toBe(400);
  });
});

describe('CSRF, Origin and Host', () => {
  it('requires the CSRF token and the same origin for mutations', async () => {
    const session = await signIn('alice');
    const csrf = session.web.csrf;
    session.web.csrf = '';
    expect((await session.web.call('POST', '/auth/logout', {})).data.error.code).toBe('CSRF_FAILED');
    session.web.csrf = csrf;
    const foreign = await session.web.call('POST', '/auth/logout', {}, { origin: 'https://evil.example' });
    expect(foreign.status).toBe(403);
    const login = await new Web(app.baseUrl).call('POST', '/auth/login', { username: 'alice', password: PASSWORD }, { origin: 'https://evil.example' });
    expect(login.status).toBe(403);
  });

  it('marks API responses no-store and sends security headers', async () => {
    const { web } = await signIn('alice');
    const response = await web.call('GET', '/auth/me');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(response.headers.get('x-frame-options')).toBe('DENY');
  });

  it('keeps admin routes closed to users', async () => {
    const { web } = await signIn('alice');
    for (const [method, path] of [
      ['GET', '/admin/users'], ['GET', '/admin/settings'], ['GET', '/admin/audit'],
      ['PATCH', '/admin/settings'], ['POST', '/admin/invitations'],
    ] as const) {
      expect((await web.call(method, path, method === 'GET' ? undefined : {})).status, path).toBe(403);
    }
  });

  it('rate limits login attempts per username', async () => {
    let limited = false;
    for (let i = 0; i < 14 && !limited; i += 1) limited = (await signIn('ratelimited', 'bad password value')).response.status === 429;
    expect(limited).toBe(true);
  });
});
