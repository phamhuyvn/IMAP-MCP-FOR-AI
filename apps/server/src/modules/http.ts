import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { safeEqual } from '../infrastructure/crypto/keys';
import { AppError } from '../shared/errors';
import type { AuthService, WebSession } from './auth/service';
import type { AppContext } from './context';

export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    // Field paths and rules only; submitted values are never echoed.
    const detail = result.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || 'body'}: ${i.message}`);
    throw new AppError('VALIDATION_ERROR', detail.join('; '));
  }
  return result.data;
}

export const sessionCookieName = (ctx: AppContext) => (ctx.config.secureCookies ? '__Host-mgw_session' : 'mgw_session');

export const cookieOptions = (ctx: AppContext) => ({
  httpOnly: true,
  secure: ctx.config.secureCookies,
  sameSite: 'lax' as const,
  path: '/',
});

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface Guards {
  user(request: FastifyRequest): WebSession;
  admin(request: FastifyRequest): WebSession;
}

/** Session authentication plus CSRF verification for every state-changing request. */
export function createGuards(ctx: AppContext, auth: AuthService): Guards {
  const user = (request: FastifyRequest): WebSession => {
    const token = request.cookies[sessionCookieName(ctx)];
    const session = token ? auth.authenticate(token) : null;
    if (!session) throw new AppError('UNAUTHORIZED', 'Sign in required');
    if (!SAFE_METHODS.has(request.method)) {
      const provided = request.headers['x-csrf-token'];
      if (typeof provided !== 'string' || !safeEqual(provided, ctx.sealer.csrfToken(session.idHash))) {
        throw new AppError('CSRF_FAILED', 'Missing or invalid CSRF token');
      }
    }
    return session;
  };
  return {
    user,
    admin: (request) => {
      const session = user(request);
      if (session.user.role !== 'ADMIN') throw new AppError('FORBIDDEN', 'Administrator role required');
      return session;
    },
  };
}
