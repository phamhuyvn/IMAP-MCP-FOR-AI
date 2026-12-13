import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  adminResetSchema,
  auditQuerySchema,
  createInvitationSchema,
  settingsSchema,
  updateUserSchema,
  uuidSchema,
  type SettingsDto,
} from '@mailgateway/contracts';
import type { AppContext } from '../context';
import { parse, type Guards } from '../http';
import type { UsersService } from '../users/service';

const params = z.object({ id: uuidSchema });

/** Audit for every user plus the administration API. None of it can reach mail or credentials. */
export function registerSystemRoutes(app: FastifyInstance, ctx: AppContext, users: UsersService, guards: Guards) {
  const audit = (request: FastifyRequest, event: string, userId: string) =>
    ctx.audit.record({ event, status: 'ok', actorUserId: userId, requestId: request.id });
  const settings = (): SettingsDto => ({ ...ctx.settings.get(), public_base_url: ctx.config.baseUrl });

  app.get('/api/v1/audit', async (request) => {
    const { user } = guards.user(request);
    return ctx.audit.list(user.id, parse(auditQuerySchema, request.query));
  });

  app.get('/api/v1/admin/users', async (request) => {
    guards.admin(request);
    return { items: users.list() };
  });

  app.patch('/api/v1/admin/users/:id', async (request, reply) => {
    const { user } = guards.admin(request);
    users.update(user.id, parse(params, request.params).id, parse(updateUserSchema, request.body));
    audit(request, 'admin.user_update', user.id);
    return reply.status(204).send();
  });

  app.post('/api/v1/admin/invitations', async (request) => {
    const { user } = guards.admin(request);
    const body = parse(createInvitationSchema, request.body);
    const link = users.invite(user.id, body.username, body.role, body.expires_in_hours);
    audit(request, 'admin.invite', user.id);
    return link;
  });

  app.post('/api/v1/admin/users/:id/reset', async (request) => {
    const { user } = guards.admin(request);
    const { id } = parse(params, request.params);
    const link = users.createReset(id, parse(adminResetSchema, request.body ?? {}).revoke_keys);
    audit(request, 'admin.reset_link', user.id);
    return link;
  });

  app.get('/api/v1/admin/settings', async (request) => {
    guards.admin(request);
    return settings();
  });

  app.patch('/api/v1/admin/settings', async (request) => {
    const { user } = guards.admin(request);
    ctx.settings.update(parse(settingsSchema, request.body), user.id);
    // Connections opened under the previous policy must not outlive it.
    ctx.pool.closeAll();
    audit(request, 'admin.settings_update', user.id);
    return settings();
  });

  app.get('/api/v1/admin/audit', async (request) => {
    guards.admin(request);
    return ctx.audit.list(null, parse(auditQuerySchema, request.query));
  });
}
