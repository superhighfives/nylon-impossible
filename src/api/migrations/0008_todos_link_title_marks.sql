-- Expand-only: two nullable columns, no backfill, nothing tightened later (see
-- "Migrations: expand/contract" in CLAUDE.md). Null reads as "the user chose
-- this title" and "the newest write wasn't link processing", which is right
-- for every existing row. Workers still running the previous code never read
-- either column, but they don't clear `link_base_updated_at` either: during the
-- rollout, one of their writes after a link write can leave it set, so one
-- older device change may apply over that edit. That's bounded to the deploy
-- window and not worth guarding.
ALTER TABLE `todos` ADD `title_source` text;--> statement-breakpoint
ALTER TABLE `todos` ADD `link_base_updated_at` integer;
