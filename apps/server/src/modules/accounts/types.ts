import type { imapAccounts } from '../../infrastructure/db/schema';

export type AccountRow = typeof imapAccounts.$inferSelect & { allowedFolders: string[] };

const canonical = (path: string) => (path.toUpperCase() === 'INBOX' ? 'INBOX' : path);

export function isFolderAllowed(account: AccountRow, folder: string): boolean {
  return account.allowAllFolders || account.allowedFolders.some((path) => canonical(path) === canonical(folder));
}
