-- Expand-only (#931): `todos.changed_at`, the server's commit time in whole
-- seconds, which the delta pull (`/todos/sync` with `lastSyncedAt`) reads
-- instead of the client's `updated_at`. It stays nullable; there's no contract
-- step. Workers still running the previous code never read it, and the
-- triggers stamp their writes too, so it's safe to apply before the rollout.
--
-- Order matters: backfill first, then the triggers, so the backfill keeps each
-- row's `updated_at` rather than stamping every row with this migration's time.
ALTER TABLE `todos` ADD `changed_at` integer;--> statement-breakpoint
UPDATE `todos` SET `changed_at` = `updated_at`;--> statement-breakpoint
-- Every insert and update is stamped by the database, so no write path (the
-- API's, the web's server functions, the shared todo rules, one added later)
-- can forget. A write that sets `changed_at` itself keeps its value. The
-- `unixepoch()` guard skips a row already stamped this second, which also
-- stops the trigger's own update re-firing it if recursive triggers are on.
CREATE TRIGGER IF NOT EXISTS `todos_changed_at_insert` AFTER INSERT ON `todos`
WHEN NEW.`changed_at` IS NULL
BEGIN
	UPDATE `todos` SET `changed_at` = unixepoch() WHERE rowid = NEW.rowid;
END;--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `todos_changed_at_update` AFTER UPDATE ON `todos`
WHEN NEW.`changed_at` IS OLD.`changed_at` AND NEW.`changed_at` IS NOT unixepoch()
BEGIN
	UPDATE `todos` SET `changed_at` = unixepoch() WHERE rowid = NEW.rowid;
END;--> statement-breakpoint
CREATE INDEX `idx_todos_user_changed_at` ON `todos` (`user_id`,`changed_at`);
