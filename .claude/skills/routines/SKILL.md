---
name: routines
description: The foreman's scheduled routines for nylon-impossible (nightly Sentry sweep, weekly Dependabot bundle, dispatch, the weekly scout, the daily digest, the weekly landing images refresh). Use when changing, debugging or turning off a routine, when an issue, board item, PR or digest email looks like a routine made it, or when asked what runs on the Mac mini besides builds.
---

# Routines

The foreman (`scripts/foreman/foreman.sh`, on the owner's Mac mini, and next
on `n1` as its own `foreman` user) runs six routines as well as building
from the board. They act as `nylon-foreman`, like everything else the
foreman does. Its README's **Routines** section has the mechanics. This is
what each one does and how to stop it.

Nothing else runs on the foreman's Mac besides builds: no UI tests,
captures or before/after shots. Those run in Actions on `nylon-mac`
(`ios-ui-test.yml`, `ios-captures.yml`, `fix-shots.yml`; #844, #1010), and
the foreman only dispatches `fix-shots.yml` after a build.

| Routine | When (the Mini's local time) | Runs | Output |
| --- | --- | --- | --- |
| `sentry` | Nightly, from 03:00 | Claude, with the Sentry MCP | Up to 5 issues in Define |
| `deps` | Mondays, from 09:00 | Claude, `dependabot-bundle` skill | One `foreman/deps-<date>` PR |
| `dispatch` | Every tick | Shell | An operator job on every agent PR |
| `scout` | Thursdays, from 03:00 | Claude | Up to 5 draft items in Ideas |
| `digest` | Daily, from 08:00 | Shell | An email to the owner, through Cloudflare Email Sending |
| `landing` | Sundays, from 10:00 | Shell | One `foreman/landing-<date>` PR, when the app has changed |

A routine runs on the first tick after its time, once per window, even if
that run fails. A failed run alerts and shows up in the next digest. Each run
logs a `routine` event to `~/.foreman/events.jsonl`.

## What each one does

- **sentry** finds unresolved errors seen in the last 14 days in this repo's
  Sentry projects, the same selection as the `review-sentry` skill. It doesn't fix
  anything. Claude proposes up to 5 specs in the `prd` template, and the
  foreman files them: labelled `kind:fix` and `spec`, open questions as the
  first comment, in **Define** (the board may still show it as "Specced"
  until the owner renames it). It skips an error whose short ID is already
  in an open issue, or one closed in the last 30 days, and any body that
  isn't a complete spec or doesn't name its short ID. Won't-fix reasons go in
  the event, not on GitHub. The spec pass revises these specs after the
  owner's reply, and moves it to Ready once its questions are settled.
- **deps** bundles the open dependabot PRs into one PR on
  `foreman/deps-<YYYY-MM-DD>`. It leaves out failing or major bumps and says
  why in the PR. It does nothing when there are no dependabot PRs, while a
  bundle is still open, or while 5 agent PRs are open. Its PR merges on green
  CI and a 🟢 review, like any agent PR. A bump under `.github/` makes it a
  guarded PR, so the owner merges that one. After a bundle merges, a later
  tick closes each dependabot PR the bundle named, once main has all of its
  change.
- **dispatch** (was `shepherd`) runs `operator install` (was `pastor`) on
  every open agent PR (`foreman/*` and `feedback/*`, by the owner or
  `nylon-foreman`) that has no operator job, and stops the jobs it started
  once their PR closes. The jobs act as `nylon-foreman`, so their comments
  and pushes do too. CLAUDE.md's operator rule still applies: on `foreman/*`
  PRs, `control-room-review` findings are the foreman's. `shepherd` still
  works as its name in the off switches.
- **scout** reads the code for simplification, dead code and drift between
  `src/web`, `src/ios` and the menu bar (PRINCIPLES.md's
  "One design, many densities" and Vocabulary). The foreman adds up to 5
  findings to **Ideas** as draft items (a title and a paragraph naming files
  and lines), skipping any whose title is already on the board or in an open
  issue. It never edits files or opens a branch or PR, and never moves a
  draft out of Ideas: the owner drags the ones worth speccing to Define.
- **digest** covers the last 24 hours: **Merged**, **Waiting on you**
  (`needs-decision`, `owner-merge`, specs with questions), **Found** (what sentry and scout filed) and **Problems** (failed
  builds, rounds, spec runs and routines, and a token about to expire). It's
  built in shell from `events.jsonl` and GitHub's own fields, so no text on
  GitHub can steer it. It's emailed from `foreman@superhighfives.com` to
  `hi@charliegleason.com`, subject `Nylon digest: <Weekday> <d> <Month>`,
  with a plain-text part and a simple HTML one with every `#n` linked. It
  sends nothing when every section is empty. A failed send (no token file,
  a Cloudflare error, a bounce) alerts on Discord and shows up under the
  next day's Problems; that day's digest isn't posted anywhere else. The
  old pinned "Foreman digest" issue (#588) is retired.
- **landing** refreshes the web landing page's stills and clips (#968). It
  takes the newest `landing-images` artifact from a `marketing.yml` run of
  main, copies its files over the ones in `src/web/public/images/landing/`
  (never adding or deleting one), and opens a PR on
  `foreman/landing-<YYYY-MM-DD>` if any changed. It does nothing while one
  is still open, while 5 agent PRs are open, or when nothing the images
  show (`src/web/src`, `src/shared`, `src/ios`, `src/marketing`) has changed
  since they were last committed: every capture is dated, so the bytes
  always differ. Its PR merges on green CI and a 🟢 review, like any agent
  PR. The README's "Landing" paragraph has the rest.

## The digest's token

The Cloudflare API token is in `~/.foreman/cloudflare-email-token` on the
Mac mini, `chmod 600`, next to `github-token`. It has Email Sending's send
permission and no expiry, so there's no early warning: a revoked token shows
up as that morning's `routine digest failed (Cloudflare 403: …)`. To renew it,
make a new API token with Email Sending send permission for the account in
the Cloudflare dashboard, write it to that file, `chmod 600` it, and run
`foreman.sh routine digest` to send the day's digest. The README's "The
machine account" section has the rest.

## What they're trusted with

sentry and scout are read-only, by an allow-list rather than a deny-list.
Claude runs `--restricted` in `dontAsk` mode, so anything not listed is
refused: no shell, no web, no MCP server but Sentry's read tools (sentry
only), and the file tools stay inside its checkout. The one thing it may
write is its JSON file of proposals, so the machine account's token is out
of reach. Their prompts treat everything from GitHub and Sentry as data. The
shell checks, deduplicates, caps and files those proposals, so the caps and
the "never Ready" rule don't depend on the model. deps is the one routine
that uses Claude to push and open a PR, because that's its whole job. The merge gate and
review rounds cover it like any other `foreman/*` PR. landing pushes and
opens a PR too, from shell alone: no model reads anything on its way.

## Running, checking, turning off

```sh
~/.foreman/bin/foreman.sh status                    # each routine's last run, next run, and whether it's off
~/.foreman/bin/foreman.sh routine sentry --dry-run  # what it would file, open, install or email; changes nothing
~/.foreman/bin/foreman.sh routine digest            # run it now, ignoring its schedule
```

To turn one off:

- **From anywhere:** set the repo variable `FOREMAN_ROUTINES_OFF` to a
  comma-separated list of names, like `sentry,scout` (Settings → Secrets and
  variables → Actions → Variables). Remove a name to turn it back on.
- **On the Mac:** `foreman.sh routine <name> off`, and `on` to undo it.
- `FOREMAN_PAUSED` (or `foreman.sh pause`) stops the whole foreman, routines
  included.

A routine that's off stays due, so it runs on the next tick after it's
turned back on.

The iOS UI tests and the marketing captures aren't the foreman's any more:
they run in Actions on the self-hosted Neon (`ios-ui-test.yml`,
`ios-captures.yml`, #844). Turn one off there (Actions → the workflow →
Disable workflow), not here. With the UI tests off, no `ui-test-ok` is
reported, so foreman PRs wait and stall visibly. `scripts/foreman/README.md`,
"Neon".
