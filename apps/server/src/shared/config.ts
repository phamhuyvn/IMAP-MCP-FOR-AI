import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const bounded = (fallback: number, max: number, min = 1) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const csv = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
  HOST: z.string().default('127.0.0.1'),
  PORT: bounded(3000, 65535, 0),
  PUBLIC_BASE_URL: z.url(),
  DB_PATH: z.string().default('./data/mailgateway.sqlite'),
  MASTER_KEY_FILE: z.string().min(1),
  MASTER_KEY_VERSION: bounded(1, 1000),
  MASTER_KEY_OLD_FILES: csv,
  CURSOR_KEY_FILE: z.string().min(1),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'silent']).default('info'),
  TRUST_PROXY: csv,
  MCP_ALLOWED_ORIGINS: csv,
  // Hosts an OAuth client may redirect to; loopback is always allowed.
  OAUTH_REDIRECT_HOSTS: z
    .string()
    .default('claude.ai,claude.com')
    .transform((value) => value.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)),
  ALLOWED_IMAP_HOSTS: csv,
  SESSION_IDLE_HOURS: bounded(12, 168),
  SESSION_ABSOLUTE_DAYS: bounded(7, 30),
  IMAP_CONNECTIONS_PER_ACCOUNT: bounded(2, 5),
  TOOLS_PER_USER: bounded(4, 16),
  TOOLS_GLOBAL: bounded(16, 64),
  CONNECT_TIMEOUT_MS: bounded(10_000, 30_000, 500),
  SOCKET_TIMEOUT_MS: bounded(30_000, 120_000, 1000),
  TOOL_DEADLINE_MS: bounded(45_000, 55_000, 1000),
  PARSER_TIMEOUT_MS: bounded(15_000, 30_000, 500),
  TESTS_PER_MINUTE: bounded(10, 60),
  // 0 disables the built-in database backup.
  BACKUP_EVERY_HOURS: bounded(0, 168, 0),
  BACKUP_KEEP: bounded(14, 365),
});

/** Finds a file shipped next to the bundle (production) or in the repository (development, tests). */
function locate(...candidates: string[]): string {
  const resolved = candidates.map((candidate) => fileURLToPath(new URL(candidate, import.meta.url)));
  return resolved.find((path) => existsSync(path)) ?? resolved[0]!;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid configuration - ${fields.join('; ')}`);
  }
  const value = parsed.data;
  const base = new URL(value.PUBLIC_BASE_URL);
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.protocol !== 'https:' && !isLoopback && value.NODE_ENV === 'production') {
    throw new Error('PUBLIC_BASE_URL must use https in production');
  }
  return {
    ...value,
    baseUrl: base.origin,
    baseHost: base.host,
    secureCookies: base.protocol === 'https:',
    webDir: locate('../public', '../../../web/dist', '../../web/dist'),
    migrationsDir: locate('../migrations', '../../../../migrations', '../../../migrations'),
    parserWorker: locate('./parser-worker.mjs', '../../dist/parser-worker.mjs', '../dist/parser-worker.mjs'),
  };
}
export type Config = ReturnType<typeof loadConfig>;
