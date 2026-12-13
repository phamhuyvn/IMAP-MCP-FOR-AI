# Backup và restore

Cần **hai** thứ, cất ở hai nơi: database (mật khẩu IMAP đã mã hóa) và khóa trong `secrets/`. Mất `master_key` thì không giải mã được mật khẩu IMAP.

## Database
App tự backup khi bản mới nhất cũ hơn `BACKUP_EVERY_HOURS` (compose mặc định 24 giờ, 0 để tắt), giữ `BACKUP_KEEP` bản trong `data/backups`. Bản sao nằm cùng ổ đĩa và **không** gồm khóa: vẫn cần chép ra ngoài máy.

```bash
scripts/backup.sh                     # ./data/backups/mailgateway-<thời gian>.sqlite + .sha256, giữ 14 bản
scripts/restore.sh mailgateway-<thời gian>.sqlite
```
Backup dùng SQLite online backup (kèm WAL). Restore dừng service, giữ DB cũ thành `.pre-restore`, rồi khởi động lại. Key đã revoke **sau** thời điểm backup sẽ sống lại: kiểm tra và revoke lại. Lên lịch bằng cron của host và chép bản sao ra ngoài máy.

## Khóa (mã hóa bằng passphrase ≥ 16 ký tự)
```bash
install -d -o 10001 -g 10001 -m 0700 secret-backup
# passphrase nằm trong file chỉ UID 10001 đọc được
docker compose run --rm --no-deps -v "$PWD/secret-backup:/out" -v "$PWD/passphrase:/passphrase:ro" \
  mailgateway mgw backup-secrets /out/secrets.bin --passphrase-file /passphrase
```
Khôi phục: `mgw restore-secrets /out/secrets.bin /restored --passphrase-file /passphrase` với `/restored` là thư mục mount ghi được.

## Xoay master key
1. `openssl rand -out secrets/master_key_v2 32 && chown 10001:10001 secrets/master_key_v2 && chmod 0400 secrets/master_key_v2`
2. Trong `.env`: `MASTER_KEY_FILE=/run/secrets/master_key_v2`, `MASTER_KEY_VERSION=2`, `MASTER_KEY_OLD_FILES=1:/run/secrets/master_key`
3. `docker compose run --rm --no-deps mailgateway mgw reencrypt && docker compose up -d --wait`
4. Giữ khóa cũ chừng nào còn backup cũ cần đọc.

Thay `cursor_key` chỉ làm mất hiệu lực cursor và CSRF token hiện tại.

## Migration và rollback
Migration áp dụng tự động khi khởi động, không có down migration. Rollback = image cũ + backup chụp trước khi nâng cấp.

## Lưu giữ
Xóa account/user loại credential khỏi DB đang chạy, nhưng vẫn còn trong backup cho đến khi backup hết hạn.
