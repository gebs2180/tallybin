CREATE TABLE `feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `feedback_user_id_created_at_idx` ON `feedback` (`user_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `card` ADD `sample` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `client` ADD `sample` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `client_purchase` ADD `sample` integer DEFAULT false NOT NULL;