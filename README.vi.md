# MailGateway MCP

[English](README.md) · **Tiếng Việt**

Cổng MCP tự host, nhiều người dùng, cho phép trợ lý AI như Claude và Codex **đọc** email qua IMAP, và chỉ đọc. Mỗi người tự thêm hộp mail, chọn hộp nào AI được xem và ngắt quyền bất cứ lúc nào. Không SMTP, không thay đổi mailbox, không sao chép thư về máy chủ, không LLM ở backend, không cần dịch vụ trả phí.

![Trang giới thiệu](docs/images/landing-vi.png)

## Ba bước

1. Thêm hộp mail (máy chủ IMAP, cổng, tên đăng nhập, mật khẩu).
2. Mở **Kết nối AI**, đánh dấu hộp mail AI được đọc và chọn nơi dùng.
3. Claude app tự đăng nhập (OAuth). Claude Code và Codex nhận một lệnh để dán, kèm token chỉ hiện một lần.

![Trang Kết nối AI](docs/images/connect-vi.png)

<img src="docs/images/mobile-vi.png" alt="Trang giới thiệu trên điện thoại" width="320">

## AI làm được và không làm được

| Làm được | Không làm được |
|---|---|
| Xem thư mục, tìm, sắp xếp và đếm thư | Gửi, trả lời, chuyển tiếp |
| Xem trước, đọc thư và chuỗi hội thoại | Xóa, di chuyển, sửa thư |
| Đọc chữ trong tệp đính kèm | Đánh dấu đã đọc |
| Trích số tiền, ngày, mã, liên kết từ thư | Mở liên kết, chạy tệp đính kèm hay xem thư người khác |

## 14 MCP tool

| Tool | Công dụng |
|---|---|
| `list_accounts`, `list_folders`, `get_folder_status` | Hộp mail, thư mục, số thư |
| `list_emails`, `search_emails`, `search_all_accounts` | Duyệt và tìm thư, mới nhất hoặc cũ nhất trước |
| `email_stats` | Đếm theo người gửi, domain, ngày |
| `preview_emails` | Vài dòng đầu của tối đa 25 thư |
| `read_email`, `read_emails_batch`, `get_email_thread` | Nội dung thư và chuỗi hội thoại |
| `extract_from_email` | Số tiền, ngày, mã đơn hàng, liên kết, liên hệ |
| `list_attachments`, `read_attachment` | TXT, CSV, HTML, EML, PDF, DOCX, XLSX và ảnh nhỏ |

Quyền, tham số và giới hạn: [docs/mcp-tools.md](docs/mcp-tools.md).

## Cài đặt

Cần Docker có Compose, một tên miền có HTTPS và [Nginx Proxy Manager](https://nginxproxymanager.com) (hoặc reverse proxy khác cùng mạng Docker). Image cho `linux/amd64`.

```bash
git clone https://github.com/phamhuyvn/IMAP-MCP-FOR-AI.git && cd IMAP-MCP-FOR-AI
cp .env.example .env
#   MAILGATEWAY_IMAGE=ghcr.io/phamhuyvn/mailgateway-mcp:1.5.0
#   PUBLIC_BASE_URL, NPM_NETWORK, TRUST_PROXY, ALLOWED_IMAP_HOSTS
docker compose config -q
sudo scripts/bootstrap.sh <admin-username>
```

Sau đó tạo Proxy Host trỏ tên miền tới `mailgateway:3000`. Backup `./secrets` tách khỏi database: mất master key thì không giải mã được mật khẩu mail. Hướng dẫn đầy đủ: [triển khai](docs/deploy.md), [vận hành](docs/operations.md).

## Kết nối client

- **Claude app**: Settings → Connectors → Add custom connector → `https://<tên-miền>/mcp`, đăng nhập rồi Đồng ý.
- **Claude Code / Codex**: trang **Kết nối AI** tạo token và lệnh cài cho macOS, Linux hoặc Windows.

Chi tiết: [docs/connect.md](docs/connect.md).

## Kiến trúc

```mermaid
flowchart LR
  ai[Claude / Codex] -- MCP --> gw[MailGateway]
  web[Trình duyệt] --> gw
  gw -- "IMAP + TLS, chỉ đọc" --> mail[Máy chủ mail]
  gw --> db[(SQLite)]
```

Một tiến trình, một Docker image: Node 26, Fastify, MCP TypeScript SDK, ImapFlow, SQLite + Drizzle, React. `apps/server`, `apps/web`, schema Zod dùng chung ở `packages/contracts`.

Mật khẩu mail mã hóa AES-256-GCM, mật khẩu web băm Argon2id, API key chỉ lưu dạng băm, chỉ kết nối tới host quản trị viên cho phép, tệp đính kèm được đọc trong tiến trình riêng. Xem [threat model](docs/threat-model.md).

## Phát triển

Node 26.15.0, pnpm 11.10.0 và Docker (cho máy chủ mail test).

```bash
pnpm install --frozen-lockfile
pnpm lint && pnpm typecheck && pnpm test:unit
pnpm fixture:up && pnpm test:integration
pnpm build && pnpm exec playwright test --trace off
pnpm fixture:down
```

Chạy local:

```bash
node -e "const f=require('fs'),c=require('crypto');f.mkdirSync('secrets',{recursive:true});for(const n of ['master_key','cursor_key'])f.writeFileSync('secrets/'+n,c.randomBytes(32),{flag:'wx',mode:0o400})"
cp .env.example .env    # bật khối "Local development", bỏ PUBLIC_BASE_URL của Compose
pnpm dev                # web http://localhost:5173, API :3000
```

## Đã kiểm thử đến đâu

- Mỗi commit lên `main` đều chạy test unit, integration (với Dovecot test), trình duyệt và container.
- Một bản đang chạy trên VPS sau Nginx Proxy Manager qua HTTPS.
- Chưa kiểm chứng: TrueNAS SCALE, lệnh cài trên Windows và zsh, đăng nhập từ Claude app thật, các tool tìm kiếm và trích xuất mới trên hộp mail thật.
- Mỗi database chỉ chạy một instance. Chỉ đọc không ngăn AI sao chép nội dung đã đọc, nên chỉ cấp hộp mail thật sự cần.

## Tài liệu

[Kết nối](docs/connect.md) · [Triển khai](docs/deploy.md) · [Vận hành](docs/operations.md) · [Kiến trúc](docs/architecture.md) · [Threat model](docs/threat-model.md) · [REST API](docs/api.md) · [MCP tools](docs/mcp-tools.md) · [Quyết định](docs/adr) · [Đặc tả](SPEC.md) · [Tiến độ](PROGRESS.md)

## Giấy phép

© 2026 Phạm Đức Huy. Miễn phí và mã nguồn mở theo [GNU AGPL-3.0](LICENSE). Nếu bạn chạy bản đã sửa như một dịch vụ qua mạng, phải cung cấp mã nguồn cho người dùng dịch vụ đó.
