import { readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Logger } from 'pino';
import { backupDatabase, verifyBackup } from '../cli/backup';
import type { Config } from './config';

const HOUR = 3_600_000;

/** Backs the database up next to it when the newest copy is older than the interval. */
export async function backupIfDue(config: Config, logger: Logger): Promise<string | null> {
  const directory = join(dirname(config.DB_PATH), 'backups');
  let newest = 0;
  try {
    for (const name of readdirSync(directory)) {
      if (name.endsWith('.sqlite')) newest = Math.max(newest, statSync(join(directory, name)).mtimeMs);
    }
  } catch {
    // No backup directory yet.
  }
  if (Date.now() - newest < config.BACKUP_EVERY_HOURS * HOUR) return null;
  try {
    const file = await backupDatabase(config.DB_PATH, directory, config.BACKUP_KEEP);
    verifyBackup(file);
    logger.info('scheduled backup written');
    return file;
  } catch (error) {
    logger.error({ errorName: (error as Error).name }, 'scheduled backup failed');
    return null;
  }
}

/** Checked hourly, so restarts neither skip nor multiply backups. Returns the stop function. */
export function scheduleBackups(config: Config, logger: Logger): () => void {
  if (config.BACKUP_EVERY_HOURS === 0) return () => undefined;
  const run = () => void backupIfDue(config, logger);
  run();
  const timer = setInterval(run, HOUR);
  timer.unref();
  return () => clearInterval(timer);
}
