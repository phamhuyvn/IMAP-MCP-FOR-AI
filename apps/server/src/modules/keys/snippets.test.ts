import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { configSnippets } from './snippets';

const URL = 'https://mail.example.test/mcp';
const TOKEN = 'mgw_sample_token';
const snippets = configSnippets('https://mail.example.test');

/** Runs an install command with stand-in clients that print what they were given. */
function run(command: string): string {
  const stubs = [
    'codex() { echo "codex $* | env=${MAIL_MCP_TOKEN:-}"; }',
    'claude() { echo "claude $*"; }',
  ].join('\n');
  return execFileSync('bash', ['-c', `${stubs}\n${command}\necho "left=\${MGW_TOKEN:-}"`], {
    input: `${TOKEN}\n`,
    encoding: 'utf8',
  });
}

describe('install commands', () => {
  it('are single lines, so pasting one cannot feed the next line to the token prompt', () => {
    for (const commands of Object.values(snippets.install)) {
      for (const command of Object.values(commands)) expect(command).not.toContain('\n');
    }
  });

  it('registers Codex with the variable name and hands it the typed token', () => {
    const output = run(snippets.install.codex.bash);
    expect(output).toContain(`codex mcp add mailgateway --url ${URL} --bearer-token-env-var MAIL_MCP_TOKEN | env=`);
    expect(output).toContain(`codex  | env=${TOKEN}`);
  });

  it('registers Claude Code with the typed token and clears its own variable', () => {
    const output = run(snippets.install.claude_code.bash);
    expect(output).toContain(`claude mcp add --scope user --transport http mailgateway ${URL} --header Authorization: Bearer ${TOKEN}`);
    expect(output.trimEnd().endsWith('left=')).toBe(true);
  });
});
