import type { IncomingMessage } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler, type AuthInfo } from '@modelcontextprotocol/server';
import { AppError } from '../../shared/errors';
import type { AppContext } from '../context';
import type { KeyPrincipal, KeysService } from '../keys/service';
import type { OauthService } from '../oauth/service';
import type { ToolService } from './tools';

const MAX_BODY = 256 * 1024;

export function registerMcpRoute(
  app: FastifyInstance,
  ctx: AppContext,
  keys: KeysService,
  oauth: OauthService,
  tools: ToolService,
) {
  const handler = createMcpHandler(
    (context) => {
      const extra = context.authInfo!.extra as { principal: KeyPrincipal; requestId: string };
      return tools.createServer(extra.principal, extra.requestId);
    },
    {
      legacy: 'stateless',
      maxRequestBodySize: MAX_BODY,
      onerror: (error) => ctx.logger.warn({ errorName: error.name }, 'mcp protocol error'),
    },
  );
  const node = toNodeHandler(handler, { maxRequestBodySize: MAX_BODY });

  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    bodyLimit: MAX_BODY,
    handler: async (request, reply) => {
      // Bearer header only: query tokens and cookies are never consulted.
      const token = /^Bearer ([^\s]+)$/.exec(request.headers.authorization ?? '')?.[1];
      const principal = token ? (keys.authenticate(token) ?? oauth.authenticate(token)) : null;
      if (!principal) {
        ctx.limiter.consume(`mcp-fail:${request.ip}`, 30);
        // Tells OAuth clients where to start (RFC 9728).
        const metadata = `${ctx.config.baseUrl}/.well-known/oauth-protected-resource/mcp`;
        void reply.header('www-authenticate', `Bearer realm="mailgateway", resource_metadata="${metadata}"`);
        throw new AppError('UNAUTHORIZED', 'A valid MCP API key or OAuth access token is required');
      }
      ctx.limiter.consume(`mcp:${principal.keyId}`, ctx.settings.get().key_requests_per_minute);

      const authInfo: AuthInfo = {
        token: '',
        clientId: principal.keyId,
        scopes: principal.scopes,
        extra: { principal, requestId: request.id },
      };
      const raw = request.raw as IncomingMessage & { auth?: AuthInfo };
      raw.auth = authInfo;
      // Headers set by earlier hooks must be copied, hijacking bypasses Fastify's serializer.
      for (const [name, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) reply.raw.setHeader(name, value);
      }
      reply.hijack();
      await node(raw, reply.raw, request.body);
    },
  });
  return handler;
}
