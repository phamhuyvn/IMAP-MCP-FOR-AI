# Triển khai VPS với Nginx Proxy Manager

Chưa được chạy trên VPS thật; các bước compose đã kiểm thử bằng `tests/container/run.sh` với một nginx thay cho NPM.

## Chuẩn bị
- DNS `A` (và `AAAA` chỉ khi IPv6 thật sự tới được) cho ví dụ `mcp-mail.example.com`.
- Tên mạng Docker của NPM: `docker inspect <container-npm> --format '{{json .NetworkSettings.Networks}}'` → `NPM_NETWORK`.
- Subnet mạng đó: `docker network inspect <mạng> --format '{{(index .IPAM.Config 0).Subnet}}'` → `TRUST_PROXY` (hẹp hơn nữa nếu NPM có IP cố định).
- `ALLOWED_IMAP_HOSTS`: đúng hostname IMAP. Biến này chỉ là giá trị ban đầu; khi admin lưu cài đặt trên web, giá trị trong DB được dùng.

## Cài đặt
```bash
docker build -t mailgateway-mcp:1.0.0 .
cp .env.example .env && $EDITOR .env
docker compose config -q
sudo scripts/bootstrap.sh <ten-admin>
docker compose ps        # phải là healthy
```
Không có GHCR image nào được publish; hãy build trên máy đích hoặc `docker save | ssh ... docker load`.

## Proxy Host trong NPM
- Domain: `mcp-mail.example.com`; scheme `http`; forward `mailgateway` port `3000`; tắt cache assets; không bật Access List (chồng Basic Auth lên Bearer).
- SSL: Let's Encrypt, Force SSL, HTTP/2.
- Advanced:
```nginx
proxy_buffering off;
proxy_request_buffering off;
proxy_read_timeout 90s;
proxy_send_timeout 90s;
```
NPM phải chuyển nguyên `Host`, `Origin`, `Authorization` và không rewrite `/mcp`. Cloudflare (nếu dùng): không cache `/mcp`, `/api`.

## Kiểm tra sau khi bật
```bash
scripts/smoke.sh https://mcp-mail.example.com
```
Sau đó đăng nhập web, thêm tài khoản IMAP thử, tạo key, thử MCP Inspector và Codex; so số thư chưa đọc trước/sau. Đảm bảo port 3000 không mở ra ngoài, firewall chỉ mở 80/443/SSH.

NPM ở máy khác: publish port vào địa chỉ VPN/private (không `0.0.0.0`) và giới hạn nguồn bằng firewall.

## Cập nhật và rollback
`scripts/backup.sh` → đổi tag image trong `.env` → `docker compose up -d --wait` → `scripts/smoke.sh`. Migration chỉ chạy tiến; rollback = đổi lại tag cũ **và** restore backup chụp trước khi nâng cấp.
