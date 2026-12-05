---
name: d1-migrations
description: How to write D1 migrations for nylon-impossible without breaking live writes during deploy (expand/contract), and how to recover a single row from the daily production backup. Use when adding or editing anything under src/api/migrations/, changing the D1 schema, adding a column, making a column NOT NULL, UNIQUE or otherwise stricter, or restoring a deleted or overwritten todo from a backup (db:backup:fetch, the Back up D1 workflow).
---

# D1 migrations: expand/contract

Deploy (`.github/workflows/web-deploy.yml`) **applies D1 migrations to the
shared D1 database (the `DB` binding) before rolling out the workers**: migrate,
then deploy API, then deploy web. Both the `web` and `api` workers bind the
same database, so during that window the schema is already new while the old
worker code is still serving.

A migration that **tightens** a constraint in one step therefore causes a brief
outage for live writes until rollout finishes. Concretely: `0023` made
`todos.list_id` NOT NULL with no default, and every write that omitted the
column 500'd (`NOT NULL constraint failed: todos.list_id`) for the length of the
deploy — surfacing on the client as `Error: No error message`.

For any constraint-tightening change, use **expand/contract**:

1. Migration A adds the column **nullable** (or with a safe default).
2. Deploy the workers that populate it.
3. Migration B (a later deploy) makes it `NOT NULL` / adds the strict
   constraint.

A single add-nullable-then-rebuild-NOT-NULL migration applied before the new
code deploys is what bites. Reordering CI to deploy-before-migrate just breaks
it the other way (new code expects a column the migration hasn't added yet), so
this is a migration-authoring discipline, not a CI tweak.

Migrations aren't a guarded area any more (2026-11-10): an agent PR with one
merges on the same gate as any other, so this discipline is what keeps a
deploy safe. A migration that deletes or rewrites user data is still the
owner's call before it's built (`prd` skill). That means any of these:

- `DROP TABLE`, or dropping a column that holds data (in D1 that's a table
  rebuild that leaves a column out);
- `DELETE`, other than rows that are provably duplicates the spec names;
- an `UPDATE` that overwrites values rather than filling a new column;
- a rebuild that narrows a type or adds a constraint existing rows might
  fail, so rows get dropped or rewritten to fit.

Adding tables, columns and indexes, and backfilling a new column, aren't.
If one goes wrong, D1 Time Travel can restore the database (CLAUDE.md,
"Rolling back").

## Recovering a row from a backup

Time Travel restores the whole database and discards every write since. To
bring back one todo (deleted, or overwritten by a bad edit) without touching
anything else, use the daily export instead. The **Back up D1** workflow
(`.github/workflows/d1-backup.yml`) writes production to the private R2 bucket
`nylon-d1-backups` at 10:00 UTC as `d1/YYYY/MM/YYYY-MM-DDTHHMMZ.sql.gz`, and
R2 deletes each export after 90 days.

**Writing the row back is the owner's call, every time.** It rewrites user
data in production (`prd` skill). An agent or the foreman may fetch and query
a backup, and draft the statement for the owner, but never runs step 5.

1. **Fetch.** From the repo root, `bun run db:backup:fetch` lists the newest
   exports. Pick the newest one from before the loss, then
   `bun run db:backup:fetch d1/2026/12/2026-12-04T1000Z.sql.gz`. It downloads
   the export, loads it into `.wrangler/backups/2026-12-04T1000Z.sqlite` and
   prints the path. Nothing in production changes. The file holds every
   user's data: delete it when you're done.
2. **Query** the local file (`B` is the printed path, `ID` the todo's id):

   ```sh
   sqlite3 "$B" "select * from todos where id = '$ID'"
   sqlite3 "$B" "select * from todos where parent_id = '$ID'"   # its subtasks
   sqlite3 "$B" "select * from todo_urls where todo_id = '$ID'" # its links
   ```

   Then look at production, read-only, from `src/api`:
   `bunx wrangler d1 execute nylon-db --remote --command "select * from todos where id = '$ID'"`.
3. **Write the statement.**
   - **Overwritten** (the row is still in production): one `UPDATE` of just
     the columns that went wrong, keyed on the id and user:
     `UPDATE todos SET title = '…', notes = '…', updated_at = unixepoch() WHERE id = '…' AND user_id = '…';`
     Leave `changed_at` out: a trigger bumps it, which is how devices see the
     change on their next sync. Never `INSERT OR REPLACE` a todo that still
     exists: REPLACE deletes the row first, and the foreign keys' `ON DELETE
     cascade` takes its subtasks and links with it.
   - **Deleted** (gone from production, so its subtasks and links went too):
     let sqlite write the inserts from the backup. The `update` only touches
     your local copy: a `NULL` `changed_at` lets production's trigger stamp
     the restore with the current time, so devices pull it, and a fresh
     `updated_at` makes it newer than the delete.

     ```sh
     W="id = '$ID' or parent_id = '$ID'"
     sqlite3 "$B" \
       "update todos set changed_at = null, updated_at = unixepoch() where $W" \
       ".headers on" \
       ".mode insert todos" "select * from todos where $W order by parent_id is not null" \
       ".mode insert todo_urls" "select * from todo_urls where todo_id in (select id from todos where $W)" \
       ".mode list" ".headers off" \
       "select 'DELETE FROM todo_tombstones WHERE todo_id = ''' || id || ''';' from todos where $W" \
       > .wrangler/backups/restore.sql
     ```

     That's the todo (parent first), its subtasks, their links, and the
     tombstones the delete left. The server drops a tombstone itself when a
     todo is re-created through sync, so a later delete starts afresh.
4. **Check** `.wrangler/backups/restore.sql` line by line: every statement
   names the right id and `user_id`, and nothing else is in it.
5. **Apply** (owner only), from `src/api`:
   `bunx wrangler d1 execute nylon-db --remote --file ../../.wrangler/backups/restore.sql`,
   or `--command "UPDATE …"` for a one-line `UPDATE`. Use `--file` whenever
   the text holds quotes, `$` or newlines, which a shell string would mangle.
   Then run step 2's production `select` again, and see the todo on web after
   a refresh.
