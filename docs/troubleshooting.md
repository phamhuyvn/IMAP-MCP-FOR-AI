# Xử lý sự cố

| Triệu chứng | Nguyên nhân, cách xử lý |
|---|---|
| `secret file is missing or unreadable` | thiếu khóa hoặc sai quyền: chủ sở hữu UID 10001, đúng 32 byte |
| Không ghi được database | `data/` phải thuộc UID 10001 |
| `PUBLIC_BASE_URL must use https` | production yêu cầu https (trừ loopback) |
| 403 `Unexpected Host header` | domain truy cập khác `PUBLIC_BASE_URL`, hoặc proxy đổi `Host` |
| 403 `Origin is not allowed` / `CSRF_FAILED` | Origin khác `PUBLIC_BASE_URL`; client trình duyệt khác thì thêm `MCP_ALLOWED_ORIGINS` |
| `HOST_BLOCKED` | host/port chưa nằm trong allowlist, hoặc phân giải ra địa chỉ private |
| `TLS_FAILED` | chứng chỉ sai tên/hết hạn/CA lạ, hoặc STARTTLS không nâng cấp được |
| `IMAP_AUTH_FAILED` | sai mật khẩu; nhiều nhà cung cấp cần app password. Pool chờ 60s trước khi thử lại |
| 401 ở `/mcp` | key sai, hết hạn, bị revoke, hoặc user bị khóa; kiểm tra biến `MAIL_MCP_TOKEN` |
| 429 / `RATE_LIMITED` | vượt giới hạn; nếu mọi người bị cùng lúc, đặt `TRUST_PROXY` |
| `STALE_MESSAGE_REF` | folder được dựng lại; tìm kiếm lại |
| `external network ... not found` | đặt đúng `NPM_NETWORK` |
| Quên mật khẩu admin | `docker compose exec mailgateway mgw reset-link --username <tên>` in link đặt lại một lần (24 giờ); đổi xong thì mọi key của user đó bị thu hồi |

Log: `docker compose logs --tail 200 mailgateway` (JSON, có `reqId` trùng `request_id` trong lỗi).
