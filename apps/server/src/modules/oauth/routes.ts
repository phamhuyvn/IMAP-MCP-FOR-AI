import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { oauthConsentSchema, oauthRequestSchema, SCOPES } from '@mailgateway/contracts';
import { AppError } from '../../shared/errors';
import type { AppContext } from '../context';
import { parse, type Guards } from '../http';
import { OauthError, type OauthService } from './service';

// Unknown registration fields are ignored, as RFC 7591 asks.
const registrationSchema = z.object({
  redirect_uris: z.array(z.string().min(1).max(500)).min(1).max(5),
  client_name: z.string().max(200).optional(),
});

const field = z.string().min(1).max(600);
const tokenRequestSchema = z.discriminatedUnion('grant_type', [
  z.object({
    grant_type: z.literal('authorization_code'),
    code: field,
    client_id: field,
    redirect_uri: field,
    code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
    resource: field.optional(),
  }),
  z.object({ grant_type: z.literal('refresh_token'), refresh_token: field, client_id: field, resource: field.optional() }),
]);

export async function registerOauthRoutes(app: FastifyInstance, ctx: AppContext, oauth: OauthService, guards: Guards) {
  const base = ctx.config.baseUrl;

  const protectedResource = async () => ({
    resource: oauth.resource,
    authorization_servers: [base],
    scopes_supported: SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'MailGateway',
  });
  app.get('/.well-known/oauth-protected-resource', protectedResource);
  app.get('/.well-known/oauth-protected-resource/mcp', protectedResource);
  app.get('/.well-known/oauth-authorization-server', async () => ({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: SCOPES,
    authorization_response_iss_parameter_supported: true,
  }));

  // Machine endpoints: no cookie, no CSRF; errors follow the OAuth format.
  await app.register(async (scope) => {
    scope.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string', bodyLimit: 8 * 1024 },
      (_request, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))),
    );
    scope.setErrorHandler((error: Error & { statusCode?: number }, request: FastifyRequest, reply: FastifyReply) => {
      void reply.header('cache-control', 'no-store');
      if (error instanceof OauthError) {
        return reply.status(error.status).send({ error: error.error, error_description: error.message });
      }
      if (error instanceof AppError) {
        const code = error.code === 'RATE_LIMITED' ? 'temporarily_unavailable' : 'invalid_request';
        return reply.status(error.status).send({ error: code, error_description: error.message });
      }
      if (error.statusCode && error.statusCode < 500) return reply.status(error.statusCode).send({ error: 'invalid_request' });
      request.log.error({ errorName: error.name }, 'oauth error');
      return reply.status(500).send({ error: 'server_error' });
    });

    scope.post('/oauth/register', async (request, reply) => {
      ctx.limiter.consume(`oauth-register:${request.ip}`, 10);
      const body = parse(registrationSchema, request.body);
      // The name is chosen by the client: keep it short and free of control or direction characters.
      const name = (body.client_name ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 80) || 'OAuth client';
      const client = oauth.register(name, body.redirect_uris);
      return reply
        .status(201)
        .header('cache-control', 'no-store')
        .send({
          client_id: client.id,
          client_id_issued_at: Math.floor(Date.parse(client.createdAt) / 1000),
          client_name: client.name,
          redirect_uris: body.redirect_uris,
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
        });
    });

    scope.post('/oauth/token', async (request, reply) => {
      ctx.limiter.consume(`oauth-token:${request.ip}`, 60);
      const parsed = tokenRequestSchema.safeParse(request.body);
      if (!parsed.success) throw new OauthError('invalid_request', 'Missing or malformed parameter');
      const body = parsed.data;
      if (body.resource !== undefined && body.resource !== oauth.resource) {
        throw new OauthError('invalid_target', 'Unknown resource');
      }
      const tokens =
        body.grant_type === 'authorization_code'
          ? oauth.exchangeCode({
              code: body.code,
              clientId: body.client_id,
              redirectUri: body.redirect_uri,
              verifier: body.code_verifier,
            })
          : oauth.refresh(body.refresh_token, body.client_id);
      return reply.header('cache-control', 'no-store').send(tokens);
    });

    scope.post('/oauth/revoke', async (request, reply) => {
      ctx.limiter.consume(`oauth-revoke:${request.ip}`, 30);
      const body = z.object({ token: field, client_id: field }).safeParse(request.body);
      if (!body.success) throw new OauthError('invalid_request', 'token and client_id are required');
      oauth.revoke(body.data.token, body.data.client_id);
      return reply.status(200).header('cache-control', 'no-store').send();
    });
  });

  // Consent screen: the signed-in user, with CSRF protection like every other mutation.
  app.get('/api/v1/oauth/request', async (request) => {
    guards.user(request);
    return oauth.describe(parse(oauthRequestSchema, request.query));
  });

  app.post('/api/v1/oauth/consent', async (request) => {
    const { user } = guards.user(request);
    const body = parse(oauthConsentSchema, request.body);
    if (!body.approve) return { redirect_url: oauth.deny(body.request) };
    const { redirectUrl, grantId } = oauth.approve(user.id, body.request, body);
    ctx.audit.record({ event: 'oauth.consent', status: 'ok', actorUserId: user.id, keyId: grantId, requestId: request.id });
    return { redirect_url: redirectUrl };
  });
}
