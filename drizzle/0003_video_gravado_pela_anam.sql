DROP INDEX `orders_video_idx`;--> statement-breakpoint
ALTER TABLE `orders` ADD `recording_started_at` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `recording_token_hash` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `recording_claims` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` DROP COLUMN `heygen_video_id`;--> statement-breakpoint
ALTER TABLE `creators` DROP COLUMN `heygen_avatar_id`;--> statement-breakpoint
ALTER TABLE `creators` DROP COLUMN `heygen_voice_id`;--> statement-breakpoint
ALTER TABLE `creators` DROP COLUMN `twin_status`;--> statement-breakpoint
ALTER TABLE `creators` DROP COLUMN `twin_group_id`;--> statement-breakpoint
ALTER TABLE `creators` DROP COLUMN `twin_look_id`;--> statement-breakpoint
ALTER TABLE `creators` DROP COLUMN `twin_voice_id`;--> statement-breakpoint
ALTER TABLE `creators` DROP COLUMN `twin_error`;--> statement-breakpoint
ALTER TABLE `creators` DROP COLUMN `twin_consent_url`;--> statement-breakpoint
ALTER TABLE `creators` DROP COLUMN `twin_consent_expires_at`;