CREATE TABLE `chat_conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`creator_id` text NOT NULL,
	`visitor_id` text NOT NULL,
	`message_count` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	FOREIGN KEY (`creator_id`) REFERENCES `creators`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `chat_conv_creator_idx` ON `chat_conversations` (`creator_id`);--> statement-breakpoint
CREATE TABLE `chat_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`product_id` text,
	`input_tokens` integer,
	`output_tokens` integer,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `chat_conversations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `chat_msg_conv_idx` ON `chat_messages` (`conversation_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `creators` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`handle` text NOT NULL,
	`bio` text NOT NULL,
	`niches` text NOT NULL,
	`voice_style` text NOT NULL,
	`greeting` text,
	`image_url` text NOT NULL,
	`preview_video_url` text,
	`live_avatar` text,
	`heygen_avatar_id` text,
	`heygen_voice_id` text,
	`anam_avatar_id` text,
	`anam_voice_id` text,
	`price_cents` integer NOT NULL,
	`blocked_categories` text DEFAULT '[]' NOT NULL,
	`auto_approve` integer DEFAULT false NOT NULL,
	`license_active` integer DEFAULT true NOT NULL,
	`consent_at` text NOT NULL,
	`consent_version` text NOT NULL,
	`demo` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `creators_handle_unique` ON `creators` (`handle`);--> statement-breakpoint
CREATE TABLE `orders` (
	`id` text PRIMARY KEY NOT NULL,
	`creator_id` text NOT NULL,
	`seller_name` text NOT NULL,
	`seller_email` text NOT NULL,
	`marketplace` text NOT NULL,
	`product_name` text NOT NULL,
	`product_url` text,
	`product_price_cents` integer,
	`product_details` text NOT NULL,
	`script` text,
	`status` text NOT NULL,
	`status_reason` text,
	`amount_cents` integer NOT NULL,
	`platform_fee_cents` integer NOT NULL,
	`creator_share_cents` integer NOT NULL,
	`pix_id` text,
	`pix_br_code` text,
	`pix_qr_image` text,
	`pix_expires_at` text,
	`pix_attempts` integer DEFAULT 0 NOT NULL,
	`dev_mode` integer,
	`paid_at` text,
	`approved_at` text,
	`heygen_video_id` text,
	`video_attempts` integer DEFAULT 0 NOT NULL,
	`video_url` text,
	`thumbnail_url` text,
	`last_synced_at` text,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	FOREIGN KEY (`creator_id`) REFERENCES `creators`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `orders_creator_idx` ON `orders` (`creator_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `orders_pix_unique` ON `orders` (`pix_id`);--> statement-breakpoint
CREATE INDEX `orders_video_idx` ON `orders` (`heygen_video_id`);--> statement-breakpoint
CREATE TABLE `products` (
	`id` text PRIMARY KEY NOT NULL,
	`creator_id` text NOT NULL,
	`name` text NOT NULL,
	`price_cents` integer NOT NULL,
	`marketplace` text NOT NULL,
	`url` text,
	`details` text NOT NULL,
	`emoji` text DEFAULT '🛍️' NOT NULL,
	`seller_name` text NOT NULL,
	`order_id` text,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	FOREIGN KEY (`creator_id`) REFERENCES `creators`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `products_creator_idx` ON `products` (`creator_id`);--> statement-breakpoint
CREATE TABLE `usage` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer DEFAULT 0 NOT NULL
);
