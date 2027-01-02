# Foreman

The foreman turns the **Nylon** project board, and the owner's feedback
reports, into pull requests without a local session, and runs the routines
(below). It runs as a launchd job every 10 minutes on `n1`, the MacStadium Mac, as
its own `foreman` user with nobody logged in ("Running it"). It moved there
from the owner's Mac mini on 2026-12-18. It takes no
screenshots and runs no simulator: the Apple jobs run in Actions on
`nylon-mac` ("Neon").

It acts on GitHub as its own machine account, `nylon-foreman` (below), so
the PR history shows who did what.

## Who's who

| Name | What it is |
| --- | --- |
| **foreman** | This script. Builds from the board, opens PRs, runs review rounds, merges. |
| **operator** | Watches one PR: answers comments, fixes CI, rebases, says when it's ready. A CLI from the owner's dotfiles and a skill from their skills repo. Its comments start with 🎛️. It was called **pastor**, and its old comments start with 🐑. |
| **dispatch** | The foreman routine that starts an operator on every agent PR and stops it when the PR closes. It was called **shepherd**. |
| **control-room** | The owner's baseline rules, and `control-room-review`, the reviewer whose 🟢 the foreman merges on. |
| **`nylon-foreman`** | The GitHub account all of the foreman's work acts as, including the operator's comments and pushes on agent PRs. Local sessions act as the owner. |

Each tick:

1. **Merge.** For each open `foreman/*` PR by `nylon-foreman`, run the merge
   gate. Merge if it passes. A merged PR whose body closes its issue
   (`Closes #n`) sets the issue to Done. One that says `Part of #n` puts it
   back in Ready with a comment, so the rest gets built (#689 closed with its
   second half unbuilt). If the only thing stopping it is a guarded
   area, label it `owner-merge`, comment once, and send an alert. If its
   review is 🟡 or 🔴, run a review round (below). A merge alerts with a
   link to the PR's **Try it** section, for the owner to try it once it's
   live.
2. **Tidy.** Remove worktrees whose PR has merged or closed. The UI tests
   and the marketing captures run in Actions now ("Neon", below).
3. **Spec.** Turn every draft in **Define** into an issue labelled `spec`,
   label `spec` on the owner's open issues there without it, then draft or
   revise at most one spec (below).
4. **Routines.** Run the routines that are due: the shell ones, and at most
   one model-driven one (below).
5. **Waiting on you.** Put `waiting-on-owner` on exactly what's waiting on
   the owner, and take it off everything else (below). This runs before the
   PR limit, so it happens every tick.
6. **Feedback.** Builds and triages run as background jobs (below), up to 3
   at once. While there's room, start a triage of the oldest new feedback
   report the owner has cleared (below): a report goes ahead of Ready items.
7. **Build.** Fill any room left with the first **Ready** issues in board
   order whose spec passes the check (below), one build each.
   - It runs headless `claude` in a fresh worktree, with the issue body and
     the trusted comments as the prompt.
   - The result is a PR, with a **Try it** section, which then goes to In
     review and gets an operator watching it, and its before/after shots if it
     changes the Apple app (below).
   - Or the result is a question: the issue gets `needs-decision` and goes
     back to Define.

## Background jobs

A build or a triage runs for up to two hours, and a tick that waited for it
did nothing else: no merges, review rounds or specs, and no second build
(#802). So the tick starts each one as `foreman job build|triage <n>` in the
background and returns.

- **Room.** At most 3 jobs run at once (`FOREMAN_MAX_JOBS`), and a running
  job counts toward the limit of 5 agent PRs, since it will open one.
- **Locks.** A job holds `~/.foreman/jobs/<n>/`, with its pid and its kind
  (`build` or `triage`), and removes it when it ends. A manual `foreman
  build` or `triage` holds one too. A tick skips an issue whose job is still
  running, and leaves that job's worktree alone.
- **Killed jobs.** A job removes its folder on every exit but a signal's, so
  one whose process has gone was killed (a reboot, out of memory, SIGTERM or
  SIGKILL) before its failure branch ran. A folder with no pid yet counts as
  running for a minute, while its job starts. The tick runs it then, once
  (#899). With an open PR, the issue goes to In review. Without one, a build
  gets `needs-decision`, a comment and an alert and goes to Define. A triage
  gets the same and goes to Ideas, and its marker is cleared. An item In
  progress with no job folder is left alone: the owner's own sessions put
  items there too.
- **The tick lock.** `~/.foreman/lock` is a symlink to the pid of the tick,
  or of the manual build, triage or routine, that's running. It's made
  with its pid in one step, so it's never there without one, and it's busy
  while that pid is alive. A stale one is broken under `~/.foreman/lock.break`
  (a link to the breaker's pid), so two takers can't both break it, and an
  exit removes the lock only if it's the exiting process's.
- **Process group.** Each job runs in its own process group. When a tick
  exits, launchd kills what's left in the tick's group, and the job has to
  outlive it.
- **Shared clone.** Jobs make their worktrees from the one clone. A build
  whose worktree can't be made (a fetch that lost a race for a ref lock) goes
  back to Ready for the next tick.
- Two builds that change the same files open conflicting PRs. The second
  one's operator rebases it.

## Headless runs

`claude -p` exits when the model ends its turn, and anything it left in the
background dies with it. So every run the foreman starts (builds, triages,
review rounds, spec runs and routines) goes through one launcher,
`headless`, which sets `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` and
`BASH_MAX_TIMEOUT_MS=3600000`: nothing goes to the background, and a Bash
call may run for an hour in the foreground. The build, triage, round and
spec prompts say the same in `headless_rules`.

A build, triage or review round that still ends with none of its outcomes
(a PR or a question; a PR or a spec; a push or a question) is resumed once:
`claude -p --resume` on the session the first run started, in the same
worktree, with its own timeout. The retry is quiet, a `retried` event and a
log line. If it ends with nothing too, the foreman fails it as before, and
the comment names both logs. A run the timeout killed (exit 142) isn't
retried, and spec runs and routines never are.

## Specs

The template and the rules for arguing it are in the `prd` skill
(`.claude/skills/prd/SKILL.md`). Specs are argued in the **Define** column.
The board may still show it as "Specced" until the owner renames it in the
board settings: each run reads which of the two the board has
(`spec_column`), and stops if it has neither.

**From a draft.** Drag a draft card from Ideas to Define to have it specced.
On its next tick the foreman converts it into an issue in this repo
(`convertProjectV2DraftIssueItemToIssue`), which keeps its board item and so
its column. The title stays; the draft's text is quoted under `## Problem`,
and it's labelled `spec`. It's `nylon-foreman`'s issue, so its draft run and
the owner's replies work as below. Every waiting draft converts on the same
tick, since that takes no model; their spec runs still go one per tick.
Drafts anywhere else, Ideas included, are left alone, and the foreman and the
scout never move one out of Ideas: agents add ideas, and the owner picks
which get specced.

An open issue of the owner's in Define without `spec` gets it the same way,
so its next pass is a draft run, which rewrites the body into the template
and keeps what was there under Problem.

**The check.** Before building, the foreman reads the issue body. Every spec
needs `## Problem`, `## Acceptance criteria`, `## How to verify`,
`## Open questions` and `## Decisions`; a `kind:feature` also needs
`## Outcome`, `## Behaviour`, `## Non-goals` and `## Principles`. **Open
questions** must read exactly `None.`. If not, the issue gets `needs-spec`, a
comment listing what's wrong, and goes back to Define, and the foreman
tries the next Ready issue. A spec that passes loses `needs-spec`.

**Drafting and revising.** Open issues labelled `spec`, by the owner or
`nylon-foreman`, in Ideas or Define, get a spec run:
- a **draft** the first time the foreman sees one. An issue with no `kind:*`
  label gets one here: the run picks exactly one of `feature`, `fix`,
  `refactor`, `a11y`, `test` or `chore`, writes the spec to that kind's
  sections and names it in `~/.foreman/specs/<issue>.kind.json`, and the
  foreman adds the label. The owner can change it;
- a **revision** each time the owner comments after that. Only the owner's
  comments start one; the prompt includes the owner's, `nylon-foreman`'s and
  `claude[bot]`'s.

Claude writes the spec into the issue body, posts its questions as a
comment, and doesn't touch code. It settles implementation calls itself
(naming, file layout, tests, internal shapes) and records them under
**Decisions** as `(foreman)`; it asks the owner only about what they'd
notice (the `prd` skill has the list). After the run you get an alert:
either it has questions for you, and stays in Define, or it has none left,
and the foreman moves it to **Ready** (a `spec_settled` event) so the build
pass takes it. One run per tick, and one per reply, even if it fails: the id
of the reply it answered is kept in `~/.foreman/specs/<issue>`.

A spec can also settle without a run, when the owner edits **Open
questions** to "None." in the body. Every tick, the foreman checks the spec
column for those and moves them to Ready the same way. It skips one with a
reply no run has answered yet, since that run comes first.

## Feedback

Reports from the apps' **Send feedback** are issues labelled `feedback` and
`platform:*`, filed with the owner's token. `auto-fix` is the go-ahead: the
API adds it to admins' reports, and the owner adds it to anyone else's.

**Intake.** A report is triaged when it's open, the owner's, labelled
`feedback` and `auto-fix`, and:
- the owner added `auto-fix` (the label's latest event is theirs; anyone
  else's is ignored, and logged);
- it isn't in hand already: not on the board past Ideas, no `spec` or
  `needs-decision`, no open PR for it, and not triaged before
  (`~/.foreman/feedback/<issue>`).

**Anyone else's issue** is cleared by the owner adding `auto-fix` alone
(the same rule: the label's latest event is the owner adding it). It
doesn't need `feedback`, which only the API adds; the foreman adds it when
triage starts. It's cleared only as it was then:

- One GraphQL read returns its title, body, `lastEditedAt` and author. If
  `lastEditedAt`, or a `renamed` event on the events page `owner_added`
  reads, is later than the owner's `auto-fix`, it's skipped (`edited_since`),
  whoever made the edit, the owner included. Each skip is logged; the
  `feedback_skipped` event and one alert go out once per issue and edit, and
  nothing is posted on the issue. It isn't marked as triaged, so taking
  `auto-fix` off and putting it back clears it on the next tick.
- The triage job checks again, and builds the prompt from the same read
  (`~/.foreman/feedback/<n>.report.json`), so an edit made after the check
  can't get in. The prompt says who opened it, and tells the run not to
  re-read the issue.
- Images pasted into that body (`user-attachments/assets/<id>`, fixed files)
  are fetched. Its `feedback-assets` links aren't, nor anything in anyone's
  comments but the owner's.

The owner's own reports keep needing `feedback` and `auto-fix`, with no edit
check: they're filed with the owner's token and only the owner can edit them.

Oldest first, one per tick, ahead of Ready items: a report is the owner
saying "this is wrong now". `foreman triage <n>` does one now, with the same
checks, and refuses an outside issue that's changed since its label.

**Triage.** Claude runs in a fresh worktree on `foreman/<n>-<slug>`, with the
report's screenshots fetched into `.feedback-assets/` and the trusted
comments in the prompt. Images pasted on GitHub into the owner's issue body or the
owner's comments (not the foreman's or `claude[bot]`'s) (`github.com/user-attachments/assets/<id>`) are fetched too, into
`.feedback-assets/user-attachments/<id>.<ext>`, for spec runs and builds
as well. It decides:
- **Clear** (one observable problem, its fix evident, a contained change):
  it posts a **Light spec** comment (problem, acceptance criteria, how to
  verify) and builds the fix as it would any Ready item. The PR is ready for
  review and `Closes #n`; the issue goes In progress, then In review.
- **Unclear, or bigger than a fix:** it writes a spec into the issue body and
  posts its questions. The foreman adds `spec` and `needs-decision` and moves
  it to Define. From there it's the spec argument below: the owner's replies
  start revisions even though it has `needs-decision`, which comes off when
  **Open questions** reads "None."; then it goes to Ready and is built. One
  whose triage spec has no questions at all goes straight to Ready.
  For **anyone else's** issue the run doesn't touch it: it writes the spec,
  a title, a kind and its questions to `~/.foreman/feedback/<n>.spec/`, and
  the foreman opens a new issue as `nylon-foreman` (`tracking_issue`), with
  the report quoted under **Problem** and a link back, labelled `spec` and
  `feedback` (plus `needs-decision` while it has questions), in Define. The
  original gets "Tracking this in #m." and keeps the reporter's text. #m's
  body ends with `<!-- foreman: tracks #n -->`, so its build's PR says
  `Closes #m, closes #n`. Every spec stays in an issue only the owner and
  the foreman can edit.
- **Neither** (a failed run, even after its retry): `needs-decision`, a
  comment with both logs' paths, and back to Ideas. Removing `needs-decision` triages it again.

Feedback PRs are ordinary `foreman/*` PRs: the same rounds and gate.

## Before/after shots

A build or triage that changes the Apple app leaves `.fix-shots/plan.json`
(the `feedback-flow` skill): the `-NylonScreen` routes that show the change.
The foreman takes no shots itself (#1010). After the run it:

- saves the plan in the PR's **Try it**, between
  `<!-- fix-shots:start/end -->` markers, in a section that reads "Queued:
  **Actions → Fix shots** takes them on `nylon-mac`." The plan is in a
  hidden comment there;
- dispatches `.github/workflows/fix-shots.yml` with the PR's number and head
  commit.

The workflow ("Neon", below) takes the shots with
`src/marketing/fix-shots.ts`, in a checkout of `main` with only the PR's
`src/ios` swapped in, and puts the Before | After table in place of the
queued section. A note under the table links the run's log. The images go to
`feedback-assets` under `fixes/<issue>/<sha>/`, in one commit on top, never
forced.

It's best-effort. A shot that fails reads "not captured", and the note says
how many failed. A run that fails never fails a PR's checks or stops a merge.
The merge gate waits while a run for the PR's head is queued or running, up
to 90 minutes, so the merge alert's **Try it** has the table ("The merge
gate").

**Retakes.** Any push that changes `src/ios` on a PR with a saved plan
retakes them, whoever made it (a review round, the operator, the owner). The
workflow's `retake` job runs on the push, compares the head with the commit
the table shows, and dispatches a run for the head if `src/ios` changed. It
always passes in seconds. `foreman shots <pr>` dispatches a run for the PR's
head by hand.

## Apple jobs

None run here any more. The UI tests and the marketing captures moved to
`nylon-mac` in December 2026 (#844), and the before/after shots followed
(#1010; "Neon" below). So the foreman's Mac needs no simulator, Tart, VM,
Screen Recording grant or login session. It still isn't a GitHub Actions
runner: the repo is public, and a runner there would run strangers' PRs on
the machine that holds the token.

**Disk.** Agents still build the apps.
- Agents' xcodebuild runs (builds, triage, rounds, specs, routines) go in
  `~/.foreman/derived/wt-<worktree>`: `headless` sets
  `FOREMAN_DERIVED_DATA` to it, and the shared prompt rules say to pass it as
  `-derivedDataPath`. Without one, Xcode makes a ~4GB folder in its default
  DerivedData for each worktree path, which nothing deletes (#960). The
  folder goes with its worktree (`rm_worktree`, and each tick's cleanup
  catches any whose worktree has gone). The same cleanup removes anything
  else in `~/.foreman/derived`, such as the `fix-shots-ios` and
  `fix-shots-mac` folders from before #1010.
- With under 20GB free (`FOREMAN_WARN_FREE_GB`), each tick warns: an alert
  and a `disk_low` event, once a day, naming the free space and the size of
  Xcode's default DerivedData. The digest lists it.
- What the shots left here before #1010 goes in the first tick after it:
  `~/.foreman/jobs/ios-lane` and `shots-<pr>`, and the `shots-<pr>`
  worktrees. `~/.foreman/bin/NylonCapture.app` (the capture helper) stays until
  someone deletes it.

### The Mac VM: Mac shots on `nylon-mac`

The Mac shots need a logged-in session at 2×, and a headless Mac has
neither. Its only screen is 1×, and ScreenCaptureKit fails while the session
is locked (-3811). So they run in a macOS VM, whose own session is logged in
at 2×. On `nylon-mac` it's the runner user's `nylon-capture` VM.

- **How it runs.** `ios-captures.yml` (`generate.ts --capture-mac`) and
  `fix-shots.yml` start the VM with `tart run --no-graphics` and wait up to
  90s for its guest agent. They then pass `NYLON_MAC_VM` and `NYLON_TART` to
  the script. `src/marketing/mac.ts` then runs every step through
  `tart exec`. It copies in the app and the window finder (compiled on the
  host, as the guest has no Xcode), and the guest's own `screencapture`
  takes the window. Each job stops the VM at its end, so it uses its 8GB of
  memory only during a capture. Without a patched Tart or a VM,
  `fix-shots.yml` still passes the VM's name, so each Mac shot fails with
  the reason; `ios-captures.yml` falls back to the host's screen.
- **The 2× check.** Before the app is built or copied, `mac.ts` reads the
  guest's scale. At anything but 2×, each Mac shot fails with "the Mac VM …
  is at 1×, not 2×", and the run goes on (shots are best-effort). If the VM
  doesn't answer, each shot fails with "didn't answer"; the shots never fall
  back to the host's locked screen.
- **Why a patched Tart.** Tart's points mode copies the density of the
  host's main screen, which is 1× when it's headless. Its pixels mode is
  fixed at 72 ppi, which is also 1×. The patch makes pixels mode read
  `TART_DISPLAY_PPI`, and the workflows start the VM at 220, a Retina
  density. The guest then runs at 2× on a 2880×1800 display, whatever is
  plugged in. The VM has no internet. Only the host reaches it, and its
  login is the base image's `admin`/`admin`.
- **Setting it up, once.**
  1. `brew install openai/tools/tart`, then
     `tart clone ghcr.io/cirruslabs/macos-golden-gate-base:latest nylon-capture`
     and `tart set nylon-capture --display 2880x1800px`.
  2. Build the patched Tart from the same version (2.42.0 here):
     `git clone --depth 1 --branch 2.42.0 https://github.com/openai/tart.git ~/repos/tart`.
  3. In `Sources/tart/Platform/Darwin.swift`, change `pixelsPerInch: 72` to
     `pixelsPerInch: Int(ProcessInfo.processInfo.environment["TART_DISPLAY_PPI"] ?? "") ?? 72`.
  4. In `Sources/tart/CI/CI.swift`, change `"${VERSION}"` to the version,
     `"2.42.0"`. A build from source otherwise calls itself `SNAPSHOT`, and
     the guest agent then never answers: every `tart exec` hangs.
  5. `swift build -c release --product tart`, then put the binary in
     `~/.local/tart/tart.app/Contents/MacOS/` (the workflows' `TART_PATH`), with
     `Resources/Info.plist` as `Contents/Info.plist`.
  6. Sign it:
     `codesign --sign - --entitlements Resources/tart-dev.entitlements --force ~/.local/tart/tart.app`.

  After a Tart update, rebuild it the same way. A VM started by any other
  Tart is 1×, and the 2× check says so.

### Neon: UI tests, marketing captures and before/after shots (#844, #1010)

The UI tests, the marketing captures and the before/after shots run in
GitHub Actions on `nylon-mac`, a self-hosted runner on a MacStadium Mac mini
(M1, 16GB, 1TB). The runner holds no foreman token. The foreman doesn't run
them any more, posts no `foreman/ios-ui-test` status, and doesn't push
`marketing-ios`.

- **Who runs there.** The runner's only custom label is `nylon-mac`, never
  bare `self-hosted` (#541). Every job on it has an `if:` that allows only
  `main`'s pushes, hand runs, `ios-release.yml`'s call, and same-repo PRs by
  the owner or `nylon-foreman`, as the foreman's lane did. A dispatched
  `fix-shots.yml` run has no PR in its event, so its `check` job reads the
  PR from the API and applies the same rule first. A fork's PR can
  change the workflow file itself, so the repo also requires approval for
  fork PR workflows from all outside contributors.
- **One job at a time.** London (`superhighfives/london`) shares the Mac
  with its own runner. Every job takes `/Users/Shared/neon.lock` first and
  releases it at the end, pass, fail or cancel
  (`neon-lock`, installed on the Mac by superhighfives/neon, the same script London uses). It's a directory
  with an `owner` file (repo, run URL, job, start time), renamed into place.
  A job waiting for it logs the holder every 30 seconds. One older than 6
  hours is stale and is taken over, with a log line (a killed runner can't
  release it, and London's longest build is 240 minutes). Both runners run
  as the same user, since `/Users/Shared` won't let one user remove
  another's lock.
- **Warm, not dirty.** Every job starts from a clean checkout. DerivedData
  is in `~/nylon-derived/<job>` (`ui-test`, `captures-ios`, `captures-mac`,
  `fix-shots-ios`, `fix-shots-mac`),
  and after each job the least recently used folder goes while the total is
  over 30GB (`neon-derived`, also installed by superhighfives/neon), with the size in the log.
  The UI tests' simulator, `Nylon CI iPhone`, stays booted between jobs.
- **UI tests** (`ios-ui-test.yml`). On every push to `main` and every PR
  that changes the iOS paths (`src/ios`, `src/shared/design`,
  `src/shared/src/todo-date-fixtures.json`, or the workflow itself). Without
  `NYLON_SLOW_SIMULATOR`, so the timing checks run in full, with
  `-retry-tests-on-failure -test-iterations 2`. The job waits up to 300
  minutes for the lock, then has 60 for the tests. A newer push to a PR
  cancels the older run. `ui-test-ok`, on `ubuntu-latest`, reports on every
  PR: "No iOS change" passes, an iOS change from a fork or anyone but the
  owner, `nylon-foreman` and Dependabot fails with "Not run: only the
  owner's, the foreman's and Dependabot's PRs run on the Mac", and otherwise
  it takes the Mac job's result. `ios-release.yml` still calls it before a release.
- **The gate** waits while a PR's head has no `ui-test-ok` check run in its
  rollup (`wait: ui-test-ok not reported`), so it can't merge in the gap
  before the job reports (#611). Once it's there, the all-green rule needs
  it to pass. A long London build delays a merge but never skips the tests.
  A PR opened before #844 merged has no `ui-test-ok`, and waits for a new
  push.
- **Marketing captures** (`ios-captures.yml`). On a push to `main` that
  changes the iOS paths or `src/marketing/manifest.json`, and by hand; one at
  a time, a newer merge queued behind the older. `generate.ts --capture-ios
  --capture-parity-ios`, then, if that set is all fresh, `--capture-mac` in
  the patched Tart VM ("The Mac VM", above, set up on that Mac the same
  way). A Mac failure never holds the iPhone set back (#864). The Mac job
  uploads the set as an artifact and holds no write token. `publish`, on
  `ubuntu-latest`, force-pushes it to the orphan `marketing-ios` branch as
  one parentless commit (`capture-status.json`, `revision.json`, `source/`),
  then dispatches `marketing.yml` with `strict=false`. A set that isn't all
  fresh isn't pushed, and the run fails with each stale shot named;
  `marketing.yml` is still dispatched, to publish the web shots with the
  last good iOS set.
- **Before/after shots** (`fix-shots.yml`, #1010; "Before/after shots",
  above). Dispatched with a PR number and its head commit, by the foreman
  after a build, by `foreman shots <pr>`, and by the workflow's own
  `retake` job.
  - `check`, on `ubuntu-latest`, reads the PR and its saved plan.
  - `capture` takes the lock. It checks out `main`, swaps in only the PR's
    `src/ios` (and, for a video, the branch's `Nylon ImpossibleUITests` on
    both sides), and takes the after side first. Mac shots run only in the
    VM, and DerivedData comes from `neon-derived use fix-shots-ios` and
    `fix-shots-mac`. It holds no write token: it uploads the images and
    `report`'s table as an artifact.
  - `publish`, on `ubuntu-latest`, pushes the images to `feedback-assets`
    from a blobless checkout, so none of that branch's images are
    downloaded. It then splices the table into the PR.
  - Runs are grouped per PR, and a newer head cancels an older run. Each
    run is named "Fix shots for #<pr> at <sha>", which is how the merge
    gate finds it.
  - `retake` runs on a PR push that touches `src/ios`, for the same PRs as
    `ui-test`. It's the only job in a PR's checks, so a PR's copy of the
    workflow never runs on the Mac. The shell for all four jobs is
    `.github/scripts/fix-shots.sh`, and `test.sh` tests it. A video needs
    `ffmpeg` on the runner user's PATH, or it reads "not captured".
- **By hand.** Actions → Test iOS UI, Capture iOS marketing shots, or Fix
  shots → Run workflow.

**Setting it up, once** (the owner):

1. Sign in with the credentials in the MacStadium portal, and add an SSH key
   for local sessions.
2. Check the macOS version. Install Xcode 27
   (`.github/scripts/require-xcode-27.sh` checks it), the iOS 27 simulator
   runtime, Bun, Node, `ffmpeg` (for the before/after videos), and the
   patched Tart with its `nylon-capture` VM ("The Mac VM", above).
3. Turn on automatic login for the runner's account, so its session and the
   runner come back after a reboot.
4. Settings → Actions → General: require approval for fork PR workflows from
   **all outside contributors**.
5. Settings → Actions → Runners → New self-hosted runner → macOS, with the
   label `nylon-mac` and no other custom label. Install it as a LaunchAgent
   in the logged-in session, so the simulator has a GUI session.

## After the merge

There's no `verified` any more (owner, 2026-11-10): the gate below is the
whole gate, for every kind, and the owner tries changes once they're live.
Each PR keeps its **Try it** section for that, and the merge alert links to
it. What's wrong is reverted or fixed forward (CLAUDE.md, "Rolling back").
A leftover `verified` label on an old PR changes nothing.

## Waiting on you

The `waiting-on-owner` label marks every issue whose next step is the
owner's, so the board's **Waiting on you** view (a board grouped by Status,
filtered to `label:waiting-on-owner is:open`) is one place to see them, each
in its real column. The foreman sets it and the owner never does: each tick,
`waiting_pass` works the list out again from GitHub and a fresh read of the
board, taken after the tick's other passes have moved things (`owner_waits`), labels what's missing and unlabels what no longer applies,
closed issues included. Nothing remembers it, so whatever ends a wait
(removing `needs-decision`, replying on a spec, merging a PR) takes the label
off on the next tick.

What counts:

| Waiting | Labelled |
| --- | --- |
| An open issue with `needs-decision` (a build or triage that stopped, a feedback spec with questions) | the issue |
| An open `foreman/<n>-*` PR with `needs-decision` or `owner-merge` | `#n` |
| An open `foreman/deps-*` PR with `owner-merge` (a dependency bundle that touches a guarded area) | the PR. It's added to the board in In review, and set to Done once it merges or closes |
| A spec in Define whose Open questions aren't "None.", once the foreman has answered the owner's latest comment (`settle_pass`'s test) | the issue |

A spec with no Open questions section hasn't been drafted yet, and one with an
unanswered reply is waiting on the foreman, so neither counts. Nor does a
stalled PR (below): that's usually CI or the review bot. Only PRs by the owner
or `nylon-foreman` label an issue.

`needs-decision` keeps its job as the "go again" switch for builds, triage and
review rounds; `waiting-on-owner` only summarises it. If any read fails, the
pass changes no labels that tick, since a partial list would strip them from
things still waiting. A bundle that can't be moved on the board (a renamed
column) is logged, and the labels still change. The first time it has something to label, the foreman
creates the label if the repo doesn't have it. `tick --dry-run` logs `would
label` and `would unlabel` instead. The digest's "Waiting on you" section
prints the same list.

## Stalls

Most of the gate's `wait:` reasons have no action in the merge pass, so a PR
can sit on one indefinitely (#563 waited 8 hours on a review that had already
arrived). The foreman times each wait, per PR, in `~/.foreman/waits/<pr>`: when
it started, the head commit, and the reason.

- **The clock restarts** when the reason changes or a new commit is pushed.
  A count or a `(STATE)` changing within the reason (`2 unresolved
  thread(s)` to `1`, `not mergeable (UNKNOWN)` to `(CONFLICTING)`) doesn't
  count as a change, and nor does a failed read (`couldn't …`, `fetch
  failed`) while a clock is running: it keeps timing the reason it had.
- **After 2 hours on the same reason,** you get one alert naming the PR and
  the reason, and a `stalled` event goes to `events.jsonl`. It doesn't repeat
  for that wait. `checks pending` gets **12 hours**, so a slow run never trips
  it, but a required check that never starts does.
- **What's timed:** every other `wait:` reason, including a 🟡 review whose
  round has already answered, the owner's unresolved threads, and a merge the
  gate passed but GitHub refused (`merge refused`).
- **What isn't:** `needs-decision`, `guarded:` (`owner-merge`) and drafts.
  These, and a merge, stop the clock, and so does the PR closing.
- `foreman status` lists each open PR past its threshold as `stalled:`, and
  the daily digest lists them under Problems. `tick --dry-run` writes no
  clock and logs `would alert` instead.

## Red checks

A red check has no action in the gate, so #998 sat on a flaky iOS test for
7 hours (#1000). The merge pass does two things with `checks red`, each at
most once per head commit, and notes which in `~/.foreman/reds/<pr>`:

- **A retry.** If every red check is a job of **Test iOS** (`ios-test.yml`),
  it re-runs the run's failed jobs (`gh run rerun <run> --failed`) and logs a
  `retried` event. The Mac mini's `foreman/ios-ui-test` isn't an Actions run,
  so it isn't retried.
- **A flag.** If checks are red again after the retry, or have been red for
  an hour on the same commit, it adds `needs-decision`, comments with each
  failing job and the tests from xcodebuild's "Failing tests:" list, alerts,
  and logs a `red_flagged` event. Removing the label doesn't bring the flag
  back for the same commit; a new commit starts over.

`tick --dry-run` logs `would re-run` and `would flag` instead.

### A failed TestFlight deploy

Red checks only covers PRs. A merge to `src/ios` runs **Deploy to TestFlight**
(`ios-deploy.yml`) on main. After #1059, its test job failed on a simulator
that timed out, so no build went up and nothing re-ran it (2026-12-27). Each
tick looks at that workflow's latest run on main, and notes what it did in
`~/.foreman/deploy-red`:

- **A retry.** A run that failed on its first attempt has its failed jobs
  re-run (`gh run rerun <run> --failed`). The uploads that were skipped after
  them run too. It logs a `deploy_retried` event.
- **An alert.** If the run fails again, or someone else re-ran it and it
  failed, the owner gets one Discord alert with the run's link, and a
  `deploy_failed` event. A new run starts over.

A run that passed, was cancelled or is still going is left alone.
`tick --dry-run` logs `would re-run` and `would alert` instead.

## Review rounds

`control-room-review` reviews every push. The foreman merges only on 🟢, so
it owns the rounds on its own PRs. The operator leaves those findings alone
(CLAUDE.md says so).

A round starts when a `foreman/*` PR's checks are green and its latest review
is 🟡 or 🔴 on the head commit:

- Claude runs in a detached checkout of the branch, with the review and its
  unresolved threads as the prompt.
- It fixes what's right and replies where it disagrees, then pushes. The
  push brings a fresh review, and the next round starts from that. If the
  push changed `src/ios`, `fix-shots.yml`'s `retake` takes the before/after
  shots again, as for anyone's push.
- The PR gets a `fix-round:N` label for each round.
- Each review gets one round at most. The last answered id is kept in
  `~/.foreman/rounds/<pr>`, as `handed:<id>` once it's waiting on you.

**It hands the PR to you** with `needs-decision`, a comment and an alert when:
- a finding is your call;
- a round pushes nothing, even after its retry, since without a new commit
  there's no new review, so it could never reach 🟢 on its own;
- 3 rounds pass without reaching 🟢.

**Removing `needs-decision` re-arms it.** The next run clears the
`fix-round:*` labels and starts again from round 1 on the latest review.

**What the round sees:** the review, plus only those thread replies written
by the review bot, `claude[bot]` or you. Anyone can reply on a public repo's
threads. Bots are matched by account type as well as name, because GraphQL
drops the `[bot]` suffix. The prompt wraps all of it in a block marked as
data, and tells Claude not to read the PR's other comments.

**A failed fetch doesn't use up a round.** Nothing is recorded until the
checkout exists, so the next run tries again.

## Routines

Scheduled work, run by the tick between the spec pass and building. What
each one is for is in the `routines` skill (`.claude/skills/routines/SKILL.md`).

| Routine | When (the Mini's local time) | Runs |
| --- | --- | --- |
| `dispatch` | every tick | shell |
| `sentry` | nightly, from 03:00 | Claude, read-only, with the Sentry MCP |
| `deps` | Mondays, from 09:00 | Claude, `dependabot-bundle` skill |
| `scout` | Thursdays, from 03:00 | Claude, read-only |
| `digest` | daily, from 08:00 | shell |
| `landing` | Sundays, from 10:00 | shell |

**Schedules.** A routine is due when its latest scheduled time is after its
last run, kept in `~/.foreman/routines/<name>`. So it runs on the first tick
after its time, and once per window however many ticks follow. A live run
counts even if it fails: it alerts, logs a `routine` event with
`outcome: failed`, and waits for the next window. A tick that's late, or a
Mac that was asleep, runs it on the next tick.

**One model-driven routine a tick.** `sentry`, `deps` and `scout` run headless
`claude` in a fresh detached worktree of `origin/main`, within
`FOREMAN_ROUTINE_TIMEOUT` (an hour). If more than one is due, the first in the
table runs and the others wait for later ticks, so a tick can't hold up the
merge pass for hours. `dispatch`, `digest` and `landing` don't use the slot.

**The PR limit.** `deps` and `landing` open PRs, so they count toward the 5
agent PRs. While 5 are open each stays due and runs on a later tick.

**What the model may do.** `sentry` and `scout` run Claude `--restricted`
in `dontAsk` mode with an allow-list (`read_only_args`): reading and
searching their checkout, Sentry's read tools for `sentry`, and writing one
file. Anything else is refused, including the shell, the web, other MCP
servers and the token file, so they can't push, comment or touch the board
however a Sentry error is worded. Their prompts treat GitHub and Sentry text
as data. Each writes its proposals to
`~/.foreman/routines/out/<name>/result.json`. The shell then acts on them:
- **sentry:** each proposal must name a well-formed short ID and be a
  complete `kind:fix` spec apart from its open questions. It's skipped if
  its short ID is in an open issue or one closed in the last 30 days. At
  most 5 are filed, labelled `kind:fix` and `spec`, with the questions as the
  first comment, `0` in `~/.foreman/specs/<n>` (so the spec pass waits for
  the owner's reply), and set to Define. Skips and won't-fix reasons go in
  the event's `note`.
- **scout:** at most 5 draft items, set to Ideas, skipping any whose title
  (ignoring case and spacing) is already on the board or an open issue.

`deps` pushes `foreman/deps-<YYYY-MM-DD>` and opens its PR itself. It isn't
started when there are no open dependabot PRs or a bundle is still open.
Once a bundle has merged, every tick checks the open dependabot PRs. It
closes one only if a merged `foreman/deps-*` PR by `nylon-foreman` names it
and every change it makes outside `bun.lock` is already on main. That's
checked by reverse-applying its diff to main in a scratch index.

**Landing** keeps the web landing page's stills and clips current (#968).
`marketing.yml` cuts them on every run and uploads `output/landing/` as the
`landing-images` artifact, with `revision.txt`, the commit they were
captured from. The routine takes the newest unexpired one from a `main` run
of this repo (`pick_landing_artifact`) and skips it, with the reason in the
event, when:
- a `foreman/landing-*` PR is still open;
- its commit isn't on main, or main changed `src/shared/src/landing-media.ts`
  since (each file's name and size), so a later run is needed;
- the images on main were committed after its commit;
- nothing under `src/web/src`, `src/shared`, `src/ios` or `src/marketing`
  changed between the last commit to `src/web/public/images/landing/` and
  its commit. Every capture is dated the day it's taken, so the files differ
  on every run, and a 6MB commit is only worth it when the app has changed.

Otherwise it copies each `.webp` and `.mp4` over the committed file of the
same name, in a worktree of `origin/main`. It never adds or deletes one: a
still the page doesn't show stays out, and one the run didn't capture keeps
its committed file. If anything changed, it pushes `foreman/landing-<date>`
and opens "Web: refresh the landing page's images (<date>)", with a **Try
it** section. CI's `landing-images.test.ts` checks every file against the
page, and the PR merges on green checks and a 🟢 review like any agent PR.
A dry run downloads and compares, and says what it would push. It writes
nothing to GitHub, but it still fetches main into the clone and makes (then
removes) the `routine-landing` worktree to compare in.

**Dispatch** starts an operator on each open agent PR without a job (a
`com.operator.superhighfives-nylon-impossible-<pr>` plist), with
`--gh-token-file ~/.foreman/github-token`, so the job's comments come from
`nylon-foreman`. A job from before that flag, with no
`OPERATOR_GH_TOKEN_FILE` in its plist, is reinstalled once in the checkout
it already uses. Dispatch uses the build's worktree if one has the branch, or
makes `~/.foreman/worktrees/dispatch-<pr>`. It remembers the jobs it started
in `~/.foreman/dispatch/`, and stops them (`operator stop --purge`) and
removes their worktrees once the PR closes. If GitHub can't say what's open,
it leaves every job alone. It logs an event only when it installs or stops
something. It was called `shepherd`: its old state directory is moved on the
first run, old `shepherd-<pr>` worktrees keep working, and `shepherd` still
works as its name in the off switches.

**The digest** is `jq` over the last 24 hours of `events.jsonl`, plus `gh`
queries for merged PRs, what's waiting on you (`owner_waits`, above),
`~/.foreman/verify/`, and `~/.foreman/waits/`
for open stalls. It emails the result through Cloudflare Email Sending's
REST API, from `Nylon foreman <foreman@superhighfives.com>` to
`hi@charliegleason.com`, with the subject `Nylon digest: <Weekday> <d>
<Month>`. The email has a plain-text part (the markdown) and a plain HTML
part (a heading per section, a list of its lines, every `#n` linked to the
repo), built in `perl` with titles escaped before linking. It needs the token
in `~/.foreman/cloudflare-email-token` (below). The send counts only if
Cloudflare lists the recipient as delivered or queued. A missing token, an API
error or a bounce fails the routine with the reason, which alerts and shows
up under the next day's Problems. When all four sections are empty, it sends
nothing. `FOREMAN_DIGEST_FROM`, `FOREMAN_DIGEST_TO`, `FOREMAN_CF_ACCOUNT_ID`
and `FOREMAN_CF_TOKEN_FILE` override the sender, the recipient, the account
and the token file.

**Running one now:** `foreman.sh routine <name>` ignores the schedule and the
off switch, but not the PR limit. `--dry-run` changes nothing on GitHub. For
`sentry` and `scout` it still runs Claude, which is read-only anyway, and
prints what would be filed. For `deps` it lists what would be bundled. For
`dispatch` it prints the installs. For `digest` it prints the email's subject,
sender, recipient and both parts, and whether the token file exists, without
reading it.
`foreman.sh status` lists each routine's last run, next run, and whether it's
off.

**Turning one off:**
- from anywhere: the repo variable `FOREMAN_ROUTINES_OFF`, a comma-separated
  list of names (`sentry,scout`);
- on the Mac: `foreman.sh routine <name> off`, and `on` to undo it (a
  `~/.foreman/routines/<name>.off` marker);
- `FOREMAN_PAUSED`, or `foreman.sh pause`, stops everything, routines
  included.

An off routine stays due, and runs on the first tick after it's back on.

## The merge gate

`foreman gate <pr>` prints the verdict. The gate is a shell function, not a
model, so an agent never decides whether its own work merges. **It fails
closed:** if any step can't be completed (GitHub doesn't answer, the fetch or
the diff fails), the answer is "wait". A PR merges only when all of these
hold:

- it's open, not a draft, mergeable, and has no `needs-decision` label;
- every check is complete and green (success, skipped or neutral), and there's
  at least one;
- `ui-test-ok`, ios-ui-test.yml's check run, is among them ("Neon");
- the latest `control-room-review` review is for the head commit and is 🟢.
  🟡 "approved with comments" doesn't count;
- there are no unresolved review threads started by the owner;
- no `Fix shots` run for the head commit is queued or running, unless it was
  created over 90 minutes ago. How it ended doesn't matter: a run that
  failed doesn't stop the merge, and after 90 minutes the PR merges without
  its table. The run's name ("Fix shots for #<pr> at <sha>") says which PR
  and head it's for;
- it touches no **guarded area**. The check diffs with `--no-renames`, so
  moving a file out of a guarded path counts as touching it. The areas:
  - anything under `.github/` (workflows, including the ones that review and
    deploy) and any `cloudflare.config.ts`;
  - Fastlane config;
  - `MARKETING_VERSION` or `CURRENT_PROJECT_VERSION`;
  - PRINCIPLES.md's Settled table;
  - the rules agents work under: every `CLAUDE.md` and `AGENTS.md`;
  - `scripts/foreman/` itself;
  - D1 migrations (`src/api/migrations/`), since release.

  `.claude/skills/` isn't guarded (2026-11-10); the rest of `.claude/`
  (settings, hooks, permissions, agents) is.

The merge is pinned to the commit the gate checked (`--match-head-commit`), so
a fixup the operator pushes in between can't slip through unreviewed. A refused
merge is logged and retried on the next tick.

A PR that's green apart from a guarded area gets the `owner-merge` label, a
comment and an alert, and waits for you. The comment points to CLAUDE.md's
"Merging" section, which arrives with #549.

`scripts/foreman/test.sh` (`bun run foreman:test`) runs the gate against a
throwaway repo with `gh` stubbed: renames, deletes, every guarded path, each
way the gate has to wait, stalls, the spec check, a settled spec's move to Ready,
feedback intake (whose `auto-fix` counts) and triage's outcomes, the token's
expiry and Claude's sign-in, and the routines: schedules either side of
each time, the off switches and pause, the PR limit, the Sentry and scout
filing rules, the dispatch, closing superseded dependabot PRs, the
`waiting-on-owner` label, the digest's sections from a fixture
`events.jsonl`, the wait for `ui-test-ok`, and that no Apple job runs here.
For the shots it covers both sides: the foreman's queued section and
dispatch, the gate's wait, and `fix-shots.sh`'s trust check, swap, retake
decision and push to `feedback-assets`, and each job's token in
`fix-shots.yml`. CI runs it whenever `scripts/foreman/`,
`.github/scripts/fix-shots.sh` or `fix-shots.yml` changes.
The tests for Neon's lock and DerivedData scripts are in superhighfives/neon.

## What it trusts

The repo is public, so:

- The foreman **polls**. It isn't a self-hosted runner, so nothing on GitHub
  can push work to the machine.
- It runs no app code of a PR's: the UI tests, the captures and the
  before/after shots run on Neon, which isn't this machine and has no
  foreman token ("Neon"). The shots there build only the PR's `src/ios`,
  inside `main`'s scripts.
- It only builds issues **opened by the owner or `nylon-foreman`** that are
  in Ready. `foreman build <n>` applies the same rule, and the spec check.
  `nylon-foreman`'s issues are the Sentry sweep's, which can carry
  attacker-influenced text from error reports. One reaches Ready only when
  the owner moves it, or after a spec run settles it, and a spec run only
  starts from the owner's own reply: the owner engaging with the spec is the
  gate.
- It only triages issues the owner cleared with `auto-fix`, going by the
  label event's actor: the owner's own feedback reports, and anyone else's
  only as they were when the owner added the label. One whose body or title
  changed after that waits until the owner labels it again. The prompt holds
  the read that was checked, and an outside issue's unclear spec goes on a
  new `nylon-foreman` issue, so the build rule above doesn't change.
- The prompts include only comments by the owner, `nylon-foreman` and
  `claude[bot]`, matched by exact login (and, in review threads, by account
  type), because anyone can register a login that starts with "claude".
- The gate is code, not a model, so the machine account can't approve its
  own work: it needs green checks and `control-room-review`'s 🟢.

## The watcher

When the Mac is asleep, off or offline, the foreman can't say so: its alerts
come from the Mac. So something else watches it.

- **The heartbeat.** Every tick, paused or not, and one that finds the last
  tick still running, sets the repo variable **`FOREMAN_HEARTBEAT`** to when
  it ran, in epoch seconds. `nylon-foreman`'s token can write repo variables
  with Write access and its current scopes. A failure to set it only logs.
- **The watcher** is `.github/workflows/foreman-watch.yml`, every 15 minutes
  on GitHub Actions, running `watch.sh`. With no tick for 30 minutes it posts
  one alert to the repo secret **`FOREMAN_ALERT_WEBHOOK`** (the operator's
  Discord webhook, so the same channel as the foreman's own alerts): "The
  foreman hasn't ticked since <time>. n1 may be asleep, off or
  offline." It remembers that heartbeat in the Actions cache, so it doesn't
  alert again for the same outage, and on the first fresh heartbeat after it
  sends "The foreman is back. Last tick before this: <time>." Times are UTC.
  Scheduled runs can start late, so expect the alert 30 to 45 minutes after
  the last tick, sometimes more.
- Without the secret, the watcher warns in its run and sends nothing. If
  Discord refuses an alert, the run fails and the next one tries again.
- Deleting the variable stops the watcher (it warns, and waits for a tick);
  `FOREMAN_PAUSED` doesn't, because a paused tick still beats.

**Power settings.** `foreman status` and `foreman install` read `pmset -g`
and print a ⚠️ line, with the `sudo pmset` command that fixes it, when
`sleep` isn't 0 (the Mac can sleep) or `autorestart` isn't 1 (it stays off
after a power cut). They never change the settings: that needs `sudo`, which
the owner runs.

## Running it

```sh
scripts/foreman/foreman.sh install           # copies itself to ~/.foreman/bin, loads the job
~/.foreman/bin/foreman.sh status
~/.foreman/bin/foreman.sh tick --dry-run     # what the next tick would do
~/.foreman/bin/foreman.sh build 548          # build one issue now
~/.foreman/bin/foreman.sh triage 568         # triage one feedback report now
~/.foreman/bin/foreman.sh shots 572          # dispatch fix-shots.yml for a PR's head
~/.foreman/bin/foreman.sh routine digest --dry-run  # what a routine would do (below)
~/.foreman/bin/foreman.sh logs -f
```

**Where it runs.** `install` loads one of two launchd jobs, labelled
`com.foreman.nylon-impossible`:

- **With a login session** for this user (a Mac it's signed in to): a LaunchAgent in
  `gui/<uid>`, as before #1010.
- **With nobody logged in** (`n1`, as the `foreman` user): a LaunchDaemon,
  `/Library/LaunchDaemons/com.foreman.nylon-impossible.plist`, with
  `UserName` set to this user. It starts at boot, so a reboot after a macOS
  update doesn't stop it. Writing it needs root once. `foreman` isn't an
  admin, so `install` writes the plist to `~/.foreman/` and prints the two
  `sudo` commands for an admin to run. `launchctl print
  system/com.foreman.nylon-impossible` shows it, and `status` says which
  job is loaded. Run `install` again after changing `--interval` or the
  tools' PATH, and run the commands it prints.

`foreman` runs on `n1` as its own macOS user, not as the runners' user, so
the runners' jobs can't read its tokens. It has no keychain and no GUI login,
and must not get either: Claude moves its login into a writable keychain,
and that keychain locks at every reboot.

The job runs `/bin/bash ~/.foreman/bin/foreman.sh tick`, with `PATH` (`gh`,
`bun`, `claude`, and `node` when it's there, for the agents' tools) and
`HOME` set.
To stop it:

- From the Mac: `foreman.sh pause` and `foreman.sh resume`.
- From anywhere: set the repo variable `FOREMAN_PAUSED` to `1` (Settings →
  Secrets and variables → Actions → Variables). Delete it, or set it to
  anything else, to resume.

## The machine account

The foreman acts as `nylon-foreman`, a GitHub user with Write access to the
repo and to the Nylon project. Its classic token (scopes `repo`, `workflow`,
`project`) lives in **`~/.foreman/github-token`**, `chmod 600`.

- Every `gh` call, and every `claude` run it starts, gets that token as
  `GH_TOKEN`, so builds, rounds, spec runs, comments, labels and merges are
  `nylon-foreman`'s.
- Its clone pushes over HTTPS with that token as the credential (a
  repo-local credential helper), and commits as `nylon-foreman`, unsigned.
  That covers pushes from the operator's jobs in its worktrees too, and
  dispatch gives those jobs the token file, so their comments are
  `nylon-foreman`'s as well.
- It checks the token at the start of every command. **Seven days before it
  expires** you get an alert (once per token) and a ⚠️ line in
  `foreman status`. **Once it has expired** (or is missing, or belongs to
  someone else), the foreman does nothing, says why in its log and in
  `status`, and alerts once.
- **To renew it:** make a new classic token on `nylon-foreman` with the same
  scopes, and write it to `~/.foreman/github-token`. The next tick uses it.

**The digest's Cloudflare token** lives in
**`~/.foreman/cloudflare-email-token`**, `chmod 600`: an API token on the
Cloudflare account with Email Sending's send permission, made without an
expiry. Only the digest reads it, and it reaches `curl` as a header file, never
as an argument. There's no early warning: if it's revoked, that morning's
digest fails and alerts.
- **To renew it:** in the Cloudflare dashboard, make a new API token with
  Email Sending send permission for the account, write it to
  `~/.foreman/cloudflare-email-token` and `chmod 600` it. Run
  `foreman.sh routine digest` to send that day's digest.
- Sending to `hi@charliegleason.com` without Workers Paid needs it verified
  under Email Routing → Destination addresses.

**Claude's login.** Claude runs with the owner's own claude.ai login, so it
has the claude.ai connectors and Remote Control. It isn't a
`CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token` (#1010). On `n1`, sign
in over SSH as `foreman` with `claude auth login`. With no keychain, Claude
saves the login to `~/.claude/.credentials.json`. `install` refuses to run
until `claude auth status` says it's signed in.
- The login ends about four weeks after sign-in. Every tick reads
  `claude auth status --text`. When the earliest day its "Sign-in ends" line
  names is 3 days away or less, you get one Discord alert per sign-in, with
  the command. `status` shows a `claude login:` line, with a ⚠️ by then.
- **To renew it:** SSH in as the foreman's user and run `claude auth login`.

**Setup and state:**
- Put the machine account's token in place (above), and sign Claude in.
  `operator` must be on PATH for dispatch; its jobs keep their own
  credentials (`operator setup`).
- Alerts use the operator's Discord webhook (`~/.config/operator/webhook`),
  if one is set. The watcher's alerts use the same webhook, as a repo secret
  ("The watcher").
- Everything else lives in `~/.foreman`: a clone tracking `main`, the
  worktrees, logs, `rounds/`, `specs/`, `verify/`, `waits/`, `feedback/`,
  `routines/`, `dispatch/`, and `events.jsonl`, one line per merge, PR,
  question, spec run, triage, set of shots queued, routine run or failure.
  The daily digest reads `events.jsonl`.
- **It runs under macOS's `/bin/bash` 3.2**, so no associative arrays or
  other bash 4 features.

**Updating:** after each tick, the job copies `scripts/foreman/foreman.sh`
from `origin/main` to `~/.foreman/bin`, so a merged change takes effect on the
next tick. The foreman can't merge changes to itself, because that's a
guarded area.

**Moving to another Mac** (as from the Mini to `n1`, 2026-12-18): make the
`foreman` user (no admin, no GUI login), put its GitHub token in place, sign
Claude in, copy `~/.foreman`'s state across, and run `install`. Have an
admin run the `sudo` commands it prints. Then `uninstall` on the old Mac.
Nothing in the script is specific to one Mac. The operator CLI
(superhighfives/dotfiles) runs headless too: with no login session it loads
its jobs in `user/<uid>`.
