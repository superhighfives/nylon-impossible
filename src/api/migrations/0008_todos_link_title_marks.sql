-- Expand-only: two nullable columns, no backfill, nothing tightened later (see
-- "Migrations: expand/contract" in CLAUDE.md). Null reads as "the user chose
-- this title" and "the newest write wasn't link processing", which is right
-- for every existing row, and workers still running the previous code never
-- read or write either column.
ALTER TABLE `todos` ADD `title_source` text;--> statement-breakpoint
ALTER TABLE `todos` ADD `link_base_updated_at` integer;
