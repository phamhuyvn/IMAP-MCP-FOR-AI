import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createAccountSchema, testAccountSchema, updateAccountSchema, uuidSchema } from '@mailgateway/contracts';
import type { AppContext } from '../context';
import { parse, type Guards } from '../http';
import { toAccountDto, type AccountsService } from './service';

const params = z.object({ id: uuidSchema });

export function registerAccountRoutes(app: FastifyInstance, ctx: AppContext, accounts: AccountsService, guards: Guards) {
  const audit = (request: FastifyRequest, event: string, userId: string, accountId?: string, errorCode?: string | null) =>
    ctx.audit.record({
      event,
      status: errorCode ? 'error' : 'ok',
      errorCode: errorCode ?? null,
      actorUserId: userId,
      accountId: accountId ?? null,
      requestId: request.id,
    });

  // Every signed-in user needs to know which servers they may enter.
  app.get('/api/v1/imap-policy', async (request) => {
    guards.user(request);
    const { allowed_imap_hosts: hosts, allowed_imap_ports: ports } = ctx.settings.get();
    return { hosts, ports };
  });

  app.get('/api/v1/accounts', async (request) => {
    const { user } = guards.user(request);
    return { items: accounts.listRows(user.id).map(toAccountDto) };
  });

  app.post('/api/v1/accounts', async (request, reply) => {
    const { user } = guards.user(request);
    const account = await accounts.create(user.id, parse(createAccountSchema, request.body));
    audit(request, 'account.create', user.id, account.id);
    void reply.status(201);
    return account;
  });

  app.post('/api/v1/accounts/test', async (request) => {
    const { user } = guards.user(request);
    const result = await accounts.test(user.id, parse(testAccountSchema, request.body));
    audit(request, 'account.test', user.id, undefined, result.code);
    return result;
  });

  app.get('/api/v1/accounts/:id', async (request) => {
    const { user } = guards.user(request);
    return toAccountDto(accounts.getRow(user.id, parse(params, request.params).id));
  });

  app.patch('/api/v1/accounts/:id', async (request) => {
    const { user } = guards.user(request);
    const { id } = parse(params, request.params);
    const account = await accounts.update(user.id, id, parse(updateAccountSchema, request.body));
    audit(request, 'account.update', user.id, id);
    return account;
  });

  app.delete('/api/v1/accounts/:id', async (request, reply) => {
    const { user } = guards.user(request);
    const { id } = parse(params, request.params);
    accounts.delete(user.id, id);
    audit(request, 'account.delete', user.id, id);
    return reply.status(204).send();
  });

  app.post('/api/v1/accounts/:id/test', async (request) => {
    const { user } = guards.user(request);
    const { id } = parse(params, request.params);
    const result = await accounts.testSaved(user.id, id);
    audit(request, 'account.test', user.id, id, result.code);
    return result;
  });

  app.get('/api/v1/accounts/:id/folders', async (request) => {
    const { user } = guards.user(request);
    return { items: await accounts.folders(user.id, parse(params, request.params).id) };
  });
}
