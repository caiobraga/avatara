CREATE TABLE `account_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `account_sessions_account_idx` ON `account_sessions` (`account_id`);--> statement-breakpoint
CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`password_hash` text NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`updated_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_email_unique` ON `accounts` (`email`);--> statement-breakpoint
CREATE TABLE `companies` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`document` text,
	`contact_email` text,
	`contact_phone` text,
	`default_marketplace` text,
	`logo_url` text,
	`access_version` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`updated_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `company_products` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`name` text NOT NULL,
	`details` text NOT NULL,
	`price_cents` integer,
	`url` text,
	`marketplace` text NOT NULL,
	`image_key` text,
	`archived` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`updated_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `company_products_company_idx` ON `company_products` (`company_id`);--> statement-breakpoint
CREATE TABLE `tiktok_shop_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`open_id` text NOT NULL,
	`seller_name` text NOT NULL,
	`region` text,
	`shop_name` text,
	`shop_cipher` text,
	`access_token` text NOT NULL,
	`access_token_expires_at` text NOT NULL,
	`refresh_token` text NOT NULL,
	`refresh_token_expires_at` text NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tiktok_shop_conn_order_unique` ON `tiktok_shop_connections` (`order_id`);--> statement-breakpoint
ALTER TABLE `creator_consents` ADD `purpose` text DEFAULT 'license' NOT NULL;--> statement-breakpoint
ALTER TABLE `creators` ADD `account_id` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `body_photo_key` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `license_minute_cents` integer DEFAULT 500 NOT NULL;--> statement-breakpoint
ALTER TABLE `creators` ADD `avatar_providers` text DEFAULT '["anam"]' NOT NULL;--> statement-breakpoint
CREATE INDEX `creators_account_idx` ON `creators` (`account_id`);--> statement-breakpoint
ALTER TABLE `orders` ADD `kind` text DEFAULT 'video' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `billed_minutes` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `free_minutes` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `live_used_seconds` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `live_tick_at` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `live_session_label` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `live_session_started_at` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `live_session_reserved_seconds` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `format` text DEFAULT 'head' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `provider` text DEFAULT 'anam' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `company_id` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `product_image_key` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `scene_job_id` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `scene_image_url` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `render_job_id` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `render_source_key` text;--> statement-breakpoint
CREATE INDEX `orders_company_idx` ON `orders` (`company_id`);--> statement-breakpoint
ALTER TABLE `products` ADD `image_key` text;