# ADR 0001: MCP SDK và transport

- Quyết định: `@modelcontextprotocol/server` 2.5.0 + `/node`, `createMcpHandler`, legacy `stateless`.
- Lý do: không tự viết JSON-RPC; không session nên mọi request xác thực lại, revoke có hiệu lực ngay; phục vụ cả revision 2026-07-28 và client 2025.
- Hệ quả: không có push từ server; GET trả 405; lỗi validate input theo định dạng SDK.
