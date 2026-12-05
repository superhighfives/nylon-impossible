-- Expand-only (#924): `users.gmail_disconnected_at`, set by Disconnect Gmail
-- (`DELETE /users/me/gmail`). While it's set, the Gmail panel doesn't link a
-- Google account to the user by matching email; connecting from the panel's
-- "Connect Nylon" card clears it. Nullable with no backfill, so workers still
-- running the previous code are unaffected and it lands in one step.
ALTER TABLE `users` ADD `gmail_disconnected_at` integer;
