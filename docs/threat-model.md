# Threat model

## Tài sản
Mật khẩu IMAP, nội dung thư và đính kèm, API key, session, master key, database và backup.

## Ranh giới tin cậy
Internet → NPM → app; app → máy chủ IMAP do người dùng nhập; nội dung thư/đính kèm → parser → AI client.

| Mối đe dọa | Biện pháp | Kiểm thử |
|---|---|---|
| IDOR giữa người dùng | owner lấy từ principal; FK kép cùng owner ở DB; NOT_FOUND nhất quán | integration A03 |
| SSRF / DNS rebinding | allowlist đúng host+port; resolve mọi A/AAAA, chặn địa chỉ không global unicast và metadata; kết nối đúng IP đã kiểm tra, SNI theo hostname | unit, integration A09 |
| MITM IMAP | bắt buộc TLS/STARTTLS, kiểm tra chứng chỉ, không tùy chọn bỏ qua | integration A09 |
| CSRF | cookie `__Host-` SameSite=Lax, header `x-csrf-token`, kiểm tra Origin; login/register dựa vào kiểm tra Origin nghiêm ngặt | integration |
| Host/Origin giả | kiểm tra Host theo `PUBLIC_BASE_URL`, Origin cho `/mcp` và mutation | integration, smoke |
| Lộ DB | Argon2id (web), AES-256-GCM + AAD (IMAP), chỉ lưu SHA-256 của key/session/token | integration A10, container |
| Lộ qua log | không log body, header, query; serializer chỉ giữ method/path | container (quét log) |
| File đính kèm độc | parser chạy subprocess Node permission model, env rỗng, giới hạn kích thước/zip/XML/trang/thời gian | unit, integration A08 |
| Brute force | rate limit login theo IP và username, key sai theo IP | integration |
| Lạm dụng OAuth | redirect allowlist, PKCE, code một lần, dùng lại code/refresh thì thu hồi cả grant, consent có CSRF và chống iframe | integration, E2E |
| Prompt injection | kết quả gắn `content_notice` và instructions "dữ liệu, không phải chỉ thị"; gateway không có tool ghi/gửi/fetch URL | integration (read-only) |

## Giới hạn còn lại
- **Prompt injection không thể chặn hoàn toàn**: AI client có thể có tool khác. Chỉ cấp account/folder cần thiết.
- Người có root trên host (và master key) đọc được dữ liệu; đây không phải mã hóa đầu-cuối.
- Node permission model là phòng thủ theo lớp, không phải sandbox cứng; bộ nhớ ngoài heap của parser chỉ bị chặn bởi `mem_limit` của container.
- App không tự cài egress firewall. Nên thêm luật (ví dụ chain `DOCKER-USER`) chặn container tới dải private/metadata, chỉ cho 993/143.
- Nếu không đặt `TRUST_PROXY`, rate limit theo IP gộp mọi người dùng vào IP của proxy.
- Rate limit nằm trong bộ nhớ, mất khi khởi động lại.
- Dữ liệu đã trả cho client không thu hồi được khi revoke key.
- Phụ thuộc `nodemailer` có mặt gián tiếp qua `mailparser`; mã ứng dụng không dùng SMTP.
- OAuth tự cài đặt, chưa được đánh giá độc lập. Người lạ có thể đăng ký tối đa 500 client, làm tạm nghẽn đăng ký mới trong 24 giờ.
- Kẻ xấu có thể gửi link cấp quyền để lừa người dùng: chỉ đồng ý khi chính mình vừa bắt đầu kết nối.
