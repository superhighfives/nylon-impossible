# Release

The checklist for Nylon's first public release. Tick items as they land. Work
that needs code goes on the [Nylon board](https://github.com/users/superhighfives/projects/1)
too; this file tracks the parts that live outside the repo (App Store Connect,
Clerk, Google) and the launch-day steps.

## Decisions

- 2026-11-24: Launch on web, iOS and Mac.
- 2026-11-24: Nylon is free. The `plan` field stays and gates nothing.
- 2026-11-24: Sign-up is open to everyone from launch day. Until then,
  Clerk stays in Waitlist mode, and the owner invites the waitlist at launch.
- 2026-11-25: Sign-up opens when the builds are submitted for review, a few
  days before launch, so App Review can sign in with Apple. There's no demo
  account.
- 2026-11-24: Support is GitHub issues. The foreman acts only on what the
  owner labels (see "Support").
- 2026-12-09: The Gmail add-on is gone, so there's no Marketplace listing or
  OAuth verification to do. The owner never used it.

## Before submission

### Accounts and auth

Clerk production, checked 2026-11-24: access mode was Waitlist (sign-ups
off), with 25 people waiting. It has been Open since 2026-12-02, so App
Review can sign up (owner, 2026-12-19); the waitlist is still to invite.

Social sign-in is GitHub and Google (Apple added the same day, below). Bot
protection is "Challenge suspicious sign-ups", and disposable-email blocking is
on (both since 2026-12-28, below).

- [x] Sign in with Apple. iOS offers Google and GitHub through Clerk's
      `AuthView`, so App Store guideline 4.8 requires an equivalent option.
      Decision (2026-11-24): add Apple as Clerk's third social connection,
      which the free plan allows. The apps use Clerk's native flow, which
      needs no Services ID or key. The web needs both: Clerk's sign-in
      modal shows every enabled connection, and someone who signs up on
      iPhone with Apple has no other way into the web app.
      - [x] Clerk production: register the app (App ID prefix and bundle
            ID) under Native applications (2026-11-24).
      - [x] Apple: add the Sign in with Apple capability to the App ID, then
            regenerate the iOS and Mac App Store profiles and update their
            secrets (2026-11-24). CI signs with those profiles: the
            `ios-deploy` run after #854 signed and uploaded both apps
            (2026-11-26).
      - [x] Apple, for the web: Services ID
            `com.superhighfives.Nylon-Impossible.web` (return URL
            `https://clerk.nylonimpossible.com/v1/oauth_callback`), key
            `5L5V9TNK55`, and Clerk's bounce address registered with the
            private email relay (2026-11-24). Apple shows the key file
            once; the owner keeps it.
      - [x] Clerk production: enable the Apple connection with those
            credentials (2026-11-24).
      - [x] Code (#854, from #848): both app targets carry the Sign in with
            Apple entitlement (not Share or Widget), and the Mac sign-in
            has Continue with Apple first (Apple, GitHub, Google, as iOS's
            `AuthView` sorts them), using Clerk's native `signInWithApple`.
      - [x] Sign in with Apple once on the web, and once on an iPhone and
            on the Mac through TestFlight (owner, 2026-12-19).
- [x] Update bot protection to "Challenge suspicious sign-ups" (Clerk
      recommends it in place of the legacy protection), and consider
      blocking disposable email addresses. Both on (2026-12-28). Clerk's
      readiness check passed: the site runs Clerk JS 6.50.6 (6.39.0 or
      later needed) and sends no Content Security Policy. Native apps
      aren't challenged, so iOS and Mac sign-up didn't change. There's no
      switching back to the legacy protection. The application name in
      Clerk is now Nylon (#1059).
- [x] Clerk production limits and cost at the expected number of users.
      Hobby plan, $0: 50,000 monthly retained users per app (a user who
      comes back at least a day after signing up). Past that, Pro charges
      $0.02 a month for each (clerk.com/pricing, 2026-12-28).

### App Store Connect (iOS and Mac, one Universal Purchase record)

Bundle ID `com.superhighfives.Nylon-Impossible`, version 1.0. Fastlane
uploads the binary only (`skip_metadata`, `skip_screenshots`,
`submit_for_review: false`), so everything here is entered in App Store
Connect by hand unless we add `deliver` metadata later.

- [x] Privacy manifest. The app, the widget and the share extension each
      have a `PrivacyInfo.xcprivacy` declaring their `UserDefaults` use
      (#853), so App Store Connect doesn't reject the upload (ITMS-91053).
      The app's also lists the data it collects, matching the privacy
      labels (#857). `PrivacyManifestTests` checks the built bundles.
- [x] App privacy labels, published 2026-11-24, matching the app's privacy
      manifest. Collected, linked to the user, for app functionality, no
      tracking: name and email address (Clerk), user ID, other user content
      (todos, lists, notes, links), crash data and performance data
      (Sentry). Sentry's data counts as linked because the app sets the
      Sentry user (`SessionLifecycle.swift`). Update the labels and the
      manifest together if that changes. Before submitting, check them
      against the privacy report, which merges the app's manifest with the
      SDKs': in Xcode, Organizer → right-click the archive → Generate
      Privacy Report.
- [x] Name, subtitle, promotional text, description, keywords, category,
      on the iOS and Mac versions (2026-11-24).
- [x] Release: manual on both versions, so approval doesn't publish them.
- [x] Screenshots for each required iPhone and Mac size. The app is
      iPhone only (`TARGETED_DEVICE_FAMILY = 1`), so no iPad shots. The
      `marketing-screenshots` pipeline produces both: `marketing.yml`'s
      `app-store-screenshots` artifact has `iphone-6.9/` and, since #864,
      `mac/` (six 2880×1800 PNGs).
- [x] Support URL: the GitHub issues page. Marketing URL:
      https://nylonimpossible.com.
- [x] Privacy policy URL: https://nylonimpossible.com/privacy.
- [x] Age rating: 4+ (every answer "None" or "No"; links open in the
      system browser, and todos aren't shared with other people).
- [x] Review contact and copyright line (the owner's details). Copyright:
      "2026 Charlie Gleason".
- [x] Review notes. No demo account: production has no password sign-in,
      and the Mac shows only provider buttons. Reviewers sign in with their
      own Apple ID, so sign-up opens when the builds are submitted, not on
      launch day (owner, 2026-11-25). Leave "Sign-in required" unchecked,
      and say in the notes that Sign in with Apple creates an account and
      the board starts empty. Needs #848. A screen recording of sign-up is
      attached too.
- [x] Export compliance (HTTPS only: standard exemption). The app's
      Info.plist sets `ITSAppUsesNonExemptEncryption` to false, so App Store
      Connect doesn't ask for each build.
- [x] Submitted for review (2026-12-28): iOS 1.0 (313) and macOS 1.0
      (132), the builds with the Mac polish (#1047-#1051) and the rename
      (#1059). The first submission (2026-12-11, builds 303 and 122) was
      withdrawn to replace them. English (U.S.) still can't be "Nylon": the
      store refused it again on 2026-12-28.
- [x] Pricing: free, 174 of 175 countries or regions, and future ones.
      China mainland is Not Available: App Compliance has no Security
      Assessment or AIGC declaration for it, and we don't plan to add them
      (checked 2026-12-31). The new age rating questions (Shared Location,
      Dating and Relationships) are answered No, so the rating stays 4+.

### App Store listing (draft)

Built from the landing page's copy (`src/web/src/components/LandingPage.tsx`),
so it says what the site says. Edit freely; the owner's version is the one
that ships. Limits are App Store Connect's.

- **Name (30):** Nylon, in English (Australia), the primary language.
  English (U.S.) still says Nylon Impossible: the store refused "Nylon"
  there (2026-11-24). The home screen says "Nylon"
  (`CFBundleDisplayName`).
- **Subtitle (30):** A todo list shaped by time
- **Promotional text (170):** Today, this week, someday. Things you don't
  get to move along on their own, and done means gone. The same on the
  web, iPhone and Mac.
- **Keywords (100):** todo,to-do,list,today,this week,someday,planner,
  reminders,checklist,menu bar,widget. No "tasks": it's a "Not" word in
  PRINCIPLES.md's Vocabulary (owner, 2026-11-24).
- **Category:** Productivity (matches `LSApplicationCategoryType`).
- **Description (4000):**

  > Nylon is a todo list shaped by time.
  >
  > Today is what you're doing now. Anything still here tomorrow moves on
  > to this week by itself. This week is what's coming up; after seven
  > days it settles into someday, without you sorting it. Someday is
  > everything else, kept out of the way until you want it.
  >
  > Done means gone. Tick a todo and it leaves straight away, with Undo if
  > you need it.
  >
  > Add in one motion. Type "Call Sam tomorrow" and it's due tomorrow.
  > Paste a link and it titles itself.
  >
  > Lists that stay put. Groceries, a project, a trip. Your own lists never
  > age.
  >
  > Everywhere, synced as you type and fine offline:
  > - iPhone: swipe to mark done, and a today widget on your Home Screen.
  > - Mac: quick add and today's todos, from the menu bar.
  > - Web: the full board in any desktop browser.
  >
  > Free.

### Mac

The Mac release is already on: `ENABLE_MAC_RELEASE` has been `true` since
2026-10-21, its five secrets exist, and `deploy-mac` passed on the last five
`ios-deploy.yml` runs (checked 2026-11-24).

- [x] Install one Mac TestFlight build and try it from the menu bar
      (owner, 2026-12-19). The polish it found is in #1026-#1030.

### Operations

- [x] Scheduled export of production D1 (#922, #956): `d1-backup.yml`
      exports `nylon-db` to the private R2 bucket `nylon-d1-backups` every
      day at 10:00 UTC, and a lifecycle rule deletes exports after 90 days.
      The first run on `main` passed, and `bun run db:backup:fetch` loaded
      its export (2026-12-05).
- [x] Rate limits on the signed-in API and web routes (#849, #861).
- [x] Sentry alerts for new and regressed production issues, and an uptime
      check on `api.nylonimpossible.com/health` (2026-12-04). The website
      isn't monitored: the plan includes one uptime monitor, and the owner
      ruled out paid ones. The monitor records a check every 60 seconds,
      each a 200 from several regions.

#### Alerts

Change these in Sentry, then update this note.

- **Nylon: new or regressed issue in production** (alert `6456890`,
  [link](https://superhighfives.sentry.io/monitors/alerts/6456890/)).
  Issue streams of `nylon-impossible-api`, `nylon-impossible-web` and
  `nylon-impossible-apple`; fires on a new issue, a regression or a
  reappeared (escalating) issue, environment `production` only; emails
  issue owners, falling back to active members; 30-minute action interval.
- **Nylon API health** (uptime monitor `11162354`,
  [link](https://superhighfives.sentry.io/monitors/11162354/)).
  `GET https://api.nylonimpossible.com/health` every 60 seconds, 5-second
  timeout, down after 3 failed checks and up after 1 good one; project
  `nylon-impossible-api`, environment `production`.
- **Nylon: API down** (alert `6456893`,
  [link](https://superhighfives.sentry.io/monitors/alerts/6456893/)).
  Source: the "Nylon API health" monitor; fires when its downtime issue
  opens or comes back; emails issue owners, falling back to active members.
- The `records.charliegleason.com` uptime monitor (`8081891`,
  [link](https://superhighfives.sentry.io/monitors/8081891/)) is disabled,
  not deleted, to free the plan's one included uptime slot. Its settings
  are kept, so re-enabling it is one click (and would need the slot back).
- The old "Send a notification for high priority issues" alert on the
  three Nylon projects (`3275126`) was deleted, since the new alert covers
  it.

### Website

- [ ] The landing page says "Coming soon", with no waitlist form
      (`src/web/src/components/LandingPage.tsx`). The form was removed on
      2026-12-02: Clerk's access mode is Open for App Review, and Clerk
      refuses a waitlist join in that mode. Prepare a PR that adds sign-up
      and App Store links, and merge it on launch day: #957, a draft.

### Support

- [x] An issue template for bug reports and requests (#850, #860).
- [x] A link to it in the apps (settings) and on the App Store listing.
      The apps have it: Settings' Report a problem (#850, #860). Both App
      Store versions' support URL is the GitHub issues page (2026-12-28).
- [x] The foreman acts on an outside user's issue only after the owner
      labels it, and only on the text the owner read (#851, #862).

## Launch day

1. Merge the launch-day rules PR, #841 (it changes `CLAUDE.md` from
   "unreleased" to "released").
2. Check that Clerk production's access mode is still Open (it has been
   since 2026-12-02), so App Review can sign up with Sign in with Apple.
   The landing page still says "Coming soon", so few people find it early.
3. Submit the iOS and Mac builds for review from App Store Connect. Done
   early, on 2026-12-28 (see "App Store Connect").
4. When they're approved, release them by hand, and merge the landing
   page PR.
5. Invite the waitlist from Clerk's Waitlist page. Clerk sends each person
   an invitation email, so the owner does this step.
6. Watch Sentry and the Cloudflare dashboards for the first day.
