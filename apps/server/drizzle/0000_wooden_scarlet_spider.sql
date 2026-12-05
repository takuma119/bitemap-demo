CREATE TABLE `identities` (
	`user_id` text NOT NULL,
	`provider` text NOT NULL,
	`subject` text NOT NULL,
	`linked_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "identities_provider_check" CHECK("identities"."provider" IN ('line', 'google'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `identities_provider_subject_idx` ON `identities` (`provider`,`subject`);--> statement-breakpoint
CREATE TABLE `mock_personas` (
	`user_id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`habits` text NOT NULL,
	`home_lat` real NOT NULL,
	`home_lng` real NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "mock_personas_kind_check" CHECK("mock_personas"."kind" IN ('friend', 'stranger', 'history'))
);
--> statement-breakpoint
CREATE TABLE `otp_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`phone_e164` text NOT NULL,
	`code_hash` text NOT NULL,
	`sent_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`attempts` integer NOT NULL,
	`consumed_at` integer,
	`ip_hash` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `otp_codes_phone_sent_idx` ON `otp_codes` (`phone_e164`,`sent_at`);--> statement-breakpoint
CREATE TABLE `profile_taste_tags` (
	`user_id` text NOT NULL,
	`tag_key` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `tag_key`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "profile_taste_tags_position_check" CHECK("profile_taste_tags"."position" BETWEEN 0 AND 2)
);
--> statement-breakpoint
CREATE TABLE `profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`display_name` text NOT NULL,
	`handle` text NOT NULL,
	`species` text NOT NULL,
	`colour` text NOT NULL,
	`hat` text,
	`acc` text,
	`budget_band` text NOT NULL,
	`visibility` text NOT NULL,
	`town_id` text,
	`home_lat` real,
	`home_lng` real,
	`gender` text,
	`line_id` text,
	`school_id` text,
	`school_verified_at` integer,
	`total_xp` integer DEFAULT 0 NOT NULL,
	`bites_balance` integer DEFAULT 0 NOT NULL,
	`title_key` text NOT NULL,
	`phone_searchable` integer DEFAULT true NOT NULL,
	`mock_visible` integer DEFAULT true NOT NULL,
	`demo_location_on` integer DEFAULT false NOT NULL,
	`demo_lat` real,
	`demo_lng` real,
	`clock_speed` integer DEFAULT 1 NOT NULL,
	`deck_taught` integer DEFAULT false NOT NULL,
	`table_rules_ack_at` integer,
	`onboarding_done_at` integer,
	`updated_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`town_id`) REFERENCES `towns`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`school_id`) REFERENCES `schools`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "profiles_species_check" CHECK("profiles"."species" IN ('pig', 'taro', 'corn', 'tomato', 'bun', 'pudding')),
	CONSTRAINT "profiles_colour_check" CHECK("profiles"."colour" IN ('orig', 'taro', 'matcha', 'boba', 'douhua', 'mango')),
	CONSTRAINT "profiles_hat_check" CHECK("profiles"."hat" IN ('ramen', 'bento', 'chicken', 'danbing', 'douhua', 'boba')),
	CONSTRAINT "profiles_acc_check" CHECK("profiles"."acc" IN ('chopsticks', 'backpack', 'lantern', 'spoon', 'napkin', 'tote', 'camera', 'bracelet', 'flag', 'polaroid', 'table')),
	CONSTRAINT "profiles_budget_band_check" CHECK("profiles"."budget_band" IN ('lt100', '100_200', '200_400', 'any')),
	CONSTRAINT "profiles_visibility_check" CHECK("profiles"."visibility" IN ('anon', 'count', 'hidden')),
	CONSTRAINT "profiles_title_key_check" CHECK("profiles"."title_key" IN ('late_night', 'night_market', 'breakfast', 'ramen', 'noodles', 'dessert', 'coffee', 'bento', 'snack', 'drink', 'curry', 'regular', 'newbie')),
	CONSTRAINT "profiles_gender_check" CHECK("profiles"."gender" IN ('female', 'male', 'other')),
	CONSTRAINT "profiles_clock_speed_check" CHECK("profiles"."clock_speed" IN (1, 16)),
	CONSTRAINT "profiles_phone_searchable_check" CHECK("profiles"."phone_searchable" IN (0, 1)),
	CONSTRAINT "profiles_mock_visible_check" CHECK("profiles"."mock_visible" IN (0, 1)),
	CONSTRAINT "profiles_demo_location_on_check" CHECK("profiles"."demo_location_on" IN (0, 1)),
	CONSTRAINT "profiles_deck_taught_check" CHECK("profiles"."deck_taught" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `profiles_handle_unique` ON `profiles` (`handle`);--> statement-breakpoint
CREATE TABLE `school_verifications` (
	`user_id` text NOT NULL,
	`email` text NOT NULL,
	`code_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`verified_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `schools` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email_domain` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `schools_email_domain_unique` ON `schools` (`email_domain`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`user_agent` text,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_hash_unique` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`phone_e164` text,
	`role` text NOT NULL,
	`status` text NOT NULL,
	`is_mock` integer NOT NULL,
	`adult_confirmed_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "users_role_check" CHECK("users"."role" IN ('user', 'admin')),
	CONSTRAINT "users_status_check" CHECK("users"."status" IN ('active', 'banned', 'deleted')),
	CONSTRAINT "users_is_mock_check" CHECK("users"."is_mock" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_phone_e164_unique` ON `users` (`phone_e164`);--> statement-breakpoint
CREATE TABLE `meal_candidates` (
	`meal_id` text NOT NULL,
	`deck_round` integer NOT NULL,
	`position` integer NOT NULL,
	`place_id` text NOT NULL,
	`why` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`meal_id`, `deck_round`, `position`),
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "meal_candidates_position_check" CHECK("meal_candidates"."position" BETWEEN 0 AND 5)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `meal_candidates_unique` ON `meal_candidates` (`meal_id`,`deck_round`,`place_id`);--> statement-breakpoint
CREATE TABLE `meal_food_filters` (
	`meal_id` text NOT NULL,
	`food_key` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`meal_id`, `food_key`),
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "meal_food_filters_food_key_check" CHECK("meal_food_filters"."food_key" IN ('breakfast', 'bento', 'noodles', 'snack', 'dessert', 'ramen', 'curry', 'coffee', 'drink', 'any'))
);
--> statement-breakpoint
CREATE TABLE `meal_guests` (
	`id` text PRIMARY KEY NOT NULL,
	`meal_id` text NOT NULL,
	`nickname` text NOT NULL,
	`species` text NOT NULL,
	`colour` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "meal_guests_nickname_length_check" CHECK(length("meal_guests"."nickname") <= 12),
	CONSTRAINT "meal_guests_species_check" CHECK("meal_guests"."species" IN ('pig', 'taro', 'corn', 'tomato', 'bun', 'pudding')),
	CONSTRAINT "meal_guests_colour_check" CHECK("meal_guests"."colour" IN ('orig', 'taro', 'matcha', 'boba', 'douhua', 'mango'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `meal_guests_token_hash_unique` ON `meal_guests` (`token_hash`);--> statement-breakpoint
CREATE TABLE `meal_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`meal_id` text NOT NULL,
	`from_user_id` text NOT NULL,
	`to_user_id` text NOT NULL,
	`note` text,
	`status` text NOT NULL,
	`responded_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "meal_invites_status_check" CHECK("meal_invites"."status" IN ('pending', 'accepted', 'declined', 'expired'))
);
--> statement-breakpoint
CREATE TABLE `meal_links` (
	`token_hash` text NOT NULL,
	`meal_id` text NOT NULL,
	`created_by` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `meal_links_token_hash_unique` ON `meal_links` (`token_hash`);--> statement-breakpoint
CREATE TABLE `meal_members` (
	`meal_id` text NOT NULL,
	`member_key` text NOT NULL,
	`user_id` text,
	`guest_id` text,
	`role` text NOT NULL,
	`status` text NOT NULL,
	`joined_at` integer NOT NULL,
	`swipe_done_at` integer,
	`eta_min` integer,
	`eta_at` integer,
	`arrived_at` integer,
	`arrival_method` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`meal_id`, `member_key`),
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`guest_id`) REFERENCES `meal_guests`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "meal_members_role_check" CHECK("meal_members"."role" IN ('host', 'member')),
	CONSTRAINT "meal_members_status_check" CHECK("meal_members"."status" IN ('invited', 'requested', 'joined', 'declined', 'left', 'removed')),
	CONSTRAINT "meal_members_arrival_method_check" CHECK("meal_members"."arrival_method" IN ('gps', 'manual')),
	CONSTRAINT "meal_members_identity_check" CHECK((
        ("meal_members"."user_id" IS NOT NULL AND "meal_members"."guest_id" IS NULL AND "meal_members"."member_key" = 'u:' || "meal_members"."user_id")
        OR ("meal_members"."user_id" IS NULL AND "meal_members"."guest_id" IS NOT NULL AND "meal_members"."member_key" = 'g:' || "meal_members"."guest_id")
      ))
);
--> statement-breakpoint
CREATE INDEX `meal_members_user_status_idx` ON `meal_members` (`user_id`,`status`);--> statement-breakpoint
CREATE TABLE `meal_roulette` (
	`meal_id` text NOT NULL,
	`position` integer NOT NULL,
	`place_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`meal_id`, `position`),
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `meal_swipes` (
	`meal_id` text NOT NULL,
	`deck_round` integer NOT NULL,
	`member_key` text NOT NULL,
	`place_id` text NOT NULL,
	`liked` integer NOT NULL,
	`at` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`meal_id`, `deck_round`, `member_key`, `place_id`),
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`meal_id`,`member_key`) REFERENCES `meal_members`(`meal_id`,`member_key`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "meal_swipes_liked_check" CHECK("meal_swipes"."liked" IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `meals` (
	`id` text PRIMARY KEY NOT NULL,
	`host_user_id` text NOT NULL,
	`title` text NOT NULL,
	`meet_at` integer NOT NULL,
	`meet_lat` real NOT NULL,
	`meet_lng` real NOT NULL,
	`meet_label` text NOT NULL,
	`meet_spot_id` text,
	`mode` text NOT NULL,
	`place_id` text,
	`state` text NOT NULL,
	`budget_max` integer,
	`open_to_nearby` integer NOT NULL,
	`approval_required` integer NOT NULL,
	`women_only` integer NOT NULL,
	`same_school_only` integer NOT NULL,
	`capacity` integer DEFAULT 5 NOT NULL,
	`deck_round` integer DEFAULT 1 NOT NULL,
	`decided_at` integer,
	`decision_kind` text,
	`roulette_seed` text,
	`spin_start_at` integer,
	`done_at` integer,
	`is_mock` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`host_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`meet_spot_id`) REFERENCES `town_spots`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "meals_mode_check" CHECK("meals"."mode" IN ('swipe', 'fixed')),
	CONSTRAINT "meals_state_check" CHECK("meals"."state" IN ('choosing', 'decided', 'done', 'expired', 'cancelled')),
	CONSTRAINT "meals_decision_kind_check" CHECK("meals"."decision_kind" IN ('unanimous', 'most', 'roulette', 'host', 'fixed', 'fallback')),
	CONSTRAINT "meals_open_to_nearby_check" CHECK("meals"."open_to_nearby" IN (0, 1)),
	CONSTRAINT "meals_approval_required_check" CHECK("meals"."approval_required" IN (0, 1)),
	CONSTRAINT "meals_women_only_check" CHECK("meals"."women_only" IN (0, 1)),
	CONSTRAINT "meals_same_school_only_check" CHECK("meals"."same_school_only" IN (0, 1)),
	CONSTRAINT "meals_is_mock_check" CHECK("meals"."is_mock" IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `favorites` (
	`user_id` text NOT NULL,
	`place_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `place_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `place_edits` (
	`id` text PRIMARY KEY NOT NULL,
	`place_id` text NOT NULL,
	`user_id` text NOT NULL,
	`field` text NOT NULL,
	`old_value` text NOT NULL,
	`new_value` text NOT NULL,
	`held` integer NOT NULL,
	`created_at` integer NOT NULL,
	`reverted_at` integer,
	`reverted_by` text,
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reverted_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "place_edits_field_check" CHECK("place_edits"."field" IN ('name', 'category', 'position', 'price', 'hours', 'status', 'confirm_hours')),
	CONSTRAINT "place_edits_held_check" CHECK("place_edits"."held" IN (0, 1))
);
--> statement-breakpoint
CREATE INDEX `place_edits_place_created_idx` ON `place_edits` (`place_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `place_hours` (
	`place_id` text NOT NULL,
	`weekday` integer NOT NULL,
	`open_min` integer NOT NULL,
	`close_min` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`place_id`, `weekday`, `open_min`),
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "place_hours_weekday_check" CHECK("place_hours"."weekday" BETWEEN 0 AND 6),
	CONSTRAINT "place_hours_open_min_check" CHECK("place_hours"."open_min" BETWEEN 0 AND 1439),
	CONSTRAINT "place_hours_close_min_check" CHECK("place_hours"."close_min" BETWEEN 1 AND 2880),
	CONSTRAINT "place_hours_order_check" CHECK("place_hours"."close_min" > "place_hours"."open_min")
);
--> statement-breakpoint
CREATE TABLE `place_photos` (
	`id` text PRIMARY KEY NOT NULL,
	`place_id` text NOT NULL,
	`user_id` text,
	`source` text NOT NULL,
	`path` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`bytes` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "place_photos_source_check" CHECK("place_photos"."source" IN ('mock', 'user')),
	CONSTRAINT "place_photos_status_check" CHECK("place_photos"."status" IN ('visible', 'hidden', 'deleted'))
);
--> statement-breakpoint
CREATE INDEX `place_photos_place_status_created_idx` ON `place_photos` (`place_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `place_photos_user_created_idx` ON `place_photos` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `place_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`place_id` text NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`note` text,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "place_reports_kind_check" CHECK("place_reports"."kind" IN ('hours_wrong', 'closed', 'not_exist', 'duplicate', 'wrong_location', 'inappropriate', 'other')),
	CONSTRAINT "place_reports_status_check" CHECK("place_reports"."status" IN ('open', 'done', 'dismissed'))
);
--> statement-breakpoint
CREATE TABLE `place_stats` (
	`place_id` text PRIMARY KEY NOT NULL,
	`visitors_180d` integer NOT NULL,
	`returners_180d` integer NOT NULL,
	`revisit_rate` real NOT NULL,
	`score` real NOT NULL,
	`stamps_7d` integer NOT NULL,
	`solo_share` real NOT NULL,
	`updated_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `place_tag_votes` (
	`place_id` text NOT NULL,
	`tag_key` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`place_id`, `tag_key`, `user_id`),
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "place_tag_votes_tag_key_check" CHECK("place_tag_votes"."tag_key" IN ('solo_ok', 'no_queue', 'long_stay', 'socket', 'group_ok', 'student_price'))
);
--> statement-breakpoint
CREATE TABLE `places` (
	`id` text PRIMARY KEY NOT NULL,
	`town_id` text,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`address` text,
	`price_min` integer,
	`price_max` integer,
	`phone` text,
	`website` text,
	`source` text NOT NULL,
	`created_by` text,
	`rating` real,
	`rating_count` integer,
	`rating_source` text,
	`osm_type` text,
	`osm_id` text,
	`google_place_id` text,
	`hours_source` text NOT NULL,
	`hours_raw` text,
	`hours_checked_at` integer,
	`status` text NOT NULL,
	`why` text,
	`search_name` text NOT NULL,
	`search_initials` text NOT NULL,
	`is_mock` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`town_id`) REFERENCES `towns`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "places_category_check" CHECK("places"."category" IN ('breakfast', 'bento', 'noodles', 'snack', 'dessert', 'ramen', 'curry', 'coffee', 'drink')),
	CONSTRAINT "places_source_check" CHECK("places"."source" IN ('mock', 'user', 'admin')),
	CONSTRAINT "places_rating_source_check" CHECK("places"."rating_source" IN ('mock', 'google')),
	CONSTRAINT "places_hours_source_check" CHECK("places"."hours_source" IN ('mock', 'user', 'osm', 'google', 'none')),
	CONSTRAINT "places_status_check" CHECK("places"."status" IN ('active', 'closed', 'hidden', 'deleted')),
	CONSTRAINT "places_is_mock_check" CHECK("places"."is_mock" IN (0, 1))
);
--> statement-breakpoint
CREATE INDEX `places_lat_lng_idx` ON `places` (`lat`,`lng`);--> statement-breakpoint
CREATE INDEX `places_town_status_idx` ON `places` (`town_id`,`status`);--> statement-breakpoint
CREATE INDEX `places_created_by_idx` ON `places` (`created_by`);--> statement-breakpoint
CREATE TABLE `recent_searches` (
	`user_id` text NOT NULL,
	`query` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `town_spots` (
	`id` text PRIMARY KEY NOT NULL,
	`town_id` text NOT NULL,
	`name` text NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`sort` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`town_id`) REFERENCES `towns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `town_zones` (
	`id` text PRIMARY KEY NOT NULL,
	`town_id` text NOT NULL,
	`name` text NOT NULL,
	`center_lat` real NOT NULL,
	`center_lng` real NOT NULL,
	`radius_m` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`town_id`) REFERENCES `towns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `towns` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`short` text NOT NULL,
	`district_label` text NOT NULL,
	`center_lat` real NOT NULL,
	`center_lng` real NOT NULL,
	`radius_m` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `towns_slug_unique` ON `towns` (`slug`);--> statement-breakpoint
CREATE TABLE `precise_share_targets` (
	`share_id` text NOT NULL,
	`friend_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`share_id`, `friend_id`),
	FOREIGN KEY (`share_id`) REFERENCES `precise_shares`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`friend_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `precise_shares` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`meal_id` text,
	`started_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`stopped_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `safety_contacts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`phone_e164` text NOT NULL,
	`notify_after_meal` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "safety_contacts_notify_after_meal_check" CHECK("safety_contacts"."notify_after_meal" IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `checkins` (
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`streak_index` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `day`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "checkins_streak_index_check" CHECK("checkins"."streak_index" BETWEEN 1 AND 7)
);
--> statement-breakpoint
CREATE TABLE `items` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`name_zh` text NOT NULL,
	`price_bites` integer,
	`unlock_kind` text,
	`unlock_param` text,
	`sort` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "items_kind_check" CHECK("items"."kind" IN ('species', 'colour', 'hat', 'acc')),
	CONSTRAINT "items_unlock_kind_check" CHECK("items"."unlock_kind" IN ('onboarding', 'cuisine_stamps', 'meals_done', 'level', 'reward'))
);
--> statement-breakpoint
CREATE TABLE `ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`currency` text NOT NULL,
	`delta` integer NOT NULL,
	`reason` text NOT NULL,
	`ref_type` text NOT NULL,
	`ref_id` text NOT NULL,
	`day` text NOT NULL,
	`capped` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ledger_currency_check" CHECK("ledger"."currency" IN ('bites', 'xp')),
	CONSTRAINT "ledger_reason_check" CHECK("ledger"."reason" IN ('stamp', 'first_visit', 'comment', 'chengju', 'checkin', 'contribution', 'welcome', 'levelup', 'purchase', 'admin')),
	CONSTRAINT "ledger_capped_check" CHECK("ledger"."capped" IN (0, 1))
);
--> statement-breakpoint
CREATE INDEX `ledger_user_day_idx` ON `ledger` (`user_id`,`day`);--> statement-breakpoint
CREATE UNIQUE INDEX `ledger_reference_unique` ON `ledger` (`user_id`,`currency`,`reason`,`ref_type`,`ref_id`);--> statement-breakpoint
CREATE TABLE `user_items` (
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`source` text NOT NULL,
	`acquired_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `item_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "user_items_source_check" CHECK("user_items"."source" IN ('onboarding', 'purchase', 'unlock', 'reward'))
);
--> statement-breakpoint
CREATE TABLE `blocks` (
	`blocker_id` text NOT NULL,
	`blocked_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`blocker_id`, `blocked_id`),
	FOREIGN KEY (`blocker_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`blocked_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `conversation_members` (
	`conversation_id` text NOT NULL,
	`member_key` text NOT NULL,
	`last_read_message_id` text,
	`muted` integer NOT NULL,
	`joined_at` integer NOT NULL,
	`left_at` integer,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`conversation_id`, `member_key`),
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`last_read_message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "conversation_members_muted_check" CHECK("conversation_members"."muted" IN (0, 1))
);
--> statement-breakpoint
CREATE TABLE `conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`meal_id` text,
	`dm_key` text,
	`last_message_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "conversations_kind_check" CHECK("conversations"."kind" IN ('dm', 'meal'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conversations_meal_id_unique` ON `conversations` (`meal_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `conversations_dm_key_unique` ON `conversations` (`dm_key`);--> statement-breakpoint
CREATE TABLE `friend_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`from_user_id` text NOT NULL,
	`to_user_id` text NOT NULL,
	`status` text NOT NULL,
	`decided_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`from_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "friend_requests_status_check" CHECK("friend_requests"."status" IN ('pending', 'accepted', 'declined', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE `friendships` (
	`user_low` text NOT NULL,
	`user_high` text NOT NULL,
	`source` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_low`, `user_high`),
	FOREIGN KEY (`user_low`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_high`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "friendships_source_check" CHECK("friendships"."source" IN ('request', 'qr', 'meal', 'message_request', 'mock')),
	CONSTRAINT "friendships_order_check" CHECK("friendships"."user_low" < "friendships"."user_high")
);
--> statement-breakpoint
CREATE TABLE `intents` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`food_key` text NOT NULL,
	`until_at` integer NOT NULL,
	`seats` integer NOT NULL,
	`audience` text NOT NULL,
	`ended_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "intents_food_key_check" CHECK("intents"."food_key" IN ('breakfast', 'bento', 'noodles', 'snack', 'dessert', 'ramen', 'curry', 'coffee', 'drink', 'any')),
	CONSTRAINT "intents_seats_check" CHECK("intents"."seats" BETWEEN 1 AND 3),
	CONSTRAINT "intents_audience_check" CHECK("intents"."audience" IN ('nearby', 'friends'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `intents_active_user_unique` ON `intents` (`user_id`) WHERE "intents"."ended_at" IS NULL;--> statement-breakpoint
CREATE TABLE `message_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`from_user_id` text NOT NULL,
	`to_user_id` text NOT NULL,
	`intent_id` text,
	`body` text NOT NULL,
	`status` text NOT NULL,
	`decided_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`from_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`intent_id`) REFERENCES `intents`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "message_requests_status_check" CHECK("message_requests"."status" IN ('pending', 'accepted', 'deleted')),
	CONSTRAINT "message_requests_body_length_check" CHECK(length("message_requests"."body") <= 80)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `message_requests_pending_unique` ON `message_requests` (`from_user_id`,`to_user_id`) WHERE "message_requests"."status" = 'pending';--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`sender_key` text,
	`kind` text NOT NULL,
	`body` text NOT NULL,
	`client_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "messages_kind_check" CHECK("messages"."kind" IN ('text', 'system', 'quick'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `messages_conversation_client_unique` ON `messages` (`conversation_id`,`client_id`);--> statement-breakpoint
CREATE INDEX `messages_conversation_id_idx` ON `messages` (`conversation_id`,`id`);--> statement-breakpoint
CREATE TABLE `reports` (
	`id` text PRIMARY KEY NOT NULL,
	`reporter_id` text NOT NULL,
	`target_kind` text NOT NULL,
	`target_id` text NOT NULL,
	`target_user_id` text,
	`reason` text NOT NULL,
	`note` text,
	`status` text NOT NULL,
	`resolved_at` integer,
	`resolver_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`reporter_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`resolver_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "reports_target_kind_check" CHECK("reports"."target_kind" IN ('user', 'message', 'meal', 'place', 'comment', 'photo')),
	CONSTRAINT "reports_reason_check" CHECK("reports"."reason" IN ('harass', 'scam', 'inappropriate', 'impersonation', 'other')),
	CONSTRAINT "reports_status_check" CHECK("reports"."status" IN ('open', 'actioned', 'dismissed'))
);
--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text,
	`action` text NOT NULL,
	`target` text NOT NULL,
	`detail` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`run_at` integer NOT NULL,
	`payload` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer NOT NULL,
	`last_error` text,
	`created_at` integer NOT NULL,
	CONSTRAINT "jobs_status_check" CHECK("jobs"."status" IN ('pending', 'done', 'failed'))
);
--> statement-breakpoint
CREATE INDEX `jobs_status_run_at_idx` ON `jobs` (`status`,`run_at`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`ref_type` text,
	`ref_id` text,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`read_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `notifications_user_created_idx` ON `notifications` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `push_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`last_ok_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_subscriptions_endpoint_unique` ON `push_subscriptions` (`endpoint`);--> statement-breakpoint
CREATE TABLE `visits` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`place_id` text NOT NULL,
	`visit_day` text NOT NULL,
	`arrived_at` integer NOT NULL,
	`pressed_at` integer,
	`counted_at` integer,
	`status` text NOT NULL,
	`method` text,
	`meal_id` text,
	`comment` text,
	`comment_at` integer,
	`comment_hidden` integer NOT NULL,
	`spoofed` integer NOT NULL,
	`is_mock` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`place_id`) REFERENCES `places`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "visits_status_check" CHECK("visits"."status" IN ('dwelling', 'counted', 'voided', 'skipped')),
	CONSTRAINT "visits_method_check" CHECK("visits"."method" IN ('auto', 'manual')),
	CONSTRAINT "visits_comment_length_check" CHECK(length("visits"."comment") <= 30),
	CONSTRAINT "visits_comment_hidden_check" CHECK("visits"."comment_hidden" IN (0, 1)),
	CONSTRAINT "visits_spoofed_check" CHECK("visits"."spoofed" IN (0, 1)),
	CONSTRAINT "visits_is_mock_check" CHECK("visits"."is_mock" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `visits_counted_unique` ON `visits` (`user_id`,`place_id`,`visit_day`) WHERE "visits"."status" = 'counted';--> statement-breakpoint
CREATE INDEX `visits_place_status_counted_idx` ON `visits` (`place_id`,`status`,`counted_at`);