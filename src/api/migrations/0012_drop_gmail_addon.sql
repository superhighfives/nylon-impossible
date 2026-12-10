-- Contract step for the Gmail add-on's removal (#991). `gmail_addon_links`
-- and `users.gmail_disconnected_at` have been unused since #991 deployed:
-- no worker running now reads or writes either. Dropping the table deletes
-- its one production row, the owner's own Google link (owner's call,
-- 2026-12-10). Its index goes with it; no other table references it.
DROP TABLE `gmail_addon_links`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `gmail_disconnected_at`;
