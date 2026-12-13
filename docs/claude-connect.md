# Kết nối Claude app (OAuth)

1. Thêm hộp thư trên web MailGateway trước.
2. Claude: **Settings → Connectors → Add custom connector**, URL `https://<tên-miền>/mcp`.
3. Xác thực: **Đăng nhập ngay**. Ứng dụng khách OAuth: **Đăng ký tự động** (server không hỗ trợ CIMD).
4. Trình duyệt mở MailGateway: đăng nhập, chọn hộp thư, quyền, hạn dùng, bấm **Đồng ý**.

Mỗi lần cấp quyền là một mục "OAuth" trong **MCP Key**; bấm thu hồi để ngắt. Access token sống 1 giờ, refresh token xoay vòng tới hết hạn đã chọn. Chỉ bấm Đồng ý khi chính bạn vừa bắt đầu kết nối.

Claude Code có thể dùng cùng URL (`claude mcp add --transport http mailgateway https://<tên-miền>/mcp`, rồi `/mcp` để đăng nhập) — chưa kiểm thử. Trang **Kết nối** trên web còn có lệnh cài Claude Code bằng token (`claude mcp add --header …`).
