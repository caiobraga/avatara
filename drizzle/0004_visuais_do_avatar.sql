CREATE TABLE `creator_outfits` (
	`id` text PRIMARY KEY NOT NULL,
	`creator_id` text NOT NULL,
	`name` text NOT NULL,
	`anam_avatar_id` text NOT NULL,
	`image_url` text NOT NULL,
	`preview_video_url` text,
	`frame_key` text,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	FOREIGN KEY (`creator_id`) REFERENCES `creators`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `creator_outfits_creator_idx` ON `creator_outfits` (`creator_id`);