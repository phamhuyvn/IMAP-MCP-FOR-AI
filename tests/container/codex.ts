// Drives the real Codex CLI as an MCP client, using the config.toml that the gateway generates.
// Uses `codex app-server`, which calls MCP tools without a model or an OpenAI login.
// Run after `KEEP=1 tests/container/run.sh`, with the same MGW_URL, MGW_STATE and NODE_EXTRA_CA_CERTS.
import { MCP_TOOL_NAMES } from '@mailgateway/contracts';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Web } from '../helpers/app';
import { snapshot } from '../helpers/mailbox';

const state = JSON.parse(readFileSync(process.env['MGW_STATE']!, 'utf8')) as { token: string; password: string };
const web = new Web(process.env['MGW_URL']!);
await web.ok('POST', '/auth/login', { username: 'alice', password: state.password });
const snippets = await web.ok('GET', '/connect/config');

const home = mkdtempSync(join(tmpdir(), 'mgw-codex-'));
const toml = snippets.codex_toml as string;
assert.ok(toml, `no TOML in ${Object.keys(snippets).join(',')}`);
assert.ok(!toml.includes(state.token), 'generated config must not embed the key');
writeFileSync(join(home, 'config.toml'), toml);
const env = {
  ...process.env,
  CODEX_HOME: home,
  MAIL_MCP_TOKEN: state.token,
  CODEX_CA_CERTIFICATE: process.env['NODE_EXTRA_CA_CERTS'],
};

console.log(execFileSync('codex', ['--version'], { env }).toString().trim());
console.log(execFileSync('codex', ['mcp', 'list'], { env }).toString().trim());

const before = await snapshot('alice');
const child = spawn('codex', ['app-server'], { env, stdio: ['pipe', 'pipe', 'ignore'] });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const pending = new Map<number, (message: any) => void>();
createInterface({ input: child.stdout }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.id !== undefined && !message.method) pending.get(message.id)?.(message);
});
let next = 0;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rpc(method: string, params: unknown): Promise<any> {
  const id = ++next;
  child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout: ${method}`)), 30_000);
    pending.set(id, (message) => {
      clearTimeout(timer);
      if (message.error) reject(new Error(`${method}: ${JSON.stringify(message.error)}`));
      else resolve(message.result);
    });
  });
}

try {
  await rpc('initialize', { clientInfo: { name: 'mgw-test', version: '1.0.0' } });
  child.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`);
  const thread = await rpc('thread/start', { ephemeral: true, cwd: home });
  const threadId = thread.thread.id;
  const status = await rpc('mcpServerStatus/list', { threadId });
  const server = status.data.find((item: { name: string }) => item.name === 'mailgateway');
  const tools = Object.keys(server.tools);
  console.log(`tools seen by Codex (${tools.length}): ${tools.join(', ')}`);
  assert.equal(tools.length, MCP_TOOL_NAMES.length);

  const call = async (tool: string, args: object) => {
    const result = await rpc('mcpServer/tool/call', { server: 'mailgateway', threadId, tool, arguments: args });
    assert.ok(!result.isError, `${tool}: ${JSON.stringify(result).slice(0, 500)}`);
    console.log(`PASS codex tool call ${tool}`);
    return result.structuredContent;
  };
  const { accounts } = await call('list_accounts', {});
  const found = await call('search_emails', { account_id: accounts[0].account_id, filters: { subject: '14L4a' } });
  assert.equal(found.items.length, 1);
  const email = await call('read_email', { ref: found.items[0].ref });
  assert.match(email.body_text, /warranty service/);
  assert.deepEqual(await snapshot('alice'), before, 'mailbox changed');
  console.log('PASS mailbox flags and UIDs unchanged');
} finally {
  child.kill('SIGTERM');
  rmSync(home, { recursive: true, force: true });
}
