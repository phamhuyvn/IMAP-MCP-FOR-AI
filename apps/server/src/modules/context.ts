import type { Logger } from 'pino';
import type { Keyring, TokenSealer } from '../infrastructure/crypto/keys';
import type { Db } from '../infrastructure/db';
import type { EgressPolicy } from '../infrastructure/egress/policy';
import type { Config } from '../shared/config';
import type { ActivityRegistry, ConcurrencyGate, RateLimiter, ToolMetrics } from '../shared/limits';
import type { ParserSandbox } from './attachments/sandbox';
import type { AuditService } from './audit/service';
import type { ImapPool } from './imap/pool';
import type { SettingsService } from './settings/service';

/** Infrastructure shared by the feature modules; composed once in app.ts. */
export interface AppContext {
  config: Config;
  db: Db;
  logger: Logger;
  keyring: Keyring;
  sealer: TokenSealer;
  egress: EgressPolicy;
  pool: ImapPool;
  sandbox: ParserSandbox;
  settings: SettingsService;
  audit: AuditService;
  activity: ActivityRegistry;
  limiter: RateLimiter;
  gate: ConcurrencyGate;
  metrics: ToolMetrics;
}

export const nowIso = () => new Date().toISOString();
export const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();
