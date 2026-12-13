# MCP tools

Endpoint `POST <PUBLIC_BASE_URL>/mcp` (Streamable HTTP, stateless), header `Authorization: Bearer <key>`. Phục vụ revision 2026-07-28 và client 2025. Cả 14 tool có `readOnlyHint=true`.

| Tool | Scope | Input | Output chính |
|---|---|---|---|
| `list_accounts` | `accounts:list` | — | `accounts[]` |
| `list_folders` | `folders:read` | `account_id` | `folders[]` |
| `get_folder_status` | `folders:read` | `account_id, folder` | `exists, unseen, uid_validity, uid_next` |
| `list_emails` | `emails:search` | `account_id, folder, limit≤100, sort?, detail?, cursor?` | `items[], next_cursor, truncated` |
| `search_emails` | `emails:search` | `account_id, folders≤10 (mặc định INBOX), filters, limit, sort?, detail?, cursor?` | `items[], next_cursor, coverage, warnings` |
| `search_all_accounts` | `emails:search` | `folders≤5, filters, limit, sort?, detail?` (mặc định compact) | `items[], accounts[] {account_id, next_cursor, error}, complete` |
| `email_stats` | `emails:search` | `account_id, folder, filters` | tổng, chưa đọc, top người gửi/domain, số thư theo ngày, `complete` |
| `preview_emails` | `emails:read` | `refs≤25, max_chars≤500 (mặc định 200)` | `results[] {ref, subject, from, date, preview, error}` |
| `extract_from_email` | `emails:read` | `ref, kinds?` | `matches[] {kind, value, normalized, context}` |
| `read_email` | `emails:read` | `ref, max_chars≤30000` | `body_text, body_format, attachments[], truncated` |
| `read_emails_batch` | `emails:read` | `refs≤10, max_chars_per_email` | `results[] {ref, email, error}` |
| `get_email_thread` | `threads:read` + `emails:read` | `ref, folders?, limit≤50` | `messages[], match_method, confidence, completeness` |
| `list_attachments` | `attachments:read` | `ref` | `attachments[]` |
| `read_attachment` | `attachments:read` | `ref, attachment_id, max_chars≤20000` | `format, extracted_text, warnings` hoặc ảnh |

`ref` = `{account_id, folder, uid_validity, uid}`, dùng nguyên như được trả về. `filters`: `from, to, subject, text, since, before (YYYY-MM-DD), unseen, has_attachments`, `cc, from_any (≤5, khớp một trong số), larger_than, smaller_than (byte), flagged, answered, attachment_name, accent_insensitive`, kết hợp AND.

## Tìm nhanh và tiết kiệm
1. `search_emails` với `detail="compact"` (chỉ `ref, subject, from` đầu tiên, `date, seen, has_attachments, size`).
2. `preview_emails` để lướt nhiều thư, sau đó mới `read_email` thư cần đọc hết.
3. Đếm bằng `email_stats` (tối đa 3.000 thư mới nhất khớp lọc), lấy số tiền/ngày/mã bằng `extract_from_email`.
4. Gõ không dấu: `filters.accent_insensitive=true` so khớp `from/to/subject` tại gateway; `text` vẫn do máy chủ mail so khớp; không dùng chung với `cc`.

`extract_from_email` chạy bằng mẫu cố định (không LLM), không mở link nào, không liệt kê mã OTP; có thể sót hoặc nhận nhầm, hãy đối chiếu `context`. `sort="oldest"` duyệt UID tăng dần.

## Hành vi cần biết
- Thứ tự tìm kiếm: UID giảm dần (hoặc tăng dần với `sort="oldest"`) trong từng folder; trang nhiều folder được sắp theo ngày. Mỗi lần gọi có ngân sách quét; xem `coverage.complete` và `next_cursor`.
- So khớp chữ do máy chủ IMAP thực hiện, kết quả với tiếng Việt có thể khác nhau giữa các nhà cung cấp.
- `since`/`before` so với internal date của máy chủ.
- Cursor được mã hóa, hết hạn sau 15 phút, gắn với key, account, folder và bộ lọc.
- Tổng nội dung một kết quả tối đa 80.000 ký tự. Khi JSON > 16.000 ký tự, khối `text` thay nội dung dài bằng ghi chú; đầy đủ ở `structuredContent`.
- Đính kèm: tối đa 10 MiB. Trích text TXT/CSV/HTML/EML/PDF/DOCX/XLSX; ảnh PNG/JPEG ≤ 1 MiB trả nguyên (không resize); ZIP/executable chỉ metadata; PDF scan không OCR.

## Lỗi
Lỗi nghiệp vụ: `isError: true`, text là JSON `{code, message, retryable, request_id}`. Mã: `VALIDATION_ERROR, UNAUTHORIZED, NOT_FOUND, FORBIDDEN, IMAP_AUTH_FAILED, TLS_FAILED, HOST_BLOCKED, IMAP_TIMEOUT, PROVIDER_UNAVAILABLE, STALE_MESSAGE_REF, MESSAGE_NOT_FOUND, CURSOR_INVALID, SEARCH_TOO_BROAD, ATTACHMENT_TOO_LARGE, UNSUPPORTED_FORMAT, RATE_LIMITED, INTERNAL_ERROR`.

Ngoại lệ: input sai schema bị SDK từ chối bằng thông báo dạng của SDK (không theo cấu trúc trên, không ghi audit).

Giới hạn mặc định: 60 request/phút/key, 4 tool đồng thời/người dùng, 16 toàn hệ thống, deadline 45s.
