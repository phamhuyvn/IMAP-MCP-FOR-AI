import type { SettingsDto } from '@mailgateway/contracts';
import type { Db } from '../../infrastructure/db';
import { systemSettings } from '../../infrastructure/db/schema';
import { normalizeHost } from '../../infrastructure/egress/address';

export type Settings = Omit<SettingsDto, 'public_base_url'>;

export class SettingsService {
  constructor(
    private readonly db: Db,
    private readonly seedHosts: string[],
  ) {}

  get(): Settings {
    const stored = Object.fromEntries(
      this.db.select().from(systemSettings).all().map((row) => [row.key, JSON.parse(row.value) as unknown]),
    );
    return {
      allowed_imap_hosts: this.seedHosts.map(normalizeHost),
      allowed_imap_ports: [993, 143],
      default_quota_accounts: 5,
      default_quota_keys: 10,
      key_requests_per_minute: 60,
      audit_retention_days: 30,
      ...(stored as Partial<Settings>),
    };
  }

  update(patch: Partial<Settings>, userId: string | null): Settings {
    const values = { ...patch };
    if (values.allowed_imap_hosts) values.allowed_imap_hosts = [...new Set(values.allowed_imap_hosts.map(normalizeHost))];
    const updatedAt = new Date().toISOString();
    this.db.transaction((tx) => {
      for (const [key, value] of Object.entries(values)) {
        if (value === undefined) continue;
        const row = { value: JSON.stringify(value), updatedBy: userId, updatedAt };
        tx.insert(systemSettings).values({ key, ...row }).onConflictDoUpdate({ target: systemSettings.key, set: row }).run();
      }
    });
    return this.get();
  }
}
