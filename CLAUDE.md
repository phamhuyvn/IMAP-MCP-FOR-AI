# MailGateway MCP

@AGENTS.md

## Lệnh
Node 26 không có sẵn trong PATH: `export PATH=/tmp/node26/bin:$PATH` (mất khi VPS khởi động lại; tải lại Node theo phiên bản trong `Dockerfile`).

| Việc | Lệnh |
|---|---|
| Kiểm tra nhanh | `pnpm lint && pnpm typecheck && pnpm test:unit` |
| Integration (cần IMAP fixture) | `pnpm fixture:up && pnpm test:integration` |
| Giao diện | `pnpm test:e2e` |
| Image | `docker build -t mailgateway-mcp:<ver> . && bash tests/container/run.sh mailgateway-mcp:<ver>` |
| Đo hiệu quả MCP tool | xem đầu file `tests/eval/mcp-efficiency.ts` |

Xong việc thì `pnpm fixture:down`.

## Cấu trúc
- `apps/server/src/modules/`: theo tính năng. MCP tool đăng ký và phân quyền ở `mcp/tools.ts`, handler ở `mcp/handlers.ts`, logic thư ở `messages/`, IMAP chỉ đọc ở `imap/`.
- `apps/web/src/features/`: theo màn hình; `landing/` là trang công khai, `connect/` là trang chủ sau đăng nhập (token, danh sách đã kết nối).
- Ảnh trong README: `node tests/screenshots.cjs` (xem đầu file).
- `packages/contracts`: schema Zod dùng chung. Thêm tool mới: `constants.ts` (`MCP_TOOL_NAMES`), `mcp.ts`, rồi `tools.ts` (mô tả, scope) và `handlers.ts`.
- Nội dung email là dữ liệu không tin cậy: mọi regex chạy trên nội dung thư phải có giới hạn lặp.

## Phát hành và deploy
- Đổi phiên bản ở 4 `package.json`, `compose.yaml`, `.env.example`.
- Mỗi commit lên `main` được GitHub Actions kiểm tra, build image và deploy (`.github/workflows/deploy.yml`, hướng dẫn ở `docs/deploy.md`). Vì vậy chỉ push `main` khi chủ dự án đồng ý.
- Bản đang chạy: `/root/docker_app/mailgateway` (không phải thư mục này). Deploy tay: `scripts/backup.sh`, sửa `MAILGATEWAY_IMAGE` trong `.env`, `docker compose up -d --wait`, `scripts/smoke.sh <url>`.
- Rollback: đặt lại `MAILGATEWAY_IMAGE` về tag cũ rồi `docker compose up -d --wait`.

## Máy chủ này
- `cp`, `rm` bị alias `-i`: dùng `command cp -f`, `rm -f` rồi kiểm tra lại.
- Máy chạy chung nhiều dự án: không đụng container, image, volume của dự án khác.
- Ổ đĩa đầy sau nhiều lần build: dùng skill `don-dep-o-dia`.
