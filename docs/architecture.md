# Kiến trúc

Modular monolith, một tiến trình, một instance. Nginx Proxy Manager lo TLS; app phục vụ web tĩnh, REST `/api/v1` và MCP `/mcp` trên cùng port 3000.

```
Trình duyệt ──cookie+CSRF──► REST ─┐
                                   ├─► services (auth, accounts, keys, audit) ─► SQLite
Codex/MCP client ──Bearer──► /mcp ─┘          │
                                              ├─► EgressPolicy ─► ImapPool ─TLS─► IMAP provider (chỉ đọc)
                                              └─► parser subprocess (không network/secret)
```

| Thư mục | Trách nhiệm |
|---|---|
| `apps/server/src/infrastructure` | DB, mã hóa, chính sách outbound, logging |
| `apps/server/src/modules/<feature>` | auth, users, accounts, keys, settings, audit, imap, messages, attachments, mcp, system |
| `apps/server/src/shared` | config, lỗi, giới hạn |
| `apps/web/src/features` | màn hình theo tính năng |
| `packages/contracts` | schema/DTO dùng chung |
| `migrations` | SQL do drizzle-kit sinh, áp dụng khi khởi động |

Điểm phân quyền duy nhất cho MCP là `ToolService` (`modules/mcp/tools.ts`): scope → account được cấp cho key → chủ sở hữu và trạng thái → folder được phép. REST lấy owner từ session, không từ request.

IMAP: mở mailbox bằng EXAMINE (read-only, có kiểm tra lại), dùng UID + UIDVALIDITY, chỉ tải MIME part cần thiết bằng PEEK. Pool theo owner/account/revision, mặc định 2 kết nối, idle 60s.

Trạng thái trong bộ nhớ (rate limit, concurrency, pool) khiến **chỉ được chạy một instance** trên một database.
