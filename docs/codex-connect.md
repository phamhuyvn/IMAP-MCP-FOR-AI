# Kết nối Codex

Cách nhanh: trang **Kết nối** trên web tạo token và cho sẵn một lệnh cài (`codex mcp add …`). Phần dưới là cấu hình thủ công.

1. Web → **MCP keys** → tạo key, chọn account, quyền, hạn dùng. Key chỉ hiện một lần.
2. Gộp đoạn này vào `~/.codex/config.toml` (Windows `%USERPROFILE%\.codex\config.toml`), không ghi đè cấu hình sẵn có. Trang **Connect** sinh đúng URL:

```toml
[mcp_servers.mailgateway]
url = "https://mcp-mail.example.com/mcp"
bearer_token_env_var = "MAIL_MCP_TOKEN"
startup_timeout_sec = 15
tool_timeout_sec = 60
enabled = true
```

3. Đặt biến môi trường trong chính tiến trình chạy Codex.

```bash
read -rsp 'MCP key: ' MAIL_MCP_TOKEN; echo; export MAIL_MCP_TOKEN
codex mcp list && codex
```

```powershell
$secret = Read-Host "MCP key" -AsSecureString
$env:MAIL_MCP_TOKEN = [System.Net.NetworkCredential]::new('', $secret).Password
codex mcp list; codex
```

`codex mcp list` chỉ kiểm tra cấu hình. Trong phiên, gõ `/mcp` rồi yêu cầu gọi `list_accounts`, `search_emails`, `read_email`. Xong thì `unset MAIL_MCP_TOKEN` / `Remove-Item Env:MAIL_MCP_TOKEN`. Tiến trình cùng quyền vẫn đọc được biến môi trường. Không đưa key vào URL, chat hay repository.

Ví dụ: "Dùng MailGateway MCP, tìm email có subject 14L4a trong 30 ngày gần nhất, tóm tắt ngày, người gửi và message ref. Không chuyển dữ liệu sang tool khác."

Chứng chỉ CA nội bộ: đặt `CODEX_CA_CERTIFICATE=/đường/dẫn/ca.crt`.

## Đã kiểm chứng
Codex CLI 0.177.3 qua `codex app-server` (không cần đăng nhập model): thấy 10 tool, gọi `list_accounts`, `search_emails`, `read_email` thành công trên mailbox test, flags không đổi (`tests/container/codex.ts`). **Chưa** chạy phiên có model (`codex`/`codex exec`). MCP Inspector 2.19.0 CLI: list và call thành công. Cursor, Claude Code: chưa kiểm thử.
