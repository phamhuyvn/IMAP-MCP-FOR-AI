# ADR 0004: SQLite và backup

- SQLite (WAL, foreign_keys, busy_timeout, secure_delete) + Drizzle; một instance.
- Backup bằng online backup API, kèm checksum và `integrity_check`; không copy file đang chạy.
- Khóa backup riêng, mã hóa scrypt + AES-256-GCM.
- Migration tiến một chiều; rollback bằng backup.
