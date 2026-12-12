CREATE TABLE `recordings` (
	`id` text PRIMARY KEY NOT NULL,
	`creator_id` text NOT NULL,
	`title` text NOT NULL,
	`video_key` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`duration_seconds` integer,
	`layout` text,
	`edits` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`updated_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	FOREIGN KEY (`creator_id`) REFERENCES `creators`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `recordings_creator_idx` ON `recordings` (`creator_id`);--> statement-breakpoint
ALTER TABLE `orders` ADD `source_video_key` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `source_audio_key` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `source_recording_id` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `source_seconds` integer;