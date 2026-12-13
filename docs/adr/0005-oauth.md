# ADR 0005: OAuth cho connector của Claude

- Yêu cầu: chủ dự án muốn dùng Claude app (đưa mục Phase 2 lên). API key tĩnh giữ nguyên cho Codex.
- Quyết định: authorization server tối thiểu trong app theo RFC 6749/7636/7591/7009/8414/9207/9728: client công khai, PKCE S256, DCR, refresh xoay vòng. Không CIMD (tránh fetch URL ra ngoài).
- Grant là một dòng `mcp_keys` nên dùng chung kiểm tra owner, scope, quota, khóa user, thu hồi.
- Không dùng thư viện AS (oidc-provider): kéo theo Koa và một lớp lưu trữ riêng cho phạm vi nhỏ này. Đánh đổi: phải tự bảo trì, chưa qua chứng nhận OpenID.
- Chống client giả: redirect chỉ tới `OAUTH_REDIRECT_HOSTS` hoặc loopback.
