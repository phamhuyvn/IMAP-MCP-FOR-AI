# REST API

Base `/api/v1`, JSON, xác thực bằng cookie session (không nhận MCP key). Mọi phương thức thay đổi dữ liệu cần header `Origin` đúng `PUBLIC_BASE_URL`; sau đăng nhập cần thêm `x-csrf-token` (nhận từ login/register hoặc `GET /auth/me`). Body là strict: trường lạ bị từ chối. Schema đầy đủ: `packages/contracts/src/api.ts`.

Lỗi: `{"error":{"code":"...","message":"...","request_id":"..."}}`.

| Method, path | Nội dung |
|---|---|
| POST `/auth/login`, `/auth/logout` | logout nhận `{all, revoke_keys}` |
| POST `/auth/register`, `/auth/reset` | token một lần từ admin |
| GET `/auth/me`; POST `/auth/change-password` | |
| GET `/auth/sessions`; DELETE `/auth/sessions/:id` | phiên của mình |
| GET `/imap-policy` | host và cổng được phép |
| GET, POST `/accounts`; POST `/accounts/test` | tạo/kiểm tra; không bao giờ trả mật khẩu |
| GET, PATCH, DELETE `/accounts/:id` | chỉ chủ sở hữu |
| POST `/accounts/:id/test`; GET `/accounts/:id/folders` | |
| GET, POST `/keys` | key thô chỉ trả một lần khi tạo |
| POST `/keys/:id/revoke`, `/keys/:id/rotate` | |
| GET `/connect/config?client=codex` | snippet không chứa key |
| GET `/audit` | metadata của mình; lọc `event`, `status`, `from`, `to`, `limit`, `cursor` |
| GET `/admin/users`; PATCH `/admin/users/:id` | |
| POST `/admin/invitations`; POST `/admin/users/:id/reset` | link một lần, token nằm ở URL fragment |
| GET, PATCH `/admin/settings`; GET `/admin/audit` | admin |

| GET `/oauth/request`; POST `/oauth/consent` | màn hình đồng ý OAuth |

Ngoài base: `GET /health/live`, `GET /health/ready`, `/.well-known/oauth-protected-resource[/mcp]`, `/.well-known/oauth-authorization-server`, `POST /oauth/register|token|revoke`.
