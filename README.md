# MailGateway MCP

**English** · [Tiếng Việt](README.vi.md)

A self-hosted, multi-user MCP gateway that lets AI assistants such as Claude and Codex **read** your IMAP mail, and nothing else. Each user adds their own mailboxes, chooses which ones an AI may see and can cut that access at any time. No SMTP, no changes to the mailbox, no copy of your mail on the server, no LLM in the backend, no paid service required.

![Public introduction page](docs/images/landing-en.png)

## Three steps

1. Add a mailbox (IMAP host, port, username, password).
2. Open **Connect AI**, tick the mailboxes the AI may read and pick the client.
3. Claude app signs in by itself (OAuth). Claude Code and Codex get one command to paste, plus a token shown once.

![The Connect AI page](docs/images/connect-en.png)

<img src="docs/images/mobile-en.png" alt="Introduction page on a phone" width="320">

## What the AI can and cannot do

| It can | It cannot |
|---|---|
| List folders, search, sort and count mail | Send, reply or forward |
| Preview and read messages and threads | Delete, move or edit |
| Read text from attachments | Mark a message as read |
| Pull amounts, dates, codes and links out of a message | Open links, run attachments or see other users’ mail |

## 14 MCP tools

| Tool | What it does |
|---|---|
| `list_accounts`, `list_folders`, `get_folder_status` | Mailboxes, folders, message counts |
| `list_emails`, `search_emails`, `search_all_accounts` | Browse and search, newest or oldest first |
| `email_stats` | Counts by sender, domain and day |
| `preview_emails` | First lines of up to 25 messages |
| `read_email`, `read_emails_batch`, `get_email_thread` | Full text of messages and threads |
| `extract_from_email` | Amounts, dates, order codes, links, contacts |
| `list_attachments`, `read_attachment` | TXT, CSV, HTML, EML, PDF, DOCX, XLSX and small images |

Scopes, inputs and limits: [docs/mcp-tools.md](docs/mcp-tools.md) (Vietnamese).

## Install

You need Docker with Compose, a domain with HTTPS and [Nginx Proxy Manager](https://nginxproxymanager.com) (or another reverse proxy on a shared Docker network). The image is `linux/amd64`.

```bash
git clone https://github.com/phamhuyvn/IMAP-MCP-FOR-AI.git && cd IMAP-MCP-FOR-AI
cp .env.example .env
#   MAILGATEWAY_IMAGE=ghcr.io/phamhuyvn/mailgateway-mcp:1.5.0
#   PUBLIC_BASE_URL, NPM_NETWORK, TRUST_PROXY, ALLOWED_IMAP_HOSTS
docker compose config -q
sudo scripts/bootstrap.sh <admin-username>
```

Then add a Proxy Host that forwards your domain to `mailgateway:3000`. Back up `./secrets` apart from the database: without the master key the stored mail passwords cannot be decrypted. Full guides: [deployment](docs/deploy.md), [operations](docs/operations.md).

## Connect a client

- **Claude app**: Settings → Connectors → Add custom connector → `https://<your-domain>/mcp`, then sign in and allow.
- **Claude Code / Codex**: the **Connect AI** page creates the token and the install command for macOS, Linux or Windows.

Details: [docs/connect.md](docs/connect.md).

## Architecture

```mermaid
flowchart LR
  ai[Claude / Codex] -- MCP --> gw[MailGateway]
  web[Browser] --> gw
  gw -- "IMAP + TLS, read-only" --> mail[Mail server]
  gw --> db[(SQLite)]
```

One process and one Docker image: Node 26, Fastify, MCP TypeScript SDK, ImapFlow, SQLite with Drizzle, React. `apps/server`, `apps/web`, and shared Zod schemas in `packages/contracts`.

Mailbox passwords are encrypted with AES-256-GCM, web passwords use Argon2id, API keys are stored only as hashes, outbound connections are limited to hosts the administrator allows, and attachments are parsed in a separate process. See the [threat model](docs/threat-model.md).

## Development

Node 26.15.0, pnpm 11.10.0 and Docker (for the test mail server).

```bash
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck && pnpm test:unit
pnpm fixture:up && pnpm test:integration
pnpm build && pnpm exec playwright test --trace off
pnpm fixture:down
```

To run it locally:

```bash
node -e "const f=require('fs'),c=require('crypto');f.mkdirSync('secrets',{recursive:true});for(const n of ['master_key','cursor_key'])f.writeFileSync('secrets/'+n,c.randomBytes(32),{flag:'wx',mode:0o400})"
cp .env.example .env    # enable the "Local development" block, remove the Compose PUBLIC_BASE_URL
pnpm dev                # web http://localhost:5173, API :3000
```

## What has been tested

- Unit, integration (against a Dovecot test server), browser and container tests run on every commit to `main`.
- One instance runs on a VPS behind Nginx Proxy Manager with HTTPS.
- Not verified yet: TrueNAS SCALE, the Windows and zsh install commands, a sign-in from the real Claude app, and the newer search and extract tools on a real mailbox.
- Run a single instance per database. Read-only access does not stop the AI from copying what it reads, so grant only the mailboxes it needs.

## Documentation

Guides are in Vietnamese. [Connect](docs/connect.md) · [Deploy](docs/deploy.md) · [Operations](docs/operations.md) · [Architecture](docs/architecture.md) · [Threat model](docs/threat-model.md) · [REST API](docs/api.md) · [MCP tools](docs/mcp-tools.md) · [Decisions](docs/adr) · [Specification](SPEC.md) · [Progress](PROGRESS.md)

## License

© 2026 Phạm Đức Huy. Free and open source under the [GNU AGPL-3.0](LICENSE). If you run a modified version as a network service, you must offer its source to the users of that service.
