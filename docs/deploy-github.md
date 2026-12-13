# Tự deploy bằng GitHub Actions

Mỗi commit lên `main`: CI (lint, typecheck, test, E2E, test container) → build, quét lỗ hổng, đẩy image `ghcr.io/<owner>/mailgateway-mcp:sha-<7 ký tự>` → SSH vào VPS chạy `scripts/deploy.sh`. Script backup database, đổi image, chờ healthy, chạy smoke test; lỗi thì quay lại image cũ.

## Cài đặt một lần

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
3. VPS phải kéo được image: đặt package GHCR là public, hoặc `docker login ghcr.io` bằng token chỉ có quyền `read:packages`.

## Cần biết
- Ai push được lên `main` là đổi được mã chạy trên máy chủ, tức đọc được database và khóa mã hóa của gateway. Bật bảo vệ nhánh và xác thực hai lớp cho tài khoản GitHub.
- `deploy.sh` chỉ đổi image. Khi `compose.yaml` hoặc `scripts/` thay đổi, chép tay sang thư mục deploy.
- Rollback tự động chỉ đổi image, không hoàn tác migration database. Bản backup ngay trước đó nằm ở `data/backups/` ([backup-restore.md](backup-restore.md)).
- Deploy tay một commit cũ: `scripts/deploy.sh sha-<commit>`.
- Script giữ ba image gần nhất của gateway.
