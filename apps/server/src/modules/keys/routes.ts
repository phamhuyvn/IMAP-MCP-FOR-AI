import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createKeySchema, rotateKeySchema, uuidSchema } from '@mailgateway/contracts';
import type { AppContext } from '../context';
import { parse, type Guards } from '../http';
import type { KeysService } from './service';
import { configSnippets } from './snippets';

const params = z.object({ id: uuidSchema });

export function registerKeyRoutes(app: FastifyInstance, ctx: AppContext, keys: KeysService, guards: Guards) {
  const audit = (request: FastifyRequest, event: string, userId: string, keyId: string) =>
    ctx.audit.record({ event, status: 'ok', actorUserId: userId, keyId, requestId: request.id });

  app.get('/api/v1/keys', async (request) => {
    const { user } = guards.user(request);
    return { items: keys.list(user.id) };
  });

  app.post('/api/v1/keys', async (request, reply) => {
    const { user } = guards.user(request);
    const created = keys.create(user.id, parse(createKeySchema, request.body));
    audit(request, 'key.create', user.id, created.id);
    void reply.status(201);
    return created;
  });

  app.post('/api/v1/keys/:id/revoke', async (request, reply) => {
    const { user } = guards.user(request);
    const { id } = parse(params, request.params);
    keys.revoke(user.id, id);
    audit(request, 'key.revoke', user.id, id);
    return reply.status(204).send();
  });

  app.post('/api/v1/keys/:id/rotate', async (request) => {
    const { user } = guards.user(request);
    const { id } = parse(params, request.params);
    const body = parse(rotateKeySchema, request.body ?? {});
    const created = keys.rotate(user.id, id, body.expires_in_days);
    audit(request, 'key.rotate', user.id, created.id);
    return created;
  });

  app.get('/api/v1/connect/config', async (request) => {
    guards.user(request);
    parse(z.object({ client: z.literal('codex').default('codex') }), request.query);
    return configSnippets(ctx.config.baseUrl);
  });
}
