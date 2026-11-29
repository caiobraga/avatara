ALTER TABLE `creators` ADD `twin_status` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `twin_group_id` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `twin_look_id` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `twin_voice_id` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `twin_error` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `twin_consent_url` text;--> statement-breakpoint
ALTER TABLE `creators` ADD `twin_consent_expires_at` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `self_use` integer DEFAULT false NOT NULL;