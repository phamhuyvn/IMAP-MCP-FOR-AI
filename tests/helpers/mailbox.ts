// Writes to the fixture server. Production code has no such capability; this is test setup only.
import { ImapFlow } from 'imapflow';
import { mime, type TestMail } from './documents';

export const IMAP = { host: 'imap.test.local', tlsPort: 31993, starttlsPort: 31143 };
export const FIXTURE = {
  alice: { username: 'alice@test.local', password: 'fixture-alice-pass' },
  work: { username: 'alice.work@test.local', password: 'fixture-work-pass' },
  bob: { username: 'bob@test.local', password: 'fixture-bob-pass' },
};
export type FixtureUser = keyof typeof FIXTURE;

export async function withImap<T>(user: FixtureUser, work: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = new ImapFlow({
    host: '127.0.0.1',
    port: IMAP.tlsPort,
    servername: IMAP.host,
    secure: true,
    auth: { user: FIXTURE[user].username, pass: FIXTURE[user].password },
    logger: false,
  });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.logout();
  }
}

/** Empties every folder and drops the custom ones. */
export async function resetMailbox(user: FixtureUser): Promise<void> {
  await withImap(user, async (client) => {
    for (const folder of await client.list()) {
      if (['INBOX', 'Sent', 'Archive', 'Junk'].includes(folder.path)) {
        const lock = await client.getMailboxLock(folder.path);
        try {
          if (client.mailbox && client.mailbox.exists > 0) await client.messageDelete('1:*');
        } finally {
          lock.release();
        }
      } else {
        await client.mailboxDelete(folder.path);
      }
    }
  });
}

export async function seed(
  user: FixtureUser,
  folder: string,
  mails: (TestMail & { seen?: boolean })[],
): Promise<void> {
  await withImap(user, async (client) => {
    if (!(await client.list()).some((f) => f.path === folder)) await client.mailboxCreate(folder);
    for (const mail of mails) {
      await client.append(folder, mime(mail), mail.seen ? ['\\Seen'] : [], mail.date ?? new Date());
    }
  });
}

/** Flags, UIDs and UIDVALIDITY of every folder, taken without altering anything. */
export async function snapshot(user: FixtureUser) {
  return withImap(user, async (client) => {
    const result: Record<string, { uidValidity: string; messages: [number, string][] }> = {};
    for (const folder of await client.list()) {
      const lock = await client.getMailboxLock(folder.path, { readOnly: true });
      try {
        const mailbox = client.mailbox;
        if (!mailbox) continue;
        const messages = mailbox.exists ? await client.fetchAll('1:*', { uid: true, flags: true }) : [];
        result[folder.path] = {
          uidValidity: mailbox.uidValidity.toString(),
          messages: messages.map((m) => [m.uid, [...(m.flags ?? [])].filter((f) => f !== '\\Recent').sort().join(' ')]),
        };
      } finally {
        lock.release();
      }
    }
    return result;
  });
}
