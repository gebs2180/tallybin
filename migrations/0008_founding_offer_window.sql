CREATE TABLE `founding_offer` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`first_shown_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `founding_offer_user_id_unique` ON `founding_offer` (`user_id`);