# ADR 0002: Mã hóa và băm

- Mật khẩu web: Argon2id (`@node-rs/argon2`).
- Mật khẩu IMAP: AES-256-GCM, nonce 96 bit ngẫu nhiên, AAD = owner, account, key version; keyring có version để xoay khóa.
- Key MCP, session, token mời/reset: ngẫu nhiên 32 byte, chỉ lưu SHA-256 (entropy cao nên không cần băm chậm).
- Cursor mã hóa và CSRF token dùng khóa riêng `cursor_key`.
- Hệ quả: không mã hóa đầu-cuối; operator có master key đọc được.
