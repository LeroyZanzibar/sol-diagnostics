CREATE TABLE `finding_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`site_id` text NOT NULL,
	`finding_key` text NOT NULL,
	`parent_id` text,
	`body` text,
	`author` text NOT NULL,
	`version` integer NOT NULL,
	`created_at` text NOT NULL,
	`edited_at` text,
	`removed_at` text,
	FOREIGN KEY (`site_id`) REFERENCES `site_settings`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `finding_comments`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "finding_comments_version" CHECK("finding_comments"."version" >= 1),
	CONSTRAINT "finding_comments_removed" CHECK(("finding_comments"."body" IS NOT NULL AND "finding_comments"."removed_at" IS NULL) OR ("finding_comments"."body" IS NULL AND "finding_comments"."removed_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `finding_comments_thread_idx` ON `finding_comments` (`site_id`,`finding_key`,`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `finding_requests` (
	`site_id` text NOT NULL,
	`request_id` text NOT NULL,
	`payload_json` text NOT NULL,
	`response_json` text NOT NULL,
	PRIMARY KEY(`site_id`, `request_id`),
	FOREIGN KEY (`site_id`) REFERENCES `site_settings`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `manual_findings` (
	`id` text PRIMARY KEY NOT NULL,
	`site_id` text NOT NULL,
	`version` integer NOT NULL,
	`payload_json` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `site_settings`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "manual_findings_version" CHECK("manual_findings"."version" >= 1)
);
--> statement-breakpoint
CREATE INDEX `manual_findings_site_idx` ON `manual_findings` (`site_id`);--> statement-breakpoint
