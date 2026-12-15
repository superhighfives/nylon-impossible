---
name: feedback-flow
description: How nylon-impossible's in-app feedback becomes issues, and how the foreman triages and fixes them. Use when working on a `feedback`-labelled issue or its PR, POST /feedback or the apps' Send feedback, the `auto-fix` label, the feedback-assets branch, or the Before | After fix-shots (.fix-shots/plan.json, src/marketing/fix-shots.ts).
---

# Feedback issues

Issues labelled `feedback` + `platform:*` are filed by the apps' admin-only
**Send feedback** (`POST /feedback`), with the owner's token. Their
screenshots are committed to the orphan **`feedback-assets`** branch — never
merge it, rebase it onto `main`, force-push it or delete it, or every old
issue loses its images. Spec: #566 (and, before it,
[2026-10-21-feedback-inbox](https://github.com/superhighfives/nylon-impossible/blob/02f8c45b3ba52896a25bde813cfd2b0a05ef9fb1/plans/done/2026-10-21-feedback-inbox.md)).

## The foreman owns them

A report is just another way for work to reach the foreman
(`scripts/foreman/README.md`, "Feedback"). There's no workflow for it on
GitHub any more: `feedback.yml` and the `feedback/*` branches are retired.

- **`auto-fix` is the go-ahead.** The API adds it to admins' reports; on
  anyone else's, the owner adds it after reading. It counts only if the
  label's latest event is the owner adding it, because the report becomes
  the prompt.
- **An issue someone else opened on GitHub** needs only the owner's
  `auto-fix`; the foreman adds `feedback` when it triages it. It's cleared
  as it was when labelled: if its body (`lastEditedAt`) or title (a
  `renamed` event) changed after that, by anyone, it's skipped with one
  alert to the owner and nothing on the issue, until the owner takes
  `auto-fix` off and puts it back. The prompt is that checked read, the
  images pasted into its body, and only the owner's, `nylon-foreman`'s and
  Claude's comments; never its `feedback-assets` links or other people's
  comments or images.
- **Intake.** Each run, the foreman takes the oldest cleared report it
  hasn't handled (not on the board past Ideas, no `spec` or
  `needs-decision`, no open PR) ahead of any Ready item.
- **Triage.** Claude reads the report, its screenshots and the owner's,
  `nylon-foreman`'s and Claude's comments, and decides:
  - **Clear** (one observable problem, its fix evident, a contained
    change): it posts a **Light spec** comment and builds the fix straight
    away, on `foreman/<n>-<slug>`, as a ready-for-review PR that
    `Closes #n`. The item goes to In progress, then In review.
  - **Unclear, or bigger than a fix:** it writes a spec into the issue body
    (the report stays under **Problem**) and posts its questions. The
    foreman adds `spec` and `needs-decision` and moves it to Define (which
    the board may still show as "Specced" until the owner renames it). The
    owner's replies start spec runs, as for any spec (`prd` skill), and
    `needs-decision` comes off once **Open questions** reads "None.". The
    foreman then moves it to Ready, and it's built like any other item.
    For someone else's issue the spec goes on a **new issue** opened by
    `nylon-foreman`, with the report quoted under **Problem** and a link
    back; the original gets "Tracking this in #m" and keeps its text, and
    #m's PR says `Closes #m, closes #n`.
- **After that it's the foreman's ordinary loop:** review rounds until 🟢,
  then the merge gate (CLAUDE.md, "Merging"). The owner tries the fix once
  it's live, from the PR's **Try it** section. The operator leaves
  `control-room-review` findings on these PRs to the foreman.

When the foreman's Mac is off, reports wait. There's no hosted fallback.

## Fix shots

On Apple platforms the PR's **Try it** section gets a **Before | After**
table. Claude writes `.fix-shots/plan.json` and doesn't commit it or capture
anything itself:

```json
{"shots": [{"device": "iphone", "screen": "<route>", "dark": true, "note": "<what to look at>"}]}
```

`device` is `iphone` (a simulator) or `mac` (the Mac binary's own
windows, e.g. `menubar`). At most 4 shots, on `-NylonScreen` routes (listed at the top of
`src/ios/Nylon Impossible/Nylon Impossible/Views/Shell/ScreenRoute.swift`),
in the report's appearance.

### Videos

If the fix is on the iPhone and a still can't show it (a gesture, timing,
a sync in progress), add a UI test and name it in the plan's `videos`,
beside any shots or instead of them:

```json
{"videos": [{"device": "iphone", "test": "PullToRefreshUITests/testPullingTheChipRowDownDoesNotRefresh", "note": "<what to look at>"}]}
```

At most one, `iphone` only, `Class/testMethod` in `Nylon ImpossibleUITests`.
The foreman runs it on both sides and records it from a marker to the end
of the test, as a GIF (about 9s) in a video row under the stills. The
before side runs main's app with the branch's UI tests, so a new test
exists there.

- **Reproduce the state in the report's screenshot,** not the obvious one.
  Look at where the problem appears before writing the test: #416's
  spinner was in the list-chip row above the keyboard, with the composer
  focused, and two hosted trials of a plain list pull showed nothing.
- A `NylonUITestCase` subclass that `launch`es a `-NylonScreen` route
  (sample data, no account), as `PullToRefreshUITests` does.
- Just before the gesture, `print("FIX-SHOTS-GESTURE")`, `fflush(stdout)`
  (a piped stdout holds it otherwise) and `sleep(3)`: recording starts when
  the line appears, and the pause gives the recorder time to start.
- Waits that are only there for the picture (a keyboard, an animation) are
  generous and don't fail the test: `_ = x.waitForExistence(timeout: 15)`.
- An assertion is welcome when a query can see the bug, but don't keep one
  that passes with the bug on screen. A failure on the branch shows in the
  row ("The test failed on this branch."); one on main's side is expected.

If neither a still nor a video can show the fix (copy in an error path no
route reaches, data that isn't in the sample), write
`{"skip": "<one line why>"}` instead.

### How it's captured

After the run, the foreman saves the plan in the PR's **Try it**, in a
hidden comment between `<!-- fix-shots:start/end -->` markers, under
"Queued: **Actions → Fix shots** takes them on `nylon-mac`." It then
dispatches `.github/workflows/fix-shots.yml` for the PR's head (#1010). The
foreman's own Mac takes no shots.

The workflow runs `src/marketing/fix-shots.ts` on `nylon-mac`, in a checkout
of `main`: `capture --as after` with the branch's `src/ios`, `--as before`
with main's (the scripts stay main's), then `report`. Mac shots run in the
runner's VM. The PNGs and GIFs go to `feedback-assets` under
`fixes/<issue>/<sha>/`, in a commit added on top (never forced). The table
replaces the queued section, with the plan still in its hidden comment and
a link to the run's log under it. Its shell is `.github/scripts/fix-shots.sh`
(README, "Neon").

- **It's best-effort,** like the marketing captures (see the
  `marketing-screenshots` skill): a shot or video that fails reads "not
  captured", and the note says how many. Never make it fail the run or a
  PR's checks. A video also needs `ffmpeg` on the runner's PATH; the raw
  recordings are deleted once the GIF is made.
- **The merge waits for it:** while a `Fix shots` run for the PR's head is
  queued or running, up to 90 minutes. How it ended doesn't matter.
- **Retakes:** any push that changes `src/ios` on a PR with a saved plan
  (a review round's, the operator's, the owner's) reaches the workflow's
  `retake` job. It dispatches a new run when `src/ios` changed since the
  commit the table shows. `foreman.sh shots <pr>` dispatches one by hand.
- The simulator helpers it shares with `generate.ts` live in
  `src/marketing/simulator.ts`.
