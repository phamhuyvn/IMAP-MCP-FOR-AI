# Triển khai TrueNAS SCALE 25.10

**Chưa kiểm thử trên TrueNAS.** Chỉ mới kiểm tra `docker compose -f compose.truenas.yaml config`.

1. Tạo dataset `.../apps/mailgateway/data` và `.../secrets`, chủ sở hữu UID/GID 10001, quyền 0700, không chia sẻ SMB/NFS.
2. Tạo khóa (trong Shell của TrueNAS, với image đã có):
   `docker run --rm -v /mnt/TANK/apps/mailgateway/secrets:/out <image> mgw generate-secrets /out`
3. Image: chưa có bản publish. Build ở máy khác rồi `docker save`/`docker load`, hoặc đẩy lên registry riêng.
4. Sửa mọi dòng `CHANGE` trong `compose.truenas.yaml` (image, URL, TRUST_PROXY, ALLOWED_IMAP_HOSTS, IP publish), thay `TANK`.
5. Apps → Discover Apps → Custom App → Install via YAML.
6. Tạo admin (shell của container): `mgw bootstrap-admin --username <ten>`.
7. Proxy Host trong NPM trỏ tới IP LAN/VPN của NAS port 30120; cấu hình như [deploy-vps-npm.md](deploy-vps-npm.md). Chỉ cho NPM truy cập port này, không expose Internet.
8. Kiểm tra reboot giữ dữ liệu, chạy `scripts/smoke.sh`, thử backup/restore trên dataset test.

Trước khi cập nhật: snapshot dataset sau `mgw backup /data/backups`.
