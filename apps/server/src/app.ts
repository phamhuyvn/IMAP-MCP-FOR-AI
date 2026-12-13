import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { Keyring, loadKeyFile, TokenSealer } from './infrastructure/crypto/keys';
import { openDatabase } from './infrastructure/db';
import { invitations, passwordResets, sessions } from './infrastructure/db/schema';
import { EgressPolicy, type NetworkRules } from './infrastructure/egress/policy';
import { createLogger } from './infrastructure/logging';
import { registerAccountRoutes } from './modules/accounts/routes';
import { AccountsService } from './modules/accounts/service';
import { ParserSandbox } from './modules/attachments/sandbox';
import { AuditService } from './modules/audit/service';
import { registerAuthRoutes } from './modules/auth/routes';
import { AuthService } from './modules/auth/service';
import type { AppContext } from './modules/context';
import { createGuards } from './modules/http';
import { ImapPool } from './modules/imap/pool';
import { registerKeyRoutes } from './modules/keys/routes';
import { registerOauthRoutes } from './modules/oauth/routes';
import { OauthService, purgeOauth } from './modules/oauth/service';
import { KeysService } from './modules/keys/service';
import { registerMcpRoute } from './modules/mcp/route';
import { ToolService } from './modules/mcp/tools';
import { SettingsService } from './modules/settings/service';
import { registerSystemRoutes } from './modules/system/routes';
import { UsersService } from './modules/users/service';
import type { Config } from './shared/config';
import { AppError } from './shared/errors';
import { ActivityRegistry, ConcurrencyGate, RateLimiter, ToolMetrics } from './shared/limits';
import { lt } from 'drizzle-orm';

export interface AppOptions {
  config: Config;
  /** Tests only: lets the suite reach a local fixture. The entrypoint never passes it. */
  networkRules?: NetworkRules;
}

export function createContext({ config, networkRules }: AppOptions) {
  // Secrets are loaded first: a missing or malformed key file stops startup.
  const masterKeys = new Map([[config.MASTER_KEY_VERSION, loadKeyFile(config.MASTER_KEY_FILE, 'MASTER_KEY_FILE')]]);
  for (const entry of config.MASTER_KEY_OLD_FILES) {
    const [version, ...path] = entry.split(':');
    masterKeys.set(Number(version), loadKeyFile(path.join(':'), 'MASTER_KEY_OLD_FILES'));
  }
  const keyring = new Keyring(masterKeys, config.MASTER_KEY_VERSION);
  const sealer = new TokenSealer(loadKeyFile(config.CURSOR_KEY_FILE, 'CURSOR_KEY_FILE'));

  const { db, sqlite } = openDatabase(config.DB_PATH, config.migrationsDir);
  const settings = new SettingsService(db, config.ALLOWED_IMAP_HOSTS);
  const egress = new EgressPolicy(
    { hosts: () => settings.get().allowed_imap_hosts, ports: () => settings.get().allowed_imap_ports },
    networkRules,
  );
  const ctx: AppContext = {
    config,
    db,
    logger: createLogger(config.LOG_LEVEL),
    keyring,
    sealer,
    egress,
    pool: new ImapPool(config.IMAP_CONNECTIONS_PER_ACCOUNT),
    sandbox: new ParserSandbox(config.parserWorker, config.PARSER_TIMEOUT_MS),
    settings,
    audit: new AuditService(db),
    activity: new ActivityRegistry(),
    limiter: new RateLimiter(60_000),
    gate: new ConcurrencyGate(),
    metrics: new ToolMetrics(),
  };
  return { ctx, sqlite };
}

export function purgeExpired(ctx: AppContext): void {
  const now = new Date().toISOString();
  ctx.db.delete(sessions).where(lt(sessions.expiresAt, now)).run();
  ctx.db.delete(invitations).where(lt(invitations.expiresAt, now)).run();
  ctx.db.delete(passwordResets).where(lt(passwordResets.expiresAt, now)).run();
  ctx.audit.purge(ctx.settings.get().audit_retention_days);
  purgeOauth(ctx);
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export async function buildApp(options: AppOptions) {
  const { ctx, sqlite } = createContext(options);
  const { config } = ctx;
  const app: FastifyInstance = Fastify({
    loggerInstance: ctx.logger as FastifyBaseLogger,
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    trustProxy: config.TRUST_PROXY.length > 0 ? config.TRUST_PROXY : false,
    bodyLimit: 256 * 1024,
    requestTimeout: 90_000,
  });
  await app.register(fastifyCookie);

  const allowedMcpOrigins = new Set([config.baseUrl, ...config.MCP_ALLOWED_ORIGINS]);
  app.addHook('onRequest', async (request, reply) => {
    void reply.headers({
      'content-security-policy': CSP,
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      ...(config.secureCookies ? { 'strict-transport-security': 'max-age=31536000' } : {}),
    });
    const path = request.url.split('?')[0]!;
    if (path.startsWith('/health/')) return;
    // DNS rebinding: only the configured public host name is served.
    if ((request.headers.host ?? '').toLowerCase() !== config.baseHost) {
      throw new AppError('FORBIDDEN', 'Unexpected Host header');
    }
    const isApi = path.startsWith('/api/');
    const isMcp = path === '/mcp';
    if (isApi || isMcp) void reply.header('cache-control', 'no-store');
    const origin = request.headers.origin;
    if (isMcp && origin !== undefined && !allowedMcpOrigins.has(origin)) {
      throw new AppError('FORBIDDEN', 'Origin is not allowed');
    }
    if (isApi && !['GET', 'HEAD'].includes(request.method) && origin !== config.baseUrl) {
      throw new AppError('CSRF_FAILED', 'Cross-origin requests are not allowed');
    }
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    let appError: AppError;
    let status: number;
    if (error instanceof AppError) {
      appError = error;
      status = error.status;
    } else if (error.statusCode && error.statusCode < 500) {
      appError = new AppError('VALIDATION_ERROR', 'The request is invalid');
      status = error.statusCode;
    } else {
      request.log.error({ errorName: error.name }, 'unhandled error');
      appError = new AppError('INTERNAL_ERROR', 'Internal error');
      status = 500;
    }
    void reply.status(status).send({ error: { code: appError.code, message: appError.message, request_id: request.id } });
  });

  const auth = new AuthService(ctx);
  const users = new UsersService(ctx, auth);
  const accounts = new AccountsService(ctx);
  const keys = new KeysService(ctx);
  const tools = new ToolService(ctx, accounts);
  const guards = createGuards(ctx, auth);

  app.get('/health/live', async () => ({ status: 'ok' }));
  app.get('/health/ready', async (_request, reply) => {
    try {
      sqlite.prepare('select 1 from users limit 1').get();
      return { status: 'ready' };
    } catch {
      return reply.status(503).send({ status: 'unavailable' });
    }
  });

  registerAuthRoutes(app, ctx, auth, guards);
  registerAccountRoutes(app, ctx, accounts, guards);
  registerKeyRoutes(app, ctx, keys, guards);
  registerSystemRoutes(app, ctx, users, guards);
  const oauth = new OauthService(ctx, keys);
  await registerOauthRoutes(app, ctx, oauth, guards);
  const mcp = registerMcpRoute(app, ctx, keys, oauth, tools);

  const serveWeb = existsSync(config.webDir);
  if (serveWeb) await app.register(fastifyStatic, { root: config.webDir, wildcard: false, index: ['index.html'] });
  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split('?')[0]!;
    if (serveWeb && request.method === 'GET' && !/^\/(api|mcp|health|assets|\.well-known|oauth\/(token|register|revoke))(\/|$)/.test(path)) {
      return reply.sendFile('index.html');
    }
    return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Resource not found', request_id: request.id } });
  });

  purgeExpired(ctx);
  const maintenance = setInterval(() => purgeExpired(ctx), 3_600_000);
  maintenance.unref();
  const report = setInterval(() => {
    const figures = ctx.metrics.drain();
    if (!figures) return;
    ctx.logger.info(
      { ...figures, in_flight: ctx.gate.running('tools'), queued: ctx.pool.waitingRequests, imap_connections: ctx.pool.activeConnections },
      'tool metrics',
    );
  }, 300_000);
  report.unref();
  app.addHook('onClose', async () => {
    clearInterval(maintenance);
    clearInterval(report);
    await mcp.close();
    ctx.pool.closeAll();
    sqlite.close();
  });

  return { app, ctx, services: { auth, users, accounts, keys, tools } };
}
