ALTER TABLE `meal_candidates` ADD `score` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `jobs` ADD `dedupe_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_kind_dedupe_pending` ON `jobs` (`kind`,`dedupe_key`) WHERE "jobs"."status" = 'pending' AND "jobs"."dedupe_key" IS NOT NULL;