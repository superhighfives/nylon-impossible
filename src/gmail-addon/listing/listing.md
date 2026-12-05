# Workspace Marketplace listing

The copy for the Nylon add-on's Marketplace listing and Google's OAuth
verification form, as agreed in #924. Paste it as written; change it here
first if it needs changing. The steps that use it are in
[`../README.md`](../README.md), "Publishing to the Marketplace".

## Name

Nylon

## Short description

Turn an email into a todo without leaving your inbox.

## Detailed description

Nylon puts your todos beside your inbox. See Today, This week and Someday, and tick a todo done. Open an email and add it to Nylon: its subject becomes the todo, with a link back to the email. The add-on reads only the open email's subject, sender and date, never its body. Requires a Nylon account.

## Scope justification

For the OAuth consent screen's "Your sensitive scopes" step and the
verification form. One paragraph per scope.

### `https://www.googleapis.com/auth/gmail.addons.execute`

Runs Nylon in Gmail's side panel, so you can see your todos, tick one done and add one without leaving your inbox.

### `https://www.googleapis.com/auth/gmail.addons.current.message.metadata`

When you open an email with the Nylon panel open, Nylon reads that email's subject, sender and date so it can offer the email as a todo. If you add it, the subject becomes the todo's title and a link back to the email is saved with it. Nylon never reads the body of an email or any other email, stores nothing else from Gmail, and uses this data only to show and add your todos. It uses the metadata scope rather than a broader Gmail scope because the subject, sender and date are all it needs.

## Assets

Rendered by `bun run --cwd src/marketing gmail-listing` from
`src/web/public/favicon.svg` and `src/shared/design/tokens.json`:

| File | Size | Use |
| --- | --- | --- |
| `icon-32.png` | 32×32 | Application icon |
| `icon-48.png` | 48×48 | Application icon |
| `icon-96.png` | 96×96 | Application icon |
| `icon-128.png` | 128×128 | Application icon, and the consent screen's logo |
| `banner-220x140.png` | 220×140 | Application card banner |

The three screenshots (1280×800) are taken in real Gmail; the shot list is in
the README.

## URLs

| Field | URL |
| --- | --- |
| Homepage | https://www.nylonimpossible.com |
| Privacy policy | https://www.nylonimpossible.com/privacy |
| Terms of service | https://www.nylonimpossible.com/terms |
| Support | https://www.nylonimpossible.com/support |
