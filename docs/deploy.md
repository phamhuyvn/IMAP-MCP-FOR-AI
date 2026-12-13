# Triển khai

[VPS với Nginx Proxy Manager](#vps-với-nginx-proxy-manager) · [TrueNAS SCALE 25.10](#truenas-scale-2510) · [Tự deploy bằng GitHub Actions](#tự-deploy-bằng-github-actions)

## VPS với Nginx Proxy Manager

Đang chạy trên một VPS sau Nginx Proxy Manager với HTTPS; `scripts/smoke.sh` đạt. Các bước compose còn được `tests/container/run.sh` kiểm thử với một nginx thay cho NPM.

### Chuẩn bị
- DNS `A` (và `AAAA` chỉ khi IPv6 thật sự tới được) cho ví dụ `mcp-mail.example.com`.
- Tên mạng Docker của NPM: `docker inspect <container-npm> --format '{{json .NetworkSettings.Networks}}'` → `NPM_NETWORK`.
- Subnet mạng đó: `docker network inspect <mạng> --format '{{(index .IPAM.Config 0).Subnet}}'` → `TRUST_PROXY` (hẹp hơn nữa nếu NPM có IP cố định).
- `ALLOWED_IMAP_HOSTS`: đúng hostname IMAP. Biến này chỉ là giá trị ban đầu; khi admin lưu cài đặt trên web, giá trị trong DB được dùng.

### Cài đặt
```bash
cp .env.example .env && $EDITOR .env      # MAILGATEWAY_IMAGE=ghcr.io/phamhuyvn/mailgateway-mcp:1.5.0
docker compose config -q
sudo scripts/bootstrap.sh <ten-admin>
docker compose ps        # phải là healthy
```
Image public ở `ghcr.io/phamhuyvn/mailgateway-mcp`. Tag theo phiên bản được ghi đè bởi mỗi commit cùng phiên bản; cần cố định thì dùng `sha-<commit>`. Muốn tự build: `docker build -t mailgateway-mcp:1.5.0 .`

### Proxy Host trong NPM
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

### Kiểm tra sau khi bật
```bash
scripts/smoke.sh https://mcp-mail.example.com
```
Sau đó đăng nhập web, thêm tài khoản IMAP thử, tạo key, thử MCP Inspector và Codex; so số thư chưa đọc trước/sau. Đảm bảo port 3000 không mở ra ngoài, firewall chỉ mở 80/443/SSH.

NPM ở máy khác: publish port vào địa chỉ VPN/private (không `0.0.0.0`) và giới hạn nguồn bằng firewall.

### Cập nhật và rollback
`scripts/backup.sh` → đổi tag image trong `.env` → `docker compose up -d --wait` → `scripts/smoke.sh`. Migration chỉ chạy tiến; rollback = đổi lại tag cũ **và** restore backup chụp trước khi nâng cấp.

## TrueNAS SCALE 25.10

**Chưa kiểm thử trên TrueNAS.** Chỉ mới kiểm tra `docker compose -f compose.truenas.yaml config`.

1. Tạo dataset `.../apps/mailgateway/data` và `.../secrets`, chủ sở hữu UID/GID 10001, quyền 0700, không chia sẻ SMB/NFS.
2. Tạo khóa (trong Shell của TrueNAS, với image đã có):
   `docker run --rm -v /mnt/TANK/apps/mailgateway/secrets:/out <image> mgw generate-secrets /out`
3. Image: `ghcr.io/phamhuyvn/mailgateway-mcp:1.5.0` (public), hoặc tự build rồi `docker save`/`docker load`.
4. Sửa mọi dòng `CHANGE` trong `compose.truenas.yaml` (image, URL, TRUST_PROXY, ALLOWED_IMAP_HOSTS, IP publish), thay `TANK`.
5. Apps → Discover Apps → Custom App → Install via YAML.
6. Tạo admin (shell của container): `mgw bootstrap-admin --username <ten>`.
7. Proxy Host trong NPM trỏ tới IP LAN/VPN của NAS port 30120; cấu hình như mục VPS ở trên. Chỉ cho NPM truy cập port này, không expose Internet.
8. Kiểm tra reboot giữ dữ liệu, chạy `scripts/smoke.sh`, thử backup/restore trên dataset test.

Trước khi cập nhật: snapshot dataset sau `mgw backup /data/backups`.

## Tự deploy bằng GitHub Actions

Mỗi commit lên `main`: CI (lint, typecheck, test, E2E, test container) → build, quét lỗ hổng, đẩy image `ghcr.io/<owner>/mailgateway-mcp:sha-<7 ký tự>` → SSH vào VPS chạy `scripts/deploy.sh`. Script backup database, đổi image, chờ healthy, chạy smoke test; lỗi thì quay lại image cũ.

### Cài đặt một lần

Trên VPS (thư mục deploy `/root/docker_app/mailgateway`):

```bash
command cp -f /root/mail/scripts/deploy.sh /root/docker_app/mailgateway/scripts/
echo 'DEPLOY_IMAGE=ghcr.io/<owner>/mailgateway-mcp' >> /root/docker_app/mailgateway/.env
ssh-keygen -t ed25519 -f /root/mgw-deploy-key -N '' -C mgw-deploy
echo "restrict,command=\"/root/docker_app/mailgateway/scripts/deploy.sh\" $(cat /root/mgw-deploy-key.pub)" >> /root/.ssh/authorized_keys
```

`<owner>` viết thường. Khóa này chỉ chạy được `deploy.sh` với tham số dạng `sha-…`; không mở shell, không chuyển tiếp cổng.

Trên GitHub, repo → Settings:

1. **Environments** → tạo `production` (thêm "Required reviewers" nếu muốn duyệt tay trước khi deploy).
2. **Secrets and variables → Actions**:
   - `DEPLOY_HOST`: địa chỉ VPS.
   - `DEPLOY_PORT`: chỉ cần khi SSH không ở cổng 22.
   - `DEPLOY_SSH_KEY`: nội dung `/root/mgw-deploy-key`. Dán xong thì `rm -f /root/mgw-deploy-key`.
   - `DEPLOY_KNOWN_HOSTS`: kết quả `ssh-keyscan -p <cổng> <địa chỉ VPS>`, đối chiếu với `/etc/ssh/ssh_host_*_key.pub`.
3. VPS phải kéo được image: đặt package GHCR là public, hoặc `docker login ghcr.io` bằng token chỉ có quyền `read:packages`. Nếu máy còn một đăng nhập `ghcr.io` cũ khiến registry từ chối, `deploy.sh` thử lại không kèm đăng nhập.

### Cần biết
- Ai push được lên `main` là đổi được mã chạy trên máy chủ, tức đọc được database và khóa mã hóa của gateway. Bật bảo vệ nhánh và xác thực hai lớp cho tài khoản GitHub.
- `deploy.sh` chỉ đổi image. Khi `compose.yaml` hoặc `scripts/` thay đổi, chép tay sang thư mục deploy.
- Rollback tự động chỉ đổi image, không hoàn tác migration database. Bản backup ngay trước đó nằm ở `data/backups/` ([operations.md](operations.md)).
- Deploy tay một commit cũ: `scripts/deploy.sh sha-<commit>`.
- Script giữ ba image gần nhất của gateway.
