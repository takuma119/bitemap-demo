CREATE TABLE `meal_options` (
	`meal_id` text NOT NULL,
	`place_id` text NOT NULL,
	`position` integer NOT NULL,
	`score` real DEFAULT 0 NOT NULL,
	`added_by_member_key` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`meal_id`, `place_id`),
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`meal_id`,`added_by_member_key`) REFERENCES `meal_members`(`meal_id`,`member_key`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `meal_options_position_check` CHECK (`position` >= 0),
	CONSTRAINT `meal_options_created_at_check` CHECK (`created_at` >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `meal_options_position_unique` ON `meal_options` (`meal_id`,`position`);
--> statement-breakpoint
INSERT INTO `meal_options` (`meal_id`, `place_id`, `position`, `score`, `added_by_member_key`, `created_at`)
SELECT mc.`meal_id`, mc.`place_id`, mc.`position`, mc.`score`, 'u:' || m.`host_user_id`, mc.`created_at`
FROM `meal_candidates` mc
JOIN `meals` m ON m.`id` = mc.`meal_id`
WHERE mc.`deck_round` = (SELECT MAX(current.`deck_round`) FROM `meal_candidates` current WHERE current.`meal_id` = mc.`meal_id`);
--> statement-breakpoint
CREATE TABLE `meal_votes` (
	`meal_id` text NOT NULL,
	`member_key` text NOT NULL,
	`place_id` text NOT NULL,
	`voted_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`meal_id`, `member_key`, `place_id`),
	FOREIGN KEY (`meal_id`,`member_key`) REFERENCES `meal_members`(`meal_id`,`member_key`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`meal_id`,`place_id`) REFERENCES `meal_options`(`meal_id`,`place_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `meal_votes_voted_at_check` CHECK (`voted_at` >= 0),
	CONSTRAINT `meal_votes_created_at_check` CHECK (`created_at` >= 0)
);
