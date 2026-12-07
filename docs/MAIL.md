# Mail

Added December 7, 2026 (run 7), ported from pigeon (same owner). Code: `server/src/mail/`,
`server/src/secretBox.ts`, `shared/lib/mail.ts` and `shared/lib/classify.ts`; tests:
`server/src/mail/mail.test.ts`. Gmail actions, drafts and sending came on December 7, 2026
(run 8, card 19); tests: `server/src/mail/actions.test.ts`.

btd keeps a copy of the owner's Gmail inbox, so the web's Mail page, the REST API and MCP can
show and search it next to tasks and the calendar, and changes made in btd go to Gmail. Gmail
stays the original.

## What btd does and does not do

* It uses one Gmail scope, `https://www.googleapis.com/auth/gmail.modify`. With it btd reads,
  archives, marks read or unread, stars, labels, trashes and restores, keeps drafts and sends.
  It never asks for full Gmail access (`https://mail.google.com/`), so nothing in btd can
  delete mail for good: Trash keeps it for 30 days in Gmail.
* Done is archive: the thread leaves Gmail's Inbox, and undo puts it back. A reply from
  someone else brings it back, as in Gmail. Pinned senders are btd's own and lead the inbox.
* Snooze archives now and brings the thread back to the Inbox, unread, at the chosen time.
  The time is stored; a timer checks every minute, also after a restart.
* Sending: every message waits 10 seconds in btd's outbox with Undo before it leaves, and
  Send later holds it until the chosen time. The timer claims an item before calling Gmail
  and marks it sent after, so it goes exactly once. A Gmail error leaves it with the error and
  is retried up to 3 times; a send cut off by a stop is never repeated and shows as failed
  ("check Sent in Gmail"). Mail is plain text (`text/plain; charset=UTF-8`), quoted text
  included; no attachments yet.
* Agents draft, the owner sends: MCP has change and draft tools but no send tool, and the send
  route needs `mail:send`, which no token preset includes.
* Changes made in Gmail itself (read in the Gmail app, archived on the phone, labelled,
  deleted) come back on the next sync.
* A connection made in run 7 holds only `gmail.readonly`. It still reads; status shows
  `needsReconnect: true` and every changing route answers 409 "Reconnect Gmail to allow
  changes" until the owner presses Reconnect Gmail once.
* The inbox has four sections: Pinned, People, Newsletters and Notifications. A thread's kind
  comes from Gmail's category labels, a List-Unsubscribe header and no-reply senders
  (`shared/lib/classify.ts`).

## What is stored

In btd's database, in tables named `mail_*`:

* the Gmail address and its user labels;
* threads (subject, kind, newest time) and messages (from, to, cc, subject, snippet, labels,
  date, unread and the body as plain text);
* the sync point (Gmail's history id), the last sync time and its error;
* run 7's done marks (still honoured), pinned senders, and a change list for
  `GET /api/v1/mail/changes`;
* snooze times (`mail_snooze`), the drafts btd saved (`mail_drafts`) and the outbox
  (`mail_outbox`: the raw message, send time, status, tries and last error).

The body text is always plain text (from the text/plain part, else made from the HTML). The HTML
part is kept sanitized in its own table, `mail_html`, never in the message rows, so inbox, thread
and MCP answers stay the same size. Attachments are not stored.

## How btd shows HTML mail

* **Sanitized on sync.** btd keeps an allowlist of layout elements (tables, style elements and
  inline styles stay, since email layout depends on them). Scripts, frames, forms, plugins, svg,
  meta and base tags, event handlers and `javascript:` links are removed. Links open in a new tab
  with `rel="noopener noreferrer"`. A sanitized mail over 1 MB is not kept, and the app shows the
  plain text.
* **Images through btd.** Every remote image (img tags and CSS backgrounds) points at btd's own
  image route, so the sender sees neither your address nor when you open the mail. btd signs each
  image URL, so the route fetches nothing else. It never fetches from private, loopback or cloud
  metadata addresses. Each image is at most 5 MB, with a 10 s limit, and only png, gif, jpeg, webp
  or avif is accepted.
* **Trackers dropped.** Images 2 px or smaller in width or height are removed.
* **Images off.** `GET messages/{id}/html?images=0` shows a blank of the same size in place of
  each remote image.
* **Older mail.** A message synced before btd kept HTML is fetched from Gmail once, the first time
  it is opened. That costs one thread read from the Gmail quota. There is no bulk backfill.
* **Not over MCP.** Agents get the plain text only.

Export leaves the mail tables out: they are a cache of Gmail, which keeps the original. The
Data page counts threads and messages once Gmail is connected. Counts only, never content.

## Sync

The first sync pulls the inbox threads of the last 30 days (`MAIL_WINDOW_DAYS`). Later syncs
ask Gmail's history for what was added, labelled, unlabelled or deleted since the stored
history id. When Gmail no longer has
that id, btd syncs in full again. The server syncs every 5 minutes while Gmail is connected,
and on `POST /api/v1/mail/sync` (the Mail page's Sync button). Gmail push is not used.

## The Google key and BTD_SECRET_KEY

Google's refresh token (Calendar and Gmail share one connection) is stored encrypted with
AES-256-GCM (`server/src/secretBox.ts`). The key comes from `BTD_SECRET_KEY` (32 bytes, base64
or hex). Without it, btd makes `secret.key` (mode 0600) next to the database on first start and
logs that it did, never the key itself. Back that file up with the database: without it the
stored Google key cannot be read, the connection shows an error, and Google must be connected
again. A token stored in plain text before this change is encrypted in place on start.

No API response, log or Export holds a Google token.

## Turning Gmail on

1. In the Google Cloud project behind btd's Google client, enable the **Gmail API**.
2. On its OAuth consent screen, add the scope `.../auth/gmail.modify` (remove
   `.../auth/gmail.readonly` if it is listed).
3. In btd, open Settings › Calendar › Google Calendar and press **Connect Gmail** (the Mail
   card in Settings › Connections links there). Google asks for Gmail access on the same account
   (incremental consent, `include_granted_scopes`); the calendar keeps working the whole time.
   A run 7 connection shows **Reconnect Gmail** instead; press it once.
4. The first sync starts at once. Mail appears under Mail in the sidebar.

## If Gmail shows an error

btd keeps Google's reason and message (without addresses or tokens) and shows a plain next step on the Mail page, the Google page's Gmail group and the Connections Mail card. `GET /api/v1/mail/status` returns it as `lastError` with `syncing`; `error` stays the plain hint for older clients.

* API disabled (accessNotConfigured, SERVICE_DISABLED): turn on the Gmail API in btd's Google Cloud project at https://console.cloud.google.com/apis/library/gmail.googleapis.com, wait a few minutes, then press Sync.
* Missing permission (insufficientPermissions, ACCESS_TOKEN_SCOPE_INSUFFICIENT): reconnect Gmail and leave the Gmail box ticked on Google's page.
* Rate limit (429, rateLimitExceeded, userRateLimitExceeded, RESOURCE_EXHAUSTED): the sync stops at once and pauses. It waits 60 s, doubling on each rate limit in a row up to 15 min, or longer when Google's Retry-After or a "Retry after <time>" in its message says so. Until then neither the timer nor Sync calls Gmail; the page says "Paused by Google's per minute limit. btd continues at <time>." After a pause btd spends half its budget until a sync completes cleanly.
* 5xx answers retry in the call, waiting 1, 2, 4 and 8 s (or Retry-After), at most 5 tries; other 4xx do not. A send or a new draft is not retried after a 5xx, since Gmail may have taken it.
* Anything else shows as "Gmail returned <status>: <message>".

While a sync runs, the old error shows only as quiet "Last try failed" text; a successful sync clears it. Gmail's quota is 6,000 units per user a minute, and a full thread costs 120, so btd keeps every Gmail call inside 4,800 units in any 60 s (GMAIL_UNITS_PER_MINUTE): the first sync runs about 40 threads a minute and shows "First sync: N of M threads" with the time left. Sync calls wait for room; archiving, drafts, sends and opening a thread never wait but count, so the sync slows to match. A first sync that stops partway resumes: each thread keeps Gmail's historyId, and a thread btd holds unchanged is not fetched again.

## API

All under `/api/v1/mail/`, with `mail:read` for reads, `mail:write` for changes and drafts, and
`mail:send` for sending. Browser sessions hold all three; named tokens get them only when the
owner adds them in the token form, and no preset turns on `mail:send`. Changing routes answer
409 while `needsReconnect`, and 502 when Gmail returns an error.

| Route | |
| --- | --- |
| `GET status` | `{ connected, email, syncedAt, error, threads, unread, canModify, needsReconnect }` |
| `GET inbox?q=` | `{ pinned, people, newsletters, notifications }` of rows `{ id, accountId, from, subject, snippet, time, count, labels, unread, pinned, kind, starred, snoozedUntil, labelIds }`; archived threads left out |
| `GET thread?id=` | `{ id, accountId, subject, kind, labels, messages, starred, snoozedUntil, labelIds }`, bodies as text, drafts left out |
| `GET messages/{id}/html?images=1\|0` | `{ html, tooBig, images }`: the sanitized HTML (null without an HTML part, or with `tooBig` over 1 MB) and how many images go through the proxy; messages carry `hasHtml` |
| `GET image?s=&u=` | A remote image through btd. No token needed; 403 without btd's signature, 404 for a refused address, 502 when the upstream fails |
| `GET done` | Archived rows, newest first |
| `GET folder?name=` | Rows of `trash`, `archive`, `starred`, `sent`, `drafts` or `snoozed`; `scheduled` gives the outbox items |
| `GET labels` | `{ labels: [{ id, name, system, color }] }` |
| `GET drafts` · `GET outbox` | Drafts `{ id, threadId, replyTo, to, cc, bcc, subject, body, updatedAt }`; outbox items `{ id, status, sendAt, …, attempts, error }` |
| `GET changes?since=` | `{ changed, removed, cursor }` |
| `POST archive {id}` · `POST unarchive {id}` | Out of or back to Gmail's Inbox; return the row |
| `POST done {id}` · `POST undone {id}` | The same as archive and unarchive, answering `{ ok, id }` as in run 7 |
| `POST read {id, read}` · `POST star {id, starred}` | UNREAD on every message; STARRED on the newest (unstar clears all) |
| `POST labels {id, add, remove}` | Label ids (a user label's name works too); SENT and DRAFT are refused |
| `POST trash {id}` · `POST untrash {id}` | Gmail's Trash, kept 30 days |
| `POST snooze {id, until}` · `POST unsnooze {id}` | Archive now, back unread at `until` |
| `POST drafts {id?, threadId?, replyTo?, to, cc, bcc, subject, body}` | Create or update a Gmail draft; `replyTo` (a message id) sets the thread, In-Reply-To, References and `Re:` once. Addresses are `"a@b"` or `{ name, email }` |
| `POST drafts/delete {id}` | Delete a draft |
| `POST send {draftId? or the draft fields, sendAt?}` | `mail:send`. Into the outbox: `{ outboxId, sendAt }`, 10 s from now or at `sendAt` |
| `POST send/cancel {outboxId}` | `mail:send`. Undo send, or cancel a scheduled or failed item; 409 once sent |
| `POST pin {email, pinned}` | Pin or unpin a sender |
| `POST sync {}` | Sync now; returns the status |

`GET /api/v1/google/status` carries `gmail: { granted, syncedAt, error, threads, canModify, needsReconnect }`, and
`POST /api/v1/google/connect` takes `{ gmail: true }`. `GET /api/v1/search` and the MCP
`search` tool return kind `mail` with `mail:read`. MCP tools: [MCP.md](MCP.md#mail).

A work item made from a thread keeps the reference in its description:
`From mail: <subject>, <sender>, <date> (mail:<threadId>)`.

## Local demo

With `BTD_LOCAL_DEMO=1` the server starts pigeon's fake Gmail on loopback with synthetic
fixtures (every name and address is invented) and reports Gmail as connected, so the Mail
page can be tried without Google. The fake also changes labels, trashes, keeps drafts and
records what it is asked to send; nothing leaves the machine. `POST /api/v1/mail/demo/advance
{ minutes }` (served only in the demo) moves the demo clock forward and runs the outbox and
snooze timers, so undo send, send later and snooze can be tried without waiting. Tests use the
same fake and a guard that fails any request off loopback.
