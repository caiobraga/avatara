ALTER TABLE `orders` ADD `checkout_id` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `checkout_url` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `checkout_amount_cents` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `orders_checkout_unique` ON `orders` (`checkout_id`);