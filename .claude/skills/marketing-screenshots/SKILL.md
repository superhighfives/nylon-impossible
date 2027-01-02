---
name: marketing-screenshots
description: How nylon-impossible's marketing screenshot pipeline works and the rules that keep it from failing deploys. Use when touching src/marketing/ (generate.ts, src/shared/src/seed-account.ts, manifest.json, audit.ts, simulator.ts), marketing.yml, the landing-page or App Store screenshots, the iOS/web parity sheet (--parity), the -NylonScreen debug routes, or when a marketing run flakes.
---

# Marketing screenshots

`marketing.yml` regenerates the landing page's images and the App Store
set. It stopped publishing to superhighfives.com once that site's Nylon
pages moved to nylonimpossible.com. It used to be a job inside `web-deploy.yml`, which meant
its flakes (Vite optimizer races, Clerk sign-in timeouts, `simctl launch` on a
wedged simulator) reported the *deploy* as failed — for a stretch, every red
`web-deploy` run was this job and `deploy-production` was green in all of them.
It now runs on `workflow_run` after a successful deploy, with its own status.

Two rules keep it that way, and both are easy to undo by accident:

- **Capture is best-effort.** `capturePhase` in `generate.ts` catches a failed
  capture and reuses the screenshot the workflow restored from cache, so the
  composite matches the last run's. Don't
  "fix" a flake by adding another retry — that's been tried four times and a
  new failure mode showed up each time. A run only fails when there's nothing
  to fall back to. `capture-status.json` records `fresh`/`cached`/`skipped`
  per asset; anything reused gets a `::warning::`.
- **Don't put it back in the deploy pipeline.** A job that calls a reusable
  workflow can't be given `continue-on-error`, so coupling them is all-or-
  nothing.

## Where the iOS shots come from

Not from `marketing.yml` (#611). The hosted runner spent 25–44 minutes of
each iOS run on a cold platform download, build and simulator boot, so
`ios-captures.yml` takes them on the self-hosted Neon, `nylon-mac`, where
all of that stays warm (#844, `scripts/foreman/README.md`, "Neon"):

- After a merge that changes `src/ios`, `src/shared/design`,
  `src/shared/src/todo-date-fixtures.json` or `manifest.json`, it runs
  `generate.ts --capture-ios --capture-parity-ios` in a clean checkout of
  that commit.
- An all-fresh set (every entry in `capture-status.json`) is force-pushed to
  the orphan **`marketing-ios`** branch as one parentless commit:
  `source/ios-*.png`, `source/parity/ios-*.png`, `capture-status.json` and
  `revision.json` (the commit and the git ids of those paths). A partial set
  is never pushed: it would pin stale shots to a revision they don't belong
  to, and the run fails, naming each stale shot. The Mac job holds no write
  token: it uploads the set, and a job on `ubuntu-latest` pushes it. Don't
  commit to that branch by hand.
- After an all-fresh iOS set, it takes the Mac App Store windows as a step
  of its own (`generate.ts --capture-mac`, into `source/mac/`): the DEBUG
  macOS app on the `today`, `composer` and `settings` routes with
  `-NylonRealWindow YES`, each window taken at 2× with `screencapture`.
  They run in a macOS VM, which is logged in and at 2×
  (`scripts/foreman/README.md`, "The Mac VM"). They're pushed
  beside the iOS shots only when all six are fresh; a Mac failure pushes
  the iOS set without them.
- Then it dispatches `marketing.yml` (`strict=false`), worked or not.

`marketing.yml` has no Xcode steps. It fetches `marketing-ios` into
`src/marketing/source/` and runs with `MARKETING_SKIP_IOS=1`, which never
starts a simulator: a missing iOS shot reads `missing`. Its `ios-shots` job
compares `revision.json` with the deployed commit's ids. After a deploy that
changed the app and isn't captured yet, the `workflow_run` trigger skips
publishing with a notice, and `ios-captures.yml`'s dispatch publishes once
both halves are fresh. Otherwise it publishes, with a warning if the iOS set
is an older revision's.

So if Neon is offline, or `ios-captures.yml` is disabled, the web
shots don't publish after a deploy that changed the app, until someone
dispatches `marketing.yml` by hand (Actions → Marketing → Run workflow, with
`strict` off, to publish over the older iOS set). A capture run waits up to
300 minutes for the Mac's lock, which London's builds share.

To recapture by hand: Actions → Capture iOS marketing shots → Run workflow.
A hand dispatch of `marketing.yml` runs `strict` by default, so a fallback
fails rather than passing quietly.

## What gets captured

What gets captured is listed in `src/marketing/manifest.json`. Its one
`timeZone` pins the browser (`timezoneId`), the simulators
(`SIMCTL_CHILD_TZ` on launch) and the seeded user, so every shot shows the
same weekday and date.

- **Web** signs in with Clerk's testing helpers and shoots desktop (1440×900)
  and phone (390×844) in light and dark. `generate.ts` applies the local D1
  migrations and writes the demo data (`src/shared/src/seed-account.ts`, which
  mirrors the iOS sample data and is shared with the web smoke suite in
  `src/web/e2e`) itself, inside the best-effort web phase — the seed needs the
  capture account's Clerk id, so there's no separate workflow step.
- **iOS** needs no account. It launches the DEBUG build with
  `-NylonScreen <route>` (plus `-NylonDark`), which skips sign-in and draws
  in-memory sample data, on a simulator the script creates for itself
  (6.9" iPhone). On the mini, with DerivedData in
  `~/.foreman/derived/marketing` (`MARKETING_DERIVED_DATA`).
- `--web` writes the composite (browser + iPhone), a raw
  App Store set in `output/app-store/` (uploaded as a workflow artifact;
  App Store Connect upload is manual), with the Mac set in `mac/`: each
  captured window on a flat token-coloured desktop under a drawn menu bar
  with Nylon's icon, 2880×1800 (`mac-shots.ts`, `manifest.mac`; missing
  windows are a warning, not a failure), and WebP stills for the web landing page
  in `output/landing/`, which `marketing.yml` uploads as the
  `landing-images` artifact (with `revision.txt`, the captured commit); the
  foreman's weekly `landing` routine copies it over
  `src/web/public/images/landing/` in a refresh PR (`routines` skill). Which
  still is cut from which capture, and the size the page shows it at, is
  `src/shared/src/landing-media.ts`; `landing.ts` writes each at 1× and 2×.
  The feature rows' web states are `landing-states.ts`, captured beside the
  desktop shot as `web-landing-<state>`; a missing one only warns.
  The looping clips over those stills (the hero and the five feature rows)
  are `landing-clips.ts`: a scene per clip, its steps at fixed times so
  Keyboard first's keycaps can light in step (`LANDING_CLIPS` in
  `landing-media.ts` holds the times). Chromium's screencast only sends
  frames at CSS-px size, so clips are recorded on a 2880×1800 page at 1×
  with the document zoomed to 2 (`clipPageSetup`, which also halves the
  palette's `16dvh` top back). `encodeClip` needs `ffmpeg` with libx264 and
  writes `clips/<clip>-<mode>[@2x].mp4` and a first frame in source/;
  `writeLandingClips` copies the MP4s to `output/landing/` and makes the
  WebP posters. No ffmpeg, or a failed scene, only warns. `marketing.yml`
  installs ffmpeg with Homebrew, best-effort.
- **The iPhone clips** (#1081) play in the phone layout for Add in one
  motion and The open todo, over iPhone stills cut to 330×716 (H.264 needs
  even sides). `LANDING_CLIPS` entries with an `iphoneTest` are UI tests in
  `LandingClipsUITests.swift`, not scenes. `--capture-ios` records each,
  after the stills, with `sim-recorder.ts` (the recorder fix-shots.ts uses),
  in light and dark, on the `-NylonScreen` sample data with `-NylonTouches
  YES` (a DEBUG touch mark, `TouchMarks.swift`). `ios-clips.ts` encodes them
  into `source/clips/`, which rides to `marketing.yml` on `marketing-ios`.
  A clip that fails only warns and stays out of `capture-status.json`, so it
  never holds the iPhone set back. The tests find their targets in a
  rehearsal and tap coordinates while recording, because an element lookup
  takes seconds on the Mac and would stall the clip.
- `--parity` (never part of `--all`) captures `manifest.parity`'s screens on
  iOS and web at the same logical size and writes
  `output/parity/parity-{light,dark}.png`, each screen an "iOS | Web" pair.
  It uses simulators of its own ("Nylon Parity …"), is uploaded from
  `marketing.yml` as the `parity-sheet` artifact, and is never published.
  `--capture-parity-ios` takes only its iOS half, with no Clerk: the mini
  runs that, and the hosted `--parity` uses those shots.

## Audit

`audit.ts` runs axe and the layout checks (row movement on done, 44px
targets, focus, Escape, 200% zoom, reduced motion) against a running,
seeded dev server: `MARKETING_WEB_URL=http://127.0.0.1:<port> npx tsx
audit.ts`.
