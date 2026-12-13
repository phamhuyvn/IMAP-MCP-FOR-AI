// OAuth 2.1 authorization server for MCP clients: public clients, authorization code with PKCE,
// rotating refresh tokens. A grant is an mcp_keys row, so scopes, ownership and revocation are
// enforced by the same code as API keys.
import { createHash, randomUUID } from 'node:crypto';
import { and, count, eq, isNull, lt, notInArray } from 'drizzle-orm';
import { SCOPES, type OauthRequest, type OauthRequestDto, type Scope } from '@mailgateway/contracts';
import { randomToken, safeEqual, sha256 } from '../../infrastructure/crypto/keys';
import { mcpKeys, oauthClients, oauthTokens } from '../../infrastructure/db/schema';
import { AppError } from '../../shared/errors';
import { inMs, nowIso, type AppContext } from '../context';
import type { KeyPrincipal, KeysService } from '../keys/service';

export const ACCESS_TTL_SECONDS = 3600;
const CODE_TTL_MS = 5 * 60_000;
const MAX_CLIENTS = 500;
const UNUSED_CLIENT_TTL_MS = 24 * 3_600_000;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** RFC 6749 §5.2 error, the only error shape of the token and registration endpoints. */
export class OauthError extends Error {
  constructor(
    readonly error: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const invalidGrant = () => new OauthError('invalid_grant', 'The grant is invalid, expired or revoked');

type TokenRow = typeof oauthTokens.$inferSelect;

export function parseRedirect(value: string): URL | null {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.hash || url.username || url.password) return null;
  return url;
}

export class OauthService {
  constructor(
    private readonly ctx: AppContext,
    private readonly keys: KeysService,
  ) {}

  private get db() {
    return this.ctx.db;
  }

  get resource(): string {
    return `${this.ctx.config.baseUrl}/mcp`;
  }

  private allowedRedirect(value: string): boolean {
    const url = parseRedirect(value);
    if (!url) return false;
    if (url.protocol === 'http:') return LOOPBACK.has(url.hostname);
    return url.protocol === 'https:' && this.ctx.config.OAUTH_REDIRECT_HOSTS.includes(url.hostname);
  }

  register(name: string, redirectUris: string[]) {
    if (!redirectUris.every((uri) => this.allowedRedirect(uri))) {
      throw new OauthError('invalid_redirect_uri', 'This server does not accept that redirect URI');
    }
    const total = this.db.select({ total: count() }).from(oauthClients).get()?.total ?? 0;
    if (total >= MAX_CLIENTS) throw new OauthError('temporarily_unavailable', 'Too many registered clients', 503);
    const client = { id: randomUUID(), name, redirectUris: JSON.stringify(redirectUris), createdAt: nowIso() };
    this.db.insert(oauthClients).values(client).run();
    return client;
  }

  /** Validates an authorization request. Nothing is redirected to a URI that was not registered. */
  describe(request: OauthRequest): OauthRequestDto {
    const client = this.db.select().from(oauthClients).where(eq(oauthClients.id, request.client_id)).get();
    if (!client) throw new AppError('VALIDATION_ERROR', 'Unknown OAuth client');
    const registered = JSON.parse(client.redirectUris) as string[];
    const target = parseRedirect(request.redirect_uri);
    // RFC 8252: the port of a loopback redirect changes between sessions.
    const matches = (uri: string) => {
      if (uri === request.redirect_uri) return true;
      const known = new URL(uri);
      if (!target || known.protocol !== 'http:' || !LOOPBACK.has(known.hostname)) return false;
      known.port = target.port;
      return known.href === target.href;
    };
    if (!target || !registered.some(matches) || !this.allowedRedirect(request.redirect_uri)) {
      throw new AppError('VALIDATION_ERROR', 'The redirect URI is not registered for this client');
    }
    if (request.resource !== undefined && request.resource !== this.resource) {
      throw new AppError('VALIDATION_ERROR', 'Unknown resource');
    }
    const asked = (request.scope ?? '').split(' ');
    const scopes: Scope[] = SCOPES.filter((scope) => asked.includes(scope));
    return { client_name: client.name, redirect_host: target.host, scopes: scopes.length ? scopes : [...SCOPES] };
  }

  private redirect(request: OauthRequest, params: Record<string, string>): string {
    const url = new URL(request.redirect_uri);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    if (request.state !== undefined) url.searchParams.set('state', request.state);
    url.searchParams.set('iss', this.ctx.config.baseUrl);
    return url.href;
  }

  deny(request: OauthRequest): string {
    this.describe(request);
    return this.redirect(request, { error: 'access_denied' });
  }

  approve(
    userId: string,
    request: OauthRequest,
    choice: { account_ids: string[]; scopes: Scope[]; expires_in_days: number },
  ): { redirectUrl: string; grantId: string } {
    const info = this.describe(request);
    if (!choice.scopes.every((scope) => info.scopes.includes(scope))) {
      throw new AppError('VALIDATION_ERROR', 'A scope was not requested by the client');
    }
    // All or nothing: a refused new grant must not cost the client the one it already has.
    const { grant, code } = this.db.transaction(() => {
      this.revokeEarlierGrants(userId, request.client_id);
      const created = this.keys.createOauthGrant(userId, { name: info.client_name, ...choice });
      const issued = this.issue('code', created.id, request.client_id, inMs(CODE_TTL_MS), {
        redirectUri: request.redirect_uri,
        codeChallenge: request.code_challenge,
      });
      return { grant: created, code: issued };
    });
    return { redirectUrl: this.redirect(request, { code }), grantId: grant.id };
  }

  /** Authorizing a client again replaces what it had, so reconnecting does not use up the quota. */
  private revokeEarlierGrants(userId: string, clientId: string): void {
    const rows = this.db
      .selectDistinct({ keyId: oauthTokens.keyId })
      .from(oauthTokens)
      .innerJoin(mcpKeys, eq(mcpKeys.id, oauthTokens.keyId))
      .where(and(eq(oauthTokens.clientId, clientId), eq(mcpKeys.ownerUserId, userId), isNull(mcpKeys.revokedAt)))
      .all();
    for (const { keyId } of rows) this.keys.revoke(userId, keyId);
  }

  private issue(
    kind: TokenRow['kind'],
    keyId: string,
    clientId: string,
    expiresAt: string,
    extra: { redirectUri?: string; codeChallenge?: string } = {},
  ): string {
    const prefix = { code: 'mgw_oac_', access: 'mgw_oat_', refresh: 'mgw_ort_' }[kind];
    const token = `${prefix}${randomToken(32)}`;
    this.db
      .insert(oauthTokens)
      .values({ tokenHash: sha256(token), kind, keyId, clientId, expiresAt, createdAt: nowIso(), ...extra })
      .run();
    return token;
  }

  /**
   * Looks a single-use credential up and marks it used. Presenting it a second time means it leaked
   * (or the client is broken), so the whole grant is revoked.
   */
  private consume(kind: 'code' | 'refresh', token: string, clientId: string, check: (row: TokenRow) => boolean) {
    const row = this.db.select().from(oauthTokens).where(eq(oauthTokens.tokenHash, sha256(token))).get();
    if (!row || row.kind !== kind || row.clientId !== clientId) throw invalidGrant();
    if (row.usedAt) {
      this.revokeGrant(row.keyId);
      this.ctx.audit.record({ event: 'oauth.reuse', status: 'denied', keyId: row.keyId, requestId: randomUUID() });
      throw invalidGrant();
    }
    if (Date.parse(row.expiresAt) <= Date.now() || !check(row)) throw invalidGrant();
    const marked = this.db
      .update(oauthTokens)
      .set({ usedAt: nowIso() })
      .where(and(eq(oauthTokens.tokenHash, row.tokenHash), isNull(oauthTokens.usedAt)))
      .run();
    if (marked.changes !== 1) throw invalidGrant();
    return row;
  }

  private tokens(keyId: string, clientId: string) {
    const principal = this.keys.authenticateGrant(keyId);
    if (!principal) throw invalidGrant();
    // The refresh token lives as long as the grant the user approved.
    const grantEnd = this.keys.list(principal.userId).find((key) => key.id === keyId)!.expires_at;
    const accessEnd = inMs(ACCESS_TTL_SECONDS * 1000);
    return {
      access_token: this.issue('access', keyId, clientId, accessEnd < grantEnd ? accessEnd : grantEnd),
      token_type: 'Bearer',
      expires_in: ACCESS_TTL_SECONDS,
      refresh_token: this.issue('refresh', keyId, clientId, grantEnd),
      scope: principal.scopes.join(' '),
    };
  }

  exchangeCode(input: { code: string; clientId: string; redirectUri: string; verifier: string }) {
    const challenge = createHash('sha256').update(input.verifier).digest('base64url');
    const row = this.consume(
      'code',
      input.code,
      input.clientId,
      (code) => code.redirectUri === input.redirectUri && safeEqual(code.codeChallenge ?? '', challenge),
    );
    return this.tokens(row.keyId, input.clientId);
  }

  refresh(token: string, clientId: string) {
    const row = this.consume('refresh', token, clientId, () => true);
    return this.tokens(row.keyId, clientId);
  }

  private revokeGrant(keyId: string): void {
    const principal = this.keys.authenticateGrant(keyId);
    if (principal) this.keys.revoke(principal.userId, keyId);
  }

  /** RFC 7009: revoking any token of a grant ends the grant. Unknown tokens are ignored. */
  revoke(token: string, clientId: string): void {
    const row = this.db.select().from(oauthTokens).where(eq(oauthTokens.tokenHash, sha256(token))).get();
    if (row && row.clientId === clientId) this.revokeGrant(row.keyId);
  }

  authenticate(token: string): KeyPrincipal | null {
    if (!token.startsWith('mgw_oat_')) return null;
    const row = this.db.select().from(oauthTokens).where(eq(oauthTokens.tokenHash, sha256(token))).get();
    if (!row || row.kind !== 'access' || Date.parse(row.expiresAt) <= Date.now()) return null;
    return this.keys.authenticateGrant(row.keyId);
  }
}

/** Expired tokens go; so do registrations that never led to a grant. */
export function purgeOauth(ctx: AppContext): void {
  ctx.db.delete(oauthTokens).where(lt(oauthTokens.expiresAt, nowIso())).run();
  ctx.db
    .delete(oauthClients)
    .where(
      and(
        lt(oauthClients.createdAt, new Date(Date.now() - UNUSED_CLIENT_TTL_MS).toISOString()),
        notInArray(oauthClients.id, ctx.db.select({ id: oauthTokens.clientId }).from(oauthTokens)),
      ),
    )
    .run();
}
