# MailGateway MCP

Cổng MCP tự host, nhiều người dùng, cho phép AI agent **đọc** email qua IMAP. Mỗi người đăng nhập web, thêm tài khoản IMAP, tạo API key giới hạn theo tài khoản và quyền, rồi cấu hình Codex (Bearer API key) hoặc kết nối Claude app qua OAuth ([docs/claude-connect.md](docs/claude-connect.md)).

**Chỉ đọc:** không SMTP, không gửi/xóa/di chuyển/sửa thư, không đổi trạng thái đã đọc, không đồng bộ mailbox, không LLM ở backend, không dịch vụ trả phí bắt buộc.

> Trạng thái: đã kiểm thử local và trên container. Container đã chạy trên VPS (chưa công khai qua HTTPS); chưa thử với nhà cung cấp email thật, Nginx Proxy Manager thật hay TrueNAS. Workflow GitHub Actions đã viết nhưng **chưa từng chạy trên GitHub**. Xem [PROGRESS.md](PROGRESS.md).

## Thành phần

- `apps/server`: Node 26, Fastify, MCP TypeScript SDK (Streamable HTTP tại `/mcp`), ImapFlow, SQLite + Drizzle.
- `apps/web`: React, Vite, Tailwind, shadcn/ui; tiếng Việt và tiếng Anh.
- `packages/contracts`: schema Zod dùng chung cho REST và MCP.
- Một Docker image duy nhất (linux/amd64), chạy UID 10001.

## Cài đặt trên VPS (sau Nginx Proxy Manager)

```bash
docker build -t mailgateway-mcp:1.0.0 .
cp .env.example .env          # sửa PUBLIC_BASE_URL, NPM_NETWORK, TRUST_PROXY, ALLOWED_IMAP_HOSTS
docker compose config -q
sudo scripts/bootstrap.sh <ten-admin>   # tạo data/, secrets/, admin đầu tiên, khởi động
```

Chi tiết: [docs/deploy-vps-npm.md](docs/deploy-vps-npm.md), [docs/deploy-truenas.md](docs/deploy-truenas.md).

## Phát triển local

Cần Node 26.15.0 (`.nvmrc`), pnpm 11.10.0, Docker (cho IMAP test).

```bash
pnpm install --frozen-lockfile
node -e "const f=require('fs'),c=require('crypto');f.mkdirSync('secrets',{recursive:true});for(const n of ['master_key','cursor_key'])f.writeFileSync('secrets/'+n,c.randomBytes(32),{flag:'wx',mode:0o400})"
cp .env.example .env    # bật khối "Local development", bỏ PUBLIC_BASE_URL của Compose
pnpm dev                # web http://localhost:5173, API :3000
```

Admin local: `pnpm build` rồi, từ `apps/server`, `node --env-file=../../.env dist/cli.js bootstrap-admin --username admin`.

## Kiểm thử

```bash
pnpm lint && pnpm typecheck
pnpm test:unit
pnpm fixture:up          # Dovecot test, chỉ bind 127.0.0.1
pnpm test:integration
pnpm build && pnpm exec playwright test --trace off   # cần: pnpm exec playwright install chromium
pnpm fixture:down
sudo env "PATH=$PATH" tests/container/run.sh mailgateway-mcp:1.0.0
```

`tests/container/run.sh` cần root và Docker; nó tạo tạm mạng `mgw-test-mail` (11.22.33.0/24, internal), `mgw-test-edge`, container `mgw-test-*`, dùng `nginx:1.29-alpine` và port 127.0.0.1:39443.

## CLI trong container

`docker compose exec mailgateway mgw` in danh sách lệnh: `bootstrap-admin`, `allow-host`, `backup`, `verify-backup`, `restore`, `backup-secrets`, `restore-secrets`, `reset-link`, `reencrypt`, `generate-secrets`.

## CI/CD

- `.github/workflows/ci.yml`: audit, lint, typecheck, unit, integration, build, E2E, rồi build image và chạy `tests/container/run.sh`.
- `.github/workflows/image.yml`: khi push tag `vX.Y.Z` khớp version trong `package.json`, chạy CI, quét image, đẩy `ghcr.io/<owner>/mailgateway-mcp:X.Y.Z` kèm SBOM và provenance. Tạo environment `release` có required reviewers để mỗi lần publish phải được duyệt. Image private cần `docker login ghcr.io` (token có `read:packages`) trên máy triển khai.

## Tài liệu

[Kiến trúc](docs/architecture.md) · [Threat model](docs/threat-model.md) · [REST API](docs/api.md) · [MCP tools](docs/mcp-tools.md) · [Kết nối Codex](docs/codex-connect.md) · [Backup/restore](docs/backup-restore.md) · [Xử lý sự cố](docs/troubleshooting.md) · [ADR](docs/adr) · [Kế hoạch](PLAN.md) · [Tiến độ](PROGRESS.md) · [Deploy tự động](docs/deploy-github.md)

## Giấy phép
Miễn phí và mã nguồn mở theo [GNU AGPL-3.0](LICENSE).
