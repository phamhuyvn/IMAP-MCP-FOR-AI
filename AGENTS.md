# AGENTS.md — MailGateway MCP

- Đọc `SPEC.md` trước khi sửa code. Bản v2.0 là nguồn yêu cầu chính; không thêm SMTP/mailbox write/LLM backend.
- Kiến trúc pnpm workspace, TypeScript strict, feature-first modular monolith. Giữ contracts typed/validated; không duplicate auth policy; khóa dependencies.
- Mọi IMAP operation read-only, lock + PEEK + UID/UIDVALIDITY. Không raw IMAP command interface. Không làm thay đổi Seen hoặc mailbox.
- Mọi REST/MCP resource access kiểm tra principal, owner và scope phía server. Admin không có API đọc mail/credentials người khác. Không tin account/user ID từ client. Kiểm tra TLS và outbound SSRF/rebinding, fail closed.
- Mật khẩu Web hash Argon2id; IMAP credential AES-256-GCM; API key chỉ hash, raw chỉ một lần. Không commit/log secret, email content hay test mail thật. Email/attachments untrusted; không execute/fetch URL.
- Giới hạn CPU, memory, response, search, parser, timeout; cleanup resource trong finally; không sync mailbox toàn bộ.
- Chạy lint/typecheck/unit/integration/E2E/build theo milestone. Chỉ mock trong test; không fake pass. Cập nhật PLAN.md/PROGRESS.md với evidence và blocker.
- Không deploy production, push remote, thay DNS/NPM hoặc dùng credential thật nếu chưa có quyền. Báo cáo trung thực phần chưa kiểm thử.
- Tài liệu và báo cáo tiếng Việt; code identifiers tiếng Anh. Không sửa file người dùng ngoài scope.
