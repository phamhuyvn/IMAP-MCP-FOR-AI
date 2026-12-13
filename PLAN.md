# PLAN — MailGateway MCP v2.0

Chỉ tick khi có bằng chứng trong [PROGRESS.md](PROGRESS.md). Mã acceptance theo SPEC §18.

## M0 — Nền tảng
- [x] pnpm workspace, TypeScript strict, ESLint, lockfile, khóa phiên bản
- [x] ADR, kiến trúc, threat model, health endpoint
- [x] CI workflow đã viết (`.github/workflows/ci.yml`)
- [ ] CI chạy xanh trên GitHub — chưa push

## M1 — DB, xác thực web, tenancy
- [x] Schema, migration, bootstrap admin, mời, đăng nhập, reset, CSRF/Origin (A01, A03)

## M2 — Tài khoản IMAP
- [x] API + UI, AES-256-GCM, TLS/STARTTLS, chống SSRF/rebinding, adapter chỉ đọc (A02, A09, A10)

## M3 — MCP
- [x] Streamable HTTP, key/scope, 10 tool, phân trang, connect Codex (A03–A07)

## M4 — Đính kèm, giới hạn, UI
- [x] Parser sandbox, audit, rate limit, hủy request, metrics tổng hợp, UI responsive vi/en (A08, A14)
- [ ] Load test riêng cho A11 (mới có test giới hạn/timeout/hủy)

## M5 — Đóng gói, triển khai
- [x] Dockerfile, compose VPS/TrueNAS, script, backup/restore, xoay khóa (A12)
- [x] Tài liệu triển khai, review A15
- [x] GHCR workflow đã viết (`image.yml`), có SBOM và quét image
- [ ] Chạy thật và publish image — chưa push, chưa tag
- [ ] NPM + HTTPS thật (A13), TrueNAS thật, nhà cung cấp email thật — cần operator

## Phase 2
- [x] OAuth cho MCP (theo yêu cầu chủ dự án) — integration, E2E
- [ ] Xác nhận với Claude app thật

Còn lại: client khác. Không thêm SMTP hay ghi mailbox.
