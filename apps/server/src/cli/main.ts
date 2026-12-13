import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { passwordSchema, usernameSchema } from '@mailgateway/contracts';
import { createContext } from '../app';
import { imapAccounts, users } from '../infrastructure/db/schema';
import { AuthService, normalizeUsername } from '../modules/auth/service';
import { UsersService } from '../modules/users/service';
import { loadConfig } from '../shared/config';
import { backupDatabase, backupSecrets, restoreDatabase, restoreSecrets, verifyBackup } from './backup';

const USAGE = `Usage: cli <command>
  generate-secrets <dir>                       create master_key and cursor_key (never overwrites)
  bootstrap-admin --username U [--display-name N] [--password-file F]
  allow-host <hostname> [...]                  add IMAP hosts to the allow list
  backup <dir> [--keep N]                      consistent database backup with checksum
  verify-backup <file>
  restore <file>                               replace the database (stop the server first)
  backup-secrets <out> --passphrase-file F     encrypted copy of the secret files
  restore-secrets <file> <dir> --passphrase-file F
  reset-link --username U                      one-time password reset link (revokes that user's keys)
  reencrypt                                    re-encrypt IMAP passwords with the current master key`;

process.umask(0o077);

function promptHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('No terminal: use --password-file');
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!muted) process.stdout.write(chunk as Buffer);
      done();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      username: { type: 'string' },
      'display-name': { type: 'string' },
      'password-file': { type: 'string' },
      'passphrase-file': { type: 'string' },
      keep: { type: 'string', default: '14' },
    },
  });
  const [command, ...args] = positionals;
  const required = (value: string | undefined, what: string) => {
    if (!value) throw new Error(`Missing ${what}\n${USAGE}`);
    return value;
  };
  const passphrase = () => {
    const value = readFileSync(required(values['passphrase-file'], '--passphrase-file'), 'utf8').trim();
    if (value.length < 16) throw new Error('The passphrase must have at least 16 characters');
    return value;
  };

  switch (command) {
    case 'generate-secrets': {
      const dir = required(args[0], 'directory');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      for (const name of ['master_key', 'cursor_key']) {
        const path = join(dir, name);
        if (existsSync(path)) console.log(`${path} already exists, left unchanged`);
        else {
          writeFileSync(path, randomBytes(32), { mode: 0o400, flag: 'wx' });
          console.log(`created ${path}`);
        }
      }
      return;
    }
    case 'backup': {
      const target = await backupDatabase(process.env['DB_PATH'] ?? './data/mailgateway.sqlite', required(args[0], 'directory'), Number(values.keep));
      verifyBackup(target);
      console.log(`backup written: ${target}`);
      return;
    }
    case 'verify-backup':
      verifyBackup(required(args[0], 'file'));
      console.log('backup is valid');
      return;
    case 'restore':
      restoreDatabase(required(args[0], 'file'), process.env['DB_PATH'] ?? './data/mailgateway.sqlite');
      console.log('database restored; the previous one is kept with the .pre-restore suffix');
      return;
    case 'backup-secrets': {
      const config = loadConfig();
      backupSecrets([config.MASTER_KEY_FILE, config.CURSOR_KEY_FILE], passphrase(), required(args[0], 'output file'));
      console.log('encrypted secrets backup written');
      return;
    }
    case 'restore-secrets':
      restoreSecrets(required(args[0], 'file'), passphrase(), required(args[1], 'directory')).forEach((path) =>
        console.log(`restored ${path}`),
      );
      return;
    case 'bootstrap-admin':
    case 'reset-link':
    case 'allow-host':
    case 'reencrypt': {
      const { ctx, sqlite } = createContext({ config: loadConfig() });
      try {
        if (command === 'bootstrap-admin') {
          const username = usernameSchema.parse(required(values.username, '--username'));
          const file = values['password-file'];
          let password = file ? readFileSync(file, 'utf8').replace(/\r?\n$/, '') : await promptHidden('New admin password: ');
          if (!file && password !== (await promptHidden('Repeat password: '))) throw new Error('Passwords do not match');
          password = passwordSchema.parse(password);
          await new UsersService(ctx, new AuthService(ctx)).bootstrapAdmin(username, values['display-name'] ?? username, password);
          console.log('administrator created');
        } else if (command === 'reset-link') {
          const username = normalizeUsername(required(values.username, '--username'));
          const user = ctx.db.select().from(users).where(eq(users.usernameNormalized, username)).get();
          if (!user) throw new Error('No such user');
          const link = new UsersService(ctx, new AuthService(ctx)).createReset(user.id, true);
          ctx.audit.record({ event: 'cli.reset_link', status: 'ok', actorUserId: user.id, requestId: 'cli' });
          console.log(`${link.url}\nexpires ${link.expires_at}; use it once and do not share it`);
        } else if (command === 'allow-host') {
          required(args[0], 'hostname');
          const hosts = ctx.settings.get().allowed_imap_hosts;
          const next = ctx.settings.update({ allowed_imap_hosts: [...hosts, ...args] }, null);
          console.log(`allowed hosts: ${next.allowed_imap_hosts.join(', ')}`);
        } else {
          let changed = 0;
          ctx.db.transaction((tx) => {
            for (const row of tx.select().from(imapAccounts).all()) {
              if (row.keyVersion === ctx.keyring.currentVersion) continue;
              const password = ctx.keyring.decrypt(row, row.ownerUserId, row.id);
              tx.update(imapAccounts).set(ctx.keyring.encrypt(password, row.ownerUserId, row.id)).where(eq(imapAccounts.id, row.id)).run();
              changed += 1;
            }
          });
          console.log(`re-encrypted ${changed} account password(s) with key version ${ctx.keyring.currentVersion}`);
        }
      } finally {
        sqlite.close();
      }
      return;
    }
    default:
      console.log(USAGE);
      process.exitCode = command ? 1 : 0;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'command failed');
  process.exit(1);
});
