# Nylon Gmail / Workspace Add-on

A Google Workspace Add-on that puts Nylon in Gmail's right-hand side panel:
a composer with a list dropdown, Today and This week with tick-to-done, Someday
and each of your lists as collapsed "Name · N" sections, and an "Add to Nylon"
card that turns the open message into a todo through the existing
smart-create path.

It's built on the **HTTP-endpoint ("alternate runtime") model** — Google POSTs a
JSON event to endpoints on the API Worker and we return JSON card definitions.
There is no Apps Script project. All the code lives in `src/api`:

| Surface | Endpoint |
| --- | --- |
| Homepage card (panel open, no message) | `POST /gmail-addon/homepage` |
| Contextual card (message open) | `POST /gmail-addon/contextual` |
| Quick-add submit | `POST /gmail-addon/actions/quick-add` |
| Add-from-message submit | `POST /gmail-addon/actions/add-from-message` |
| Tick-to-done (and untick) | `POST /gmail-addon/actions/toggle` |
| Undo an add from a message | `POST /gmail-addon/actions/undo-add` |
| Refresh after connecting | `POST /gmail-addon/actions/refresh` |

Each request carries a Google-signed ID token in `Authorization: Bearer` and is
verified by the `verifyGoogleIdToken` middleware (`src/api/src/lib/addon-auth.ts`)
before any handler runs. The connect flow lives in the web app at
`/connect/gmail-addon`.

## Scopes (kept light on purpose)

`deployment.json` requests only:

- `gmail.addons.execute` — run the add-on.
- `gmail.addons.current.message.metadata` — read the **current message's
  headers** (subject, sender, date). The event carries only its ids, so the
  contextual card asks the Gmail API for them (`format=metadata`), with the
  event's `authorizationEventObject.userOAuthToken` and the per-message
  `gmail.accessToken` (`src/api/src/lib/gmail-message.ts`). If that fails the
  card falls back to a placeholder title.

It deliberately does **not** request the restricted `gmail.readonly` scope, so we
stay in "sensitive" scope territory (a materially lighter Google review) and
never read message bodies. The subject becomes the todo's title and the link's
label, as the user adds it; nothing else from the message is stored.

## One-time Google Cloud setup

1. **Create / pick a Google Cloud project** and note its project number.
2. **Enable the Google Workspace Add-ons API** and the Gmail API for the project
   (`console.cloud.google.com/apis/library`).
3. **Configure the OAuth consent screen** as **External**, so people outside
   the project can install the add-on once it's listed. Add the two scopes
   above. The rest of the consent screen (branding, URLs, verification) is
   step 2 of "Publishing to the Marketplace" below.
4. **Set the API config** (`config.js`/env) so the API Worker knows the audience
   and connect secret — see "Worker configuration" below.

## Deploying the add-on

The manifest is `deployment.json`. Create or update the deployment with the
Workspace Add-ons API (via `gcloud` or a REST call):

```sh
# Create (first time)
gcloud workspace-add-ons deployments create nylon \
  --deployment-file=deployment.json --project="$PROJECT"

# Update (after editing the manifest / card endpoints)
gcloud workspace-add-ons deployments replace nylon \
  --deployment-file=deployment.json --project="$PROJECT"

# Developer-install into your own Gmail (skips Marketplace review)
gcloud workspace-add-ons deployments install nylon --project="$PROJECT"
```

Open Gmail, reload, and the Nylon icon appears in the side-panel rail. Iterate on
the card JSON by editing the builders in `src/api/src/lib/addon-cards.ts` and
redeploying the Worker — no add-on redeploy is needed unless the trigger
endpoints or scopes change.

Ship **unlisted / developer-installed** first, then publish the listing below
after launch.

## Publishing to the Marketplace

The owner's runbook for the public Workspace Marketplace listing (#924), done in
one sitting after launch, in a local session. Everything it needs from the repo
is already in place: the privacy policy's "Gmail add-on" section, `/support`,
and the listing copy and assets in [`listing/`](listing/). Two Google reviews
follow, and neither costs money:

- **OAuth verification.** `gmail.addons.current.message.metadata` is a
  *sensitive* scope, so an External app needs Google's verification before
  users see it without the "unverified app" warning, past a 100-user cap.
  Sensitive, not restricted, so there's no paid CASA security assessment (see
  "Scopes" above for why we don't ask for `gmail.readonly`).
- **Marketplace review** of the listing itself.

Before you start: `/privacy` (scroll to "Gmail add-on") and `/support` are live
on `https://www.nylonimpossible.com`, signed out.

1. **Verify the domain.** Open
   [Google Search Console](https://search.google.com/search-console), signed in
   with the Google account that owns the Cloud project. Add property → Domain →
   `nylonimpossible.com`. Copy the `google-site-verification=…` value it shows.
   In the Cloudflare dashboard, `nylonimpossible.com` → DNS → Records → Add
   record: type `TXT`, name `@`, content the value you copied, TTL Auto. Back in
   Search Console, Verify (it can take a few minutes to see the record).
2. **Set up the consent screen.** In the Cloud project, open
   [Google Auth Platform](https://console.cloud.google.com/auth/overview)
   (formerly "OAuth consent screen"):
   - **Audience:** User type **External**. Publishing status **In production**
     (Publish app).
   - **Branding:** App name `Nylon`; user support email your own; app logo
     `listing/icon-128.png`; Application home page
     `https://www.nylonimpossible.com`; Application privacy policy link
     `https://www.nylonimpossible.com/privacy`; Application terms of service
     link `https://www.nylonimpossible.com/terms`; Authorised domains
     `nylonimpossible.com`; developer contact email your own.
   - **Data access:** Add or remove scopes → the two in `deployment.json`
     (`gmail.addons.execute` and `gmail.addons.current.message.metadata`). For
     each, paste its justification from `listing/listing.md`, "Scope
     justification".
3. **Record the demo video and submit for verification.** Record the screen
   (QuickTime → New screen recording), in this order:
   1. Sign in to Nylon on the web with a Google account.
   2. Open Gmail, open the Nylon panel and connect it ("Connect Nylon").
   3. Open an email; the panel offers it as a todo.
   4. Add it to Nylon, then show the todo in Nylon with its link to the email.
   5. Show the consent dialog that names
      `gmail.addons.current.message.metadata` (uninstall and reinstall the
      add-on, or use a second Google account, to see it again). Make sure the
      browser's address bar shows the OAuth client's ID in the consent URL.

   Upload it to YouTube as **Unlisted**. In Google Auth Platform →
   Verification centre, start verification, paste the video's link and the
   scope justification, and submit. Google replies by email, often asking
   follow-up questions; answer them there.
4. **Take the screenshots** in real Gmail, in Chrome, with the window's page
   area at exactly 1280×800 (a Nylon test account with a few todos in Today
   and This week reads best):
   1. **The homepage card:** Gmail's inbox with the Nylon panel open, showing
      the composer, Today and This week.
   2. **A message's card:** an email open, with the panel offering "Add to
      Nylon".
   3. **A todo added from a message:** after adding it, the panel's toast and
      the new todo in its list.

   Save them as PNGs. Check each is 1280×800 (`sips -g pixelWidth -g
   pixelHeight shot.png`) before uploading.
5. **Create the listing.** In the Cloud project, enable the
   [Google Workspace Marketplace SDK](https://console.cloud.google.com/apis/library/appsmarket-component.googleapis.com).
   Open it, then:
   - **App configuration:** App visibility **Public**; installation settings
     Individual + Admin install; app integration **Google Workspace add-on**,
     with **Deployment ID** the existing one (`gcloud workspace-add-ons
     deployments describe nylon --project="$PROJECT"`). The OAuth scopes are
     the two from `deployment.json`. Developer name, website and email are
     yours. Save.
   - **Store listing:** language English; application name, short and
     detailed descriptions from `listing/listing.md`; category Productivity;
     icons `listing/icon-32.png`, `icon-48.png`, `icon-96.png` and
     `icon-128.png`; card banner `listing/banner-220x140.png`; the three
     screenshots from step 4; Terms of service URL
     `https://www.nylonimpossible.com/terms`, Privacy policy URL
     `https://www.nylonimpossible.com/privacy` and Support URL
     `https://www.nylonimpossible.com/support`. Save draft.
6. **Give Google's reviewers a test account, then submit.** Make a Nylon
   account for review (sign up on the web with an email and password, not
   Google, so it isn't tied to yours) and add a few todos. Put its email and
   password in the listing's notes for reviewers (Store listing → "Additional
   information", or the review form's test-account field). Then Store listing
   → **Publish**. Google emails the result; the listing goes live when both the
   verification and the Marketplace review pass.

Nothing in the repo changes for publishing: `deployment.json`, the scopes and
the endpoints stay as they are.

### Disconnecting

Settings on the web, the iPhone and the Mac has **Disconnect Gmail** while a
Google account is connected. It removes every `gmail_addon_links` row for the
account (`DELETE /users/me/gmail`) and sets `users.gmail_disconnected_at`, so
the panel stops linking the account again by email (`resolveNylonUser`, step
2) and shows the "Connect Nylon" card. Connecting from that card clears it.
Todos added from Gmail stay. Uninstalling the add-on in Gmail doesn't tell us
anything (Google doesn't notify HTTP-endpoint add-ons), so the link stays
until the user disconnects or deletes their account.

## Worker configuration

Set on the API Worker (`src/api/cloudflare.config.ts` for public vars,
`cf workers secrets update` for secrets):

| Name | Kind | Purpose |
| --- | --- | --- |
| `GMAIL_ADDON_AUDIENCE` | var | Allowed `aud` value(s) on the Google ID token. Comma-separate to allow several (e.g. per-endpoint audiences). Fails closed if unset. |
| `WEB_BASE_URL` | var | Base URL used to build the connect link (defaults to production). |
| `GMAIL_ADDON_STATE_SECRET` | **secret** | HMAC secret signing the connect-flow state. Must match the web Worker's secret. |

The **web Worker** also needs `GMAIL_ADDON_STATE_SECRET` (same value) to verify
the state when recording the link:

```sh
cf workers secrets update GMAIL_ADDON_STATE_SECRET --worker nylon-impossible-api --type secret_text
cf workers secrets update GMAIL_ADDON_STATE_SECRET --worker nylon-impossible --type secret_text   # same value
```

## Identity spike (resolve against a live deployment)

Two things can only be pinned down against a real dev deployment; both are
isolated so the rest of the code is unaffected:

1. **Which token/claim carries the end-user's Google email/sub.** The middleware
   verifies the ID token and reads `sub`/`email` from it; if a deployment carries
   the end-user identity elsewhere (e.g. the event object's user fields under a
   system token), only `resolveNylonUser`'s inputs change.
2. **The ID-token audience.** Confirmed against a live deployment: Google sends
   the *endpoint URL* as the `aud`, so `GMAIL_ADDON_AUDIENCE` lists every endpoint
   URL (comma-separated). Add the URL to that var whenever you add a route — no
   code change needed.

The card-response envelope in `addon-cards.ts` (`renderCard` / `updateCard`) is
the other live-verifiable surface; adjust it there in one place if the panel
rejects a response.
