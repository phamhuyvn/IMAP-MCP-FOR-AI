import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  changePasswordSchema,
  loginSchema,
  logoutSchema,
  registerSchema,
  resetSchema,
  uuidSchema,
  type AuthResponse,
} from '@mailgateway/contracts';
import { sha256 } from '../../infrastructure/crypto/keys';
import { AppError } from '../../shared/errors';
import type { AppContext } from '../context';
import { cookieOptions, parse, sessionCookieName, type Guards } from '../http';
import { toPrincipal, type AuthService, type UserRow } from './service';

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext, auth: AuthService, guards: Guards) {
  const signIn = (request: FastifyRequest, reply: FastifyReply, user: UserRow, token: string): AuthResponse => {
    // Session rotation: whatever cookie the browser held before stops working.
    const previous = request.cookies[sessionCookieName(ctx)];
    if (previous) auth.revokeSession(sha256(previous));
    void reply.setCookie(sessionCookieName(ctx), token, {
      ...cookieOptions(ctx),
      maxAge: ctx.config.SESSION_ABSOLUTE_DAYS * 86_400,
    });
    return { user: toPrincipal(user), csrf_token: ctx.sealer.csrfToken(sha256(token)) };
  };
  const audit = (request: FastifyRequest, event: string, userId: string | null, ok = true) =>
    ctx.audit.record({ event, status: ok ? 'ok' : 'denied', actorUserId: userId, requestId: request.id });

  app.post('/api/v1/auth/login', async (request, reply) => {
    const body = parse(loginSchema, request.body);
    try {
      const { user, token } = await auth.login(body.username, body.password, request.ip);
      audit(request, 'auth.login', user.id);
      return signIn(request, reply, user, token);
    } catch (error) {
      if (error instanceof AppError && error.code === 'UNAUTHORIZED') audit(request, 'auth.login_failed', null, false);
      throw error;
    }
  });

  app.post('/api/v1/auth/register', async (request, reply) => {
    ctx.limiter.consume(`register:${request.ip}`, 10);
    const { user, token } = await auth.register(parse(registerSchema, request.body));
    audit(request, 'auth.register', user.id);
    return signIn(request, reply, user, token);
  });

  app.post('/api/v1/auth/reset', async (request, reply) => {
    ctx.limiter.consume(`reset:${request.ip}`, 10);
    const body = parse(resetSchema, request.body);
    audit(request, 'auth.reset', await auth.reset(body.token, body.password));
    return reply.status(204).send();
  });

  app.get('/api/v1/auth/me', async (request): Promise<AuthResponse> => {
    const session = guards.user(request);
    return { user: session.user, csrf_token: ctx.sealer.csrfToken(session.idHash) };
  });

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const session = guards.user(request);
    const body = parse(logoutSchema, request.body ?? {});
    if (body.all) auth.revokeAllSessions(session.user.id);
    else auth.revokeSession(session.idHash);
    if (body.revoke_keys) auth.revokeAllKeys(session.user.id);
    audit(request, 'auth.logout', session.user.id);
    void reply.clearCookie(sessionCookieName(ctx), cookieOptions(ctx));
    return reply.status(204).send();
  });

  app.post('/api/v1/auth/change-password', async (request, reply) => {
    const session = guards.user(request);
    const body = parse(changePasswordSchema, request.body);
    await auth.changePassword(session.user.id, session.idHash, body.current_password, body.new_password, body.revoke_keys);
    audit(request, 'auth.password_change', session.user.id);
    return reply.status(204).send();
  });

  app.get('/api/v1/auth/sessions', async (request) => {
    const session = guards.user(request);
    return { items: auth.listSessions(session.user.id, session.idHash) };
  });

  app.delete('/api/v1/auth/sessions/:id', async (request, reply) => {
    const session = guards.user(request);
    const { id } = parse(z.object({ id: uuidSchema }), request.params);
    auth.revokeOwnSession(session.user.id, id);
    audit(request, 'auth.session_revoke', session.user.id);
    return reply.status(204).send();
  });
}
