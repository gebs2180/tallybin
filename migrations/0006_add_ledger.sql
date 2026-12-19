CREATE TABLE `card` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`label` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `card_user_id_idx` ON `card` (`user_id`);--> statement-breakpoint
CREATE TABLE `client` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`label` text NOT NULL,
	`project` text DEFAULT '' NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `client_user_id_idx` ON `client` (`user_id`);--> statement-breakpoint
CREATE TABLE `client_purchase` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`client_id` text NOT NULL,
	`item` text NOT NULL,
	`store` text DEFAULT '' NOT NULL,
	`cost_cents` integer NOT NULL,
	`card_id` text,
	`bought_on` text NOT NULL,
	`status` text DEFAULT 'undecided' NOT NULL,
	`return_by` text,
	`returned_on` text,
	`invoiced_on` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `client`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`card_id`) REFERENCES `card`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `client_purchase_user_id_client_id_idx` ON `client_purchase` (`user_id`,`client_id`);--> statement-breakpoint
CREATE INDEX `client_purchase_user_id_status_idx` ON `client_purchase` (`user_id`,`status`);--> statement-breakpoint
CREATE INDEX `client_purchase_card_id_idx` ON `client_purchase` (`card_id`);