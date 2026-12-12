CREATE TABLE `mercado_livre_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`user_id` text NOT NULL,
	`nickname` text NOT NULL,
	`site_id` text,
	`access_token` text NOT NULL,
	`access_token_expires_at` text NOT NULL,
	`refresh_token` text NOT NULL,
	`refresh_token_expires_at` text NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mercado_livre_conn_order_unique` ON `mercado_livre_connections` (`order_id`);