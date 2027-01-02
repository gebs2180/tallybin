CREATE TABLE `billing_notice` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`claimed_at` integer,
	`sent_at` integer,
	`promised_until` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `billing_notice_user_id_kind_unique` ON `billing_notice` (`user_id`,`kind`);