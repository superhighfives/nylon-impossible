-- Expand-only: a new table recording deleted todos, so a stale offline edit
-- can't re-create one through /todos/sync (#890). Workers still running the
-- previous code never read or write it, so it's safe to apply before the
-- rollout. Deleting a user cascades to their tombstones.
-- IF NOT EXISTS: the shared preview database already has the table, from
-- when this migration was numbered 0008.
CREATE TABLE IF NOT EXISTS `todo_tombstones` (
	`todo_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`deleted_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_todo_tombstones_deleted_at` ON `todo_tombstones` (`deleted_at`);