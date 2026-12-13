# PROGRESS — MailGateway MCP v2.0

Ngày: 2026-12-13 (theo đồng hồ máy). Toàn bộ M0–M5 làm trong một đợt; **mốc giờ riêng cho từng milestone không được ghi lại lúc thực hiện**, tài liệu này viết ở cuối đợt. Chưa commit git nào.

## Môi trường
Node 26.15.0 (bản riêng ở `/tmp/node26`), pnpm 11.10.0, Docker 29.10.2, Compose 5.8.1, Codex CLI 0.177.3, MCP Inspector 2.19.0, Linux x86_64.

## Theo milestone
| M | File chính | Kiểm chứng | Acceptance | Quyết định / rủi ro |
|---|---|---|---|---|
| M0 | `package.json`, `tsconfig*`, `eslint.config.js`, `docs/` | lint, typecheck, build | — | TypeScript 6.0.3 vì typescript-eslint chưa hỗ trợ 7 |
| M1 | `migrations/`, `modules/{auth,users}`, `apps/web/src/features/auth` | integration, E2E | A01 | thêm route `/reset` |
| M2 | `modules/{accounts,imap}`, `infrastructure/{crypto,egress}` | unit, integration với Dovecot | A02, A09, A10 | allowlist host; chưa hỗ trợ mail nội bộ |
| M3 | `modules/{keys,mcp,messages}`, `packages/contracts` | integration, Inspector, Codex | A03–A07 | stateless; lỗi input theo định dạng SDK |
| M4 | `modules/attachments`, `shared/limits.ts`, `apps/web` | unit, integration, E2E | A08, A11, A14 | permission model không phải sandbox cứng |
| M5 | `Dockerfile`, `compose*.yaml`, `scripts/`, `tests/container/` | `tests/container/run.sh` | A12, A15 | amd64; một instance |

## Kết quả lần chạy cuối
| Lệnh | Kết quả |
|---|---|
| `pnpm lint` | pass |
| `pnpm typecheck` | pass |
| `pnpm test:unit` | 70/70 |
| `pnpm test:integration` | 66/66 |
| `pnpm build` | pass (cảnh báo JS web > 500 kB) |
| `pnpm exec playwright test --trace off` | 8/8 |
| `pnpm audit --prod` | không có lỗ hổng đã biết |
| `pnpm audit` | 1 moderate: `esbuild` cũ qua `drizzle-kit` (chỉ dev, không nằm trong image) |
| `docker build -t mailgateway-mcp:1.0.0 .` | pass, 328 MB |
| `tests/container/run.sh` | tất cả pass: smoke, MCP qua reverse proxy TLS, hardening, restart, backup/restore, backup khóa, xoay master key, không lộ secret trong log/DB, từ chối khởi động thiếu khóa |
| `tests/container/codex.ts` (image cuối) | Codex thấy 10 tool; `list_accounts`, `search_emails`, `read_email` pass; flags không đổi |
| MCP Inspector CLI (image trước khi thêm metrics) | tools/list, `list_accounts`, `search_emails` pass; key sai bị từ chối |
| `docker compose -f compose.truenas.yaml config` | hợp lệ |

## Ma trận acceptance
| ID | Trạng thái | Bằng chứng / ghi chú |
|---|---|---|
| A01 | PASS | E2E, `auth.test.ts` |
| A02 | PASS | E2E, integration |
| A03 | PASS | `security.test.ts`, "tenant isolation" |
| A04 | PASS | integration "key lifecycle" |
| A05 | PASS | Inspector; Codex qua `app-server`. Phiên Codex có model: **NOT RUN** (chưa đăng nhập) |
| A06 | PASS | snapshot flags/UID trước-sau |
| A07 | PASS | `mcp.test.ts` |
| A08 | PASS | unit + integration; xử lý trong bộ nhớ, không tạo temp file |
| A09 | PASS | integration TLS/SSRF |
| A10 | PASS | unit, integration, container |
| A11 | MỘT PHẦN | có test rate/concurrency/timeout/hủy; chưa có load test |
| A12 | PASS | container; rollback ghi trong `docs/operations.md` |
| A13 | MỘT PHẦN | NPM + HTTPS thật: smoke pass, không publish port; còn Force SSL và gọi MCP bằng key hợp lệ |
| A14 | PASS | Playwright (mobile 360px, copy, token một lần); chưa rà hết mọi trạng thái loading/empty/error, chưa audit WCAG |
| A15 | PASS | không có SMTP/LLM/dịch vụ trả phí; `nodemailer` chỉ là phụ thuộc gián tiếp của `mailparser` |

Theo SPEC §18, **chưa nghiệm thu đầy đủ và chưa thể coi là production-ready** (A11 một phần, A13 một phần, CI chưa chạy trên GitHub).

## Triển khai VPS (2026-12-13, theo yêu cầu chủ dự án)
- Thư mục `/root/docker_app/mailgateway` (compose, `.env`, `data/`, `secrets/`, `admin-password.txt`), image `mailgateway-mcp:1.0.0`, mạng `nginx_proxy_manage_default`, không publish port.
- Kiểm tra từ container NPM: `/health/ready` 200, `/` 200, API không session 401, `/mcp` không key 401, đăng nhập admin 200. RAM khoảng 77 MiB.
- Tên miền: `mcpmail.huylab.io.vn` (chủ dự án cung cấp).
- DNS và Proxy Host do chủ dự án tạo. `scripts/smoke.sh https://mcpmail.huylab.io.vn` chạy từ chính VPS: 10/10 pass; chứng chỉ Let's Encrypt hạn 2027-03-13.
- Còn lại: Force SSL đang tắt (`http://` trả 200); chưa kiểm tra MCP với key hợp lệ qua NPM; chưa kiểm tra từ mạng ngoài; allowlist IMAP, cron backup.

## OAuth, bản 1.1.0 (2026-12-13, theo yêu cầu chủ dự án)
- File: `modules/oauth/`, `migrations/0001_oauth.sql`, `features/oauth/authorize.tsx`, `tests/integration/oauth.test.ts`; ADR 0005.
- unit 70/70, integration 77/77, E2E 9/9, `pnpm audit --prod` sạch, `tests/container/run.sh mailgateway-mcp:1.1.0` pass.
- Đã nâng cấp bản chạy trên VPS sau khi backup (`data/backups/mailgateway-20261213T064510961Z.sqlite`); image 1.0.0 còn giữ. Smoke qua HTTPS 10/10, discovery và 401 đúng, Force SSL đã bật.
- **Chưa** xác nhận đăng nhập bằng Claude app thật. Inspector và Codex không chạy lại trên 1.1.0.

## Rà soát và bản 1.2.0 (2026-12-13)
- Sửa: cấp quyền OAuth lại thu hồi quyền cũ trước khi tạo quyền mới.
- Thêm: gợi ý host được phép (`GET /imap-policy`), `mgw reset-link`, backup tự động.
- unit 70/70, integration 80/80, E2E 9/9, container test (image 1.2.0) pass, `pnpm audit --prod` sạch.
- Đã nâng cấp bản đang chạy lên 1.2.0 ngày 2026-12-13 (chủ dự án đồng ý): backup database trước, `scripts/smoke.sh https://mcpmail.huylab.io.vn` 10/10 PASS, container healthy, `BACKUP_EVERY_HOURS=24`, `BACKUP_KEEP=14`. Rollback: image `mailgateway-mcp:1.1.0` và `compose.yaml.1.1.0`. Chưa quan sát được lần backup tự động đầu tiên (vừa có bản backup tay).

## Giao diện 1.3.0 (2026-12-13, theo yêu cầu chủ dự án)
- Trang giới thiệu công khai ở `/` (`features/landing/`), font Be Vietnam Pro tự lưu vì CSP chỉ cho `'self'`.
- Lưu hộp mail xong chuyển thẳng tới `/connect`: chọn hộp mail, chọn Claude app / Claude Code / Codex, tạo token một nút, một lệnh cài, tự báo khi client kết nối. Tổng quan gợi ý bước tiếp theo.
- Sửa lệnh bash cũ dùng `read -rsp` (sai trên zsh).
- lint, typecheck, unit 73/73, integration 80/80, E2E 11/11, build pass, container test image 1.3.0 pass. Đã thử `codex mcp add` (0.177.3) và `claude mcp add` (2.1.346) với thư mục cấu hình tạm.
- **Chưa** thử lệnh trên zsh và PowerShell thật.
- Đã triển khai 1.3.0 ngày 2026-12-13 (chủ dự án đồng ý): backup trước, smoke HTTPS 10/10, container healthy. Rollback: image `mailgateway-mcp:1.2.0` và `compose.yaml.1.2.0`.

## Bản 1.4.0: MCP tool nhanh hơn, mục Giá, deploy tự động (2026-12-13)
- MCP: thêm `search_all_accounts`, `email_stats`, `preview_emails`, `extract_from_email` (tổng 14 tool, không thêm scope); `search_emails`/`list_emails` thêm `detail`, `sort`, bộ lọc `cc, from_any, larger_than, smaller_than, flagged, answered, attachment_name, accent_insensitive`.
- Deploy: `.github/workflows/deploy.yml` + `scripts/deploy.sh` (backup, đổi image, smoke test, rollback). `tests/deploy/run.sh` 15/15 với docker giả. **Chưa** chạy trên GitHub, chưa lint workflow bằng actionlint.
- lint, typecheck, unit 78/78, integration 91/91, E2E 11/11, container test image 1.4.0.
- Đã triển khai tay 1.4.0 ngày 2026-12-13 (chủ dự án đồng ý): backup trước, smoke HTTPS 10/10, container healthy. Rollback: image `mailgateway-mcp:1.3.0` và `compose.yaml.1.3.0`. Chưa gọi tool mới trên hộp mail thật.

Đo trên 300 thư fixture (`tests/eval/mcp-efficiency.ts`, một lần chạy, ký tự là độ dài JSON kết quả):

| Tác vụ | Cũ: lượt gọi / ký tự / ms | Mới: lượt gọi / ký tự / ms |
|---|---|---|
| Liệt kê 50 hóa đơn | 1 / 21341 / 159 | 1 / 14712 / 50 |
| Ai gửi nhiều nhất (300 thư) | 3 / 126706 / 176 | 1 / 896 / 114 |
| Lướt 20 thư mới nhất | 3 / 51810 / 186 | 2 / 15259 / 95 |
| Số tiền của 10 hóa đơn | 2 / 26602 / 94 | 11 / 6741 / 170 |
| Tìm "hoa don" không dấu | 1 / 346 / 16 (0 thư) | 1 / 14629 / 116 (50 thư) |

Lấy số tiền tốn nhiều lượt gọi hơn vì `extract_from_email` nhận một thư mỗi lần; nếu cần, cho nhận nhiều `ref`.

## Deploy tự động và bản 1.5.0 (2026-12-13, theo yêu cầu chủ dự án)
- Deploy tự động chạy được từ commit `a32a58f`: CI, quét image, publish GHCR, SSH vào VPS. Hai lần đầu lỗi `denied` khi kéo image: package private, rồi một đăng nhập `ghcr.io` cũ trên VPS. `deploy.sh` nay thử lại không kèm đăng nhập (test deploy 17/17).
- Gọn giao diện, giữ tính năng: menu còn Kết nối AI, Hộp mail, Nhật ký, Quản trị; tạo/xoay/thu hồi token chỉ ở trang Kết nối AI; Quản trị một trang ba tab. Địa chỉ cũ `/dashboard`, `/mcp-keys*` chuyển về `/connect`.
- Mã: MCP handler tách sang `mcp/handlers.ts`, phân quyền vẫn ở `ToolService`; `modules/system` đổi thành `modules/admin`. Bỏ trường `bash`/`powershell` trong cấu hình trả về (thay đổi API REST).
- Repo: README tiếng Anh và tiếng Việt kèm ảnh từ server test; `license: AGPL-3.0-only`; bỏ `image.yml` (deploy.yml thêm tag phiên bản).
- **Khác SPEC §tài liệu:** bảy file `codex-connect`, `claude-connect`, `deploy-*`, `backup-restore`, `troubleshooting` gộp thành `docs/connect.md`, `docs/deploy.md`, `docs/operations.md` (chủ dự án duyệt trong kế hoạch 1.5.0); SPEC.md giữ nguyên.
- Kiểm thử local: lint, typecheck, unit 78/78, integration 91/91, E2E 11/11, `pnpm audit --prod` sạch, test container 1.5.0 ALL PASSED.

## Lỗi phát hiện khi kiểm thử và đã sửa
- `apps/server/package.json` mất hầu hết runtime dependencies; máy local vẫn pass nhờ `node_modules` cũ, `docker build` phát hiện.
- Charset us-ascii từ Dovecot làm hỏng tiếng Việt.
- STATUS trên folder không tồn tại trả sai mã lỗi.
- `compose.yaml` thiếu biến xoay master key.

## Blocker và việc còn lại
1. CI: lần đầu lệnh tạo workflow bị auto mode chặn (lý do "Undermining Oversight"); sau khi chủ dự án đồng ý, `ci.yml` và `image.yml` (đã bỏ ở 1.5.0) đã được tạo. YAML hợp lệ; chuỗi lệnh của job `checks` (trừ cài trình duyệt) pass trên bản sao sạch: unit 70/70, integration 66/66, E2E 8/8. Đã chạy trên GitHub ngày 2026-12-13 (xem mục 1.5.0); chưa lint bằng `actionlint`.
2. A13, TrueNAS, nhà cung cấp email thật: cần operator cấp môi trường và tài khoản test (qua secret store, không dán vào chat).
3. Phiên Codex có model; load test.
4. Chưa làm: tài liệu OpenAPI, bản arm64, egress firewall (operator).
