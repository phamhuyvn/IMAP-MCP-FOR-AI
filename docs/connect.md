# Kết nối AI

Cách nhanh cho mọi client: thêm hộp mail, mở **Kết nối AI**, chọn hộp mail và nơi dùng, làm theo bước 3. Claude app đăng nhập bằng OAuth; Claude Code và Codex nhận một lệnh cài cùng token. Thu hồi ở danh sách **Đã kết nối** trên cùng trang.

## Claude app (OAuth)

1. Thêm hộp thư trên web MailGateway trước.
2. Claude: **Settings → Connectors → Add custom connector**, URL `https://<tên-miền>/mcp`.
3. Xác thực: **Đăng nhập ngay**. Ứng dụng khách OAuth: **Đăng ký tự động** (server không hỗ trợ CIMD).
4. Trình duyệt mở MailGateway: đăng nhập, chọn hộp thư, quyền, hạn dùng, bấm **Đồng ý**.

Mỗi lần cấp quyền là một mục "OAuth" trong danh sách **Đã kết nối** ở trang **Kết nối AI**; bấm **Thu hồi** để ngắt. Access token sống 1 giờ, refresh token xoay vòng tới hết hạn đã chọn. Chỉ bấm Đồng ý khi chính bạn vừa bắt đầu kết nối.

Claude Code có thể dùng cùng URL (`claude mcp add --transport http mailgateway https://<tên-miền>/mcp`, rồi `/mcp` để đăng nhập) — chưa kiểm thử. Trang **Kết nối AI** trên web còn có lệnh cài Claude Code bằng token (`claude mcp add --header …`).

## Codex

Cách nhanh ở trên là đủ. Phần này là cấu hình thủ công.

1. Web → **Kết nối AI** → chọn hộp mail, **Codex**, mở **Quyền và hạn dùng** nếu cần, bấm **Tạo token**. Token chỉ hiện một lần.
2. Gộp đoạn này vào `~/.codex/config.toml` (Windows `%USERPROFILE%\.codex\config.toml`), không ghi đè cấu hình sẵn có. Mục **Cấu hình thủ công** trên trang đó sinh đúng URL:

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
printf 'MCP token: '; read -rs MAIL_MCP_TOKEN; echo; export MAIL_MCP_TOKEN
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

### Đã kiểm chứng
Codex CLI 0.177.3 qua `codex app-server` (không cần đăng nhập model): thấy đủ tool (`MCP_TOOL_NAMES`), gọi `list_accounts`, `search_emails`, `read_email` thành công trên mailbox test, flags không đổi (`tests/container/codex.ts`). **Chưa** chạy phiên có model (`codex`/`codex exec`). MCP Inspector 2.19.0 CLI: list và call thành công. Cursor, Claude Code: chưa kiểm thử.
