// Black-box checks of the built image through the reverse proxy. Driven by run.sh.
import { MCP_TOOL_NAMES } from '@mailgateway/contracts';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { ALL_SCOPES, mcpClient, tool, Web } from '../helpers/app';
import { pdf } from '../helpers/documents';
import { FIXTURE, resetMailbox, seed, snapshot } from '../helpers/mailbox';

const phase = process.argv[2];
const stateFile = process.env['MGW_STATE']!;
const baseUrl = process.env['MGW_URL']!;
const adminPassword = () => readFileSync(process.env['MGW_ADMIN_PASSWORD_FILE']!, 'utf8').trim();
interface State {
  token: string;
  keyId: string;
  accountId: string;
  password: string;
}
const load = () => JSON.parse(readFileSync(stateFile, 'utf8')) as State;

async function signIn(username: string, password: string) {
  const web = new Web(baseUrl);
  await web.ok('POST', '/auth/login', { username, password });
  return web;
}

async function readMail(token: string, accountId: string, mode: 'legacy' | 'auto') {
  const client = await mcpClient(baseUrl, token, mode);
  try {
    assert.equal((await client.listTools()).tools.length, MCP_TOOL_NAMES.length);
    const accounts = await tool(client, 'list_accounts');
    assert.equal(accounts.data.accounts.length, 1);
    const found = await tool(client, 'search_emails', { account_id: accountId, filters: { subject: '14L4a' } });
    assert.equal(found.data?.items.length, 1, JSON.stringify(found));
    const ref = found.data.items[0].ref;
    const email = await tool(client, 'read_email', { ref });
    assert.match(email.data.body_text, /warranty service/);
    const list = await tool(client, 'list_attachments', { ref });
    const attachment = await tool(client, 'read_attachment', { ref, attachment_id: list.data.attachments[0].attachment_id });
    // Exercises the sandboxed parser process inside the hardened container.
    assert.match(JSON.stringify(attachment.data), /Invoice total 12345/, JSON.stringify(attachment));
  } finally {
    await client.close();
  }
}

if (phase === 'setup') {
  await resetMailbox('alice');
  await seed('alice', 'INBOX', [
    {
      subject: 'Warranty 14L4a',
      text: 'The unit 14L4a needs warranty service.',
      attachments: [{ filename: 'invoice.pdf', mime: 'application/pdf', data: pdf('Invoice total 12345 USD') }],
    },
  ]);
  const before = await snapshot('alice');
  const admin = await signIn('admin', adminPassword());
  const link = await admin.ok('POST', '/admin/invitations', { username: 'alice' });
  const inviteToken = new URLSearchParams(new URL(link.url).hash.slice(1)).get('token');
  const password = `${adminPassword()}-alice`;
  const alice = new Web(baseUrl);
  await alice.ok('POST', '/auth/register', { token: inviteToken, username: 'alice', display_name: 'Alice', password });
  assert.match(alice.cookie, /^__Host-mgw_session=/);
  const account = await alice.ok('POST', '/accounts', {
    display_name: 'alice',
    host: 'imap.test.local',
    port: 993,
    tls_mode: 'tls',
    ...FIXTURE.alice,
  });
  assert.doesNotMatch(JSON.stringify(account), /fixture-alice-pass/);
  await alice.ok('POST', `/accounts/${account.id}/test`);
  const key = await alice.createKey([account.id], ALL_SCOPES);
  writeFileSync(stateFile, JSON.stringify({ token: key.token, keyId: key.id, accountId: account.id, password }), { mode: 0o600 });
  await readMail(key.token, account.id, 'legacy');
  await readMail(key.token, account.id, 'auto');
  assert.deepEqual(await snapshot('alice'), before, 'mailbox changed');
  console.log('PASS setup: invite, account, key, MCP list/search/read/attachment (both protocol eras), mailbox unchanged');
} else if (phase === 'verify') {
  const state = load();
  await signIn('alice', state.password);
  await readMail(state.token, state.accountId, 'auto');
  console.log('PASS verify: login, API key and encrypted IMAP password still work');
} else if (phase === 'revoke') {
  const state = load();
  const alice = await signIn('alice', state.password);
  await alice.ok('POST', `/keys/${state.keyId}/revoke`);
  await assert.rejects(mcpClient(baseUrl, state.token));
  console.log('PASS revoke: revoked key is rejected');
} else {
  throw new Error(`unknown phase ${phase}`);
}
