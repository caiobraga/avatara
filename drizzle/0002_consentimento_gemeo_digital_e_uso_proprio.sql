CREATE TABLE `creator_consents` (
	`id` text PRIMARY KEY NOT NULL,
	`creator_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`code` text NOT NULL,
	`full_name` text NOT NULL,
	`terms_version` text NOT NULL,
	`status` text DEFAULT 'waiting' NOT NULL,
	`status_reason` text,
	`expires_at` text NOT NULL,
	`video_key` text,
	`frame_key` text,
	`transcript` text,
	`ip_hash` text,
	`user_agent` text,
	`submitted_at` text,
	`revoked_at` text,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	FOREIGN KEY (`creator_id`) REFERENCES `creators`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `creator_consents_token_unique` ON `creator_consents` (`token_hash`);--> statement-breakpoint
CREATE INDEX `creator_consents_creator_idx` ON `creator_consents` (`creator_id`);--> statement-breakpoint
ALTER TABLE `creators` ADD `twin_status` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `twin_group_id` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `twin_look_id` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `twin_voice_id` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `twin_error` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `twin_consent_url` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `twin_consent_expires_at` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `consent_status` text DEFAULT 'accepted' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `self_use` integer DEFAULT false NOT NULL;