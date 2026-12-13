CREATE TABLE `account_folders` (
	`account_id` text NOT NULL,
	`folder_path` text NOT NULL,
	PRIMARY KEY(`account_id`, `folder_path`),
	FOREIGN KEY (`account_id`) REFERENCES `imap_accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_user_id` text,
	`key_id` text,
	`event` text NOT NULL,
	`account_id` text,
	`status` text NOT NULL,
	`error_code` text,
	`duration_ms` integer,
	`bytes_returned` integer,
	`request_id` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_actor_time` ON `audit_logs` (`actor_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_time` ON `audit_logs` (`created_at`);--> statement-breakpoint
CREATE TABLE `imap_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`display_name` text NOT NULL,
	`host` text NOT NULL,
	`port` integer NOT NULL,
	`tls_mode` text NOT NULL,
	`username` text NOT NULL,
	`password_ciphertext` blob NOT NULL,
	`nonce` blob NOT NULL,
	`auth_tag` blob NOT NULL,
	`key_version` integer NOT NULL,
	`revision` integer NOT NULL,
	`enabled` integer NOT NULL,
	`allow_all_folders` integer NOT NULL,
	`last_test_status` text,
	`last_test_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `imap_accounts_owner` ON `imap_accounts` (`owner_user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `imap_accounts_id_owner` ON `imap_accounts` (`id`,`owner_user_id`);--> statement-breakpoint
CREATE TABLE `invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`intended_username` text NOT NULL,
	`role` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text,
	`created_by` text,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_token_hash_unique` ON `invitations` (`token_hash`);--> statement-breakpoint
CREATE TABLE `mcp_key_accounts` (
	`key_id` text NOT NULL,
	`account_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	PRIMARY KEY(`key_id`, `account_id`),
	FOREIGN KEY (`key_id`,`owner_user_id`) REFERENCES `mcp_keys`(`id`,`owner_user_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`,`owner_user_id`) REFERENCES `imap_accounts`(`id`,`owner_user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `mcp_key_scopes` (
	`key_id` text NOT NULL,
	`scope` text NOT NULL,
	PRIMARY KEY(`key_id`, `scope`),
	FOREIGN KEY (`key_id`) REFERENCES `mcp_keys`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `mcp_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`name` text NOT NULL,
	`prefix` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` text NOT NULL,
	`revoked_at` text,
	`last_used_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_keys_prefix_unique` ON `mcp_keys` (`prefix`);--> statement-breakpoint
CREATE INDEX `mcp_keys_owner` ON `mcp_keys` (`owner_user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_keys_id_owner` ON `mcp_keys` (`id`,`owner_user_id`);--> statement-breakpoint
CREATE TABLE `password_resets` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`revoke_keys` integer NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `password_resets_token_hash_unique` ON `password_resets` (`token_hash`);--> statement-breakpoint
CREATE INDEX `password_resets_user` ON `password_resets` (`user_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id_hash` text PRIMARY KEY NOT NULL,
	`public_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`last_seen_at` text NOT NULL,
	`expires_at` text NOT NULL,
	`revoked_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_public_id_unique` ON `sessions` (`public_id`);--> statement-breakpoint
CREATE INDEX `sessions_user` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_expiry` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `system_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_by` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`username_normalized` text NOT NULL,
	`display_name` text NOT NULL,
	`password_hash` text NOT NULL,
	`role` text NOT NULL,
	`status` text NOT NULL,
	`quota_accounts` integer,
	`quota_keys` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_normalized_unique` ON `users` (`username_normalized`);