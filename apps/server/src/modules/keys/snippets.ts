import { TOKEN_ENV_VAR, type ConfigSnippets } from '@mailgateway/contracts';

/** Client configuration that only ever references the environment variable, never a key. */
export function configSnippets(baseUrl: string): ConfigSnippets {
  const url = `${baseUrl}/mcp`;
  // JSON string syntax is a valid TOML basic string; the URL comes from operator config only.
  const codex = [
    '[mcp_servers.mailgateway]',
    `url = ${JSON.stringify(url)}`,
    `bearer_token_env_var = "${TOKEN_ENV_VAR}"`,
    'startup_timeout_sec = 15',
    'tool_timeout_sec = 60',
    'enabled = true',
    '',
  ].join('\n');
  const install = installCommands(url);
  const powershell = [
    '$secret = Read-Host "MCP key" -AsSecureString',
    `$env:${TOKEN_ENV_VAR} = [System.Net.NetworkCredential]::new('', $secret).Password`,
    'codex mcp list',
    'codex',
    `# Remove-Item Env:${TOKEN_ENV_VAR}`,
    '',
  ].join('\n');
  const bash = [
    // `read -p` means something else in zsh, so the prompt is printed separately.
    `printf 'MCP key: '; read -rs ${TOKEN_ENV_VAR}; echo`,
    `export ${TOKEN_ENV_VAR}`,
    'codex mcp list',
    'codex',
    `# unset ${TOKEN_ENV_VAR}`,
    '',
  ].join('\n');
  const generic = JSON.stringify(
    { transport: 'streamable-http', url, headers: { Authorization: `Bearer \${${TOKEN_ENV_VAR}}` } },
    null,
    2,
  );
  return { url, install, env_var: TOKEN_ENV_VAR, codex_toml: codex, powershell, bash, generic_json: `${generic}\n` };
}

/** Commands for bash/zsh and PowerShell that register the gateway in a client; none contains a token. */
function installCommands(url: string): ConfigSnippets['install'] {
  // Single quotes are literal in both shells; the URL comes from operator config only.
  const quoted = `'${url}'`;
  const askBash = (name: string) => `printf 'MCP token: ' && read -rs ${name} && echo`;
  const askPowerShell =
    "$s = Read-Host 'MCP token' -AsSecureString; $t = [System.Net.NetworkCredential]::new('', $s).Password";
  const codexAdd = `codex mcp add mailgateway --url ${quoted} --bearer-token-env-var ${TOKEN_ENV_VAR}`;
  const claudeAdd = `claude mcp add --scope user --transport http mailgateway ${quoted} --header`;
  return {
    codex: {
      bash: `${codexAdd} && ${askBash(TOKEN_ENV_VAR)} && export ${TOKEN_ENV_VAR} && codex`,
      powershell: `${askPowerShell}; $env:${TOKEN_ENV_VAR} = $t; ${codexAdd}; codex`,
    },
    claude_code: {
      // `claude mcp add` refuses an existing name, so a previous entry is removed first.
      bash: `${askBash('MGW_TOKEN')} && { claude mcp remove -s user mailgateway >/dev/null 2>&1; ${claudeAdd} "Authorization: Bearer $MGW_TOKEN"; }; unset MGW_TOKEN`,
      powershell: `${askPowerShell}; claude mcp remove -s user mailgateway 2>$null; ${claudeAdd} "Authorization: Bearer $t"; Remove-Variable s, t`,
    },
  };
}
