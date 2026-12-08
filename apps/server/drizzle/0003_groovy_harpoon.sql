CREATE INDEX `jobs_kind_payload_key_idx` ON `jobs` (`kind`,json_extract("payload", '$.key'));--> statement-breakpoint
CREATE INDEX `jobs_kind_dedupe_idx` ON `jobs` (`kind`,`dedupe_key`);