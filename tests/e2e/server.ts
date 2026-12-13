// E2E composition root: the real application plus the local IMAP fixture. Not part of the image.
import { PASSWORD, startApp } from '../helpers/app';
import { resetMailbox, seed } from '../helpers/mailbox';

async function main() {
  await resetMailbox('alice');
  await seed('alice', 'INBOX', [{ subject: 'E2E warranty 14L4a', text: 'End to end body' }]);
  const app = await startApp({ PORT: process.env['E2E_PORT'] ?? '39200' });
  await app.services.users.bootstrapAdmin('admin', 'Administrator', PASSWORD);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void app.close().then(() => process.exit(0)));
  }
  console.log(`E2E server on ${app.baseUrl}`);
}

void main();
