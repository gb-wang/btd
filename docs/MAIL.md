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
* Sending: every message waits 10 seconds (the `undoSendSeconds` setting: 5, 10, 20 or 30) in btd's outbox with Undo before it leaves, and
  Send later holds it until the chosen time. The timer claims an item before calling Gmail
  and marks it sent after, so it goes exactly once. A Gmail error leaves it with the error and
  is retried up to 3 times; a send cut off by a stop is never repeated and shows as failed
  ("check Sent in Gmail"). Mail is plain text (`text/plain; charset=UTF-8`) unless it has
  rich text or files (see Attachments and rich text below).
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
and MCP answers stay the same size. Received attachments are not stored, only their names, types
and sizes; files uploaded for writing wait in `uploads/` until sent or for 24 h.

## Attachments and rich text

Added December 7, 2026 (run 9, card 26). Code: `server/src/mail/attachments.ts`, `mime.ts` and
`contacts.ts`; tests: `server/src/mail/attachments.test.ts`.

* **Received files are not stored.** Each message keeps only `attachments: [{ id, name, type,
  size, inline, cid }]`; the id is btd's own (`p` plus Gmail's part id). Thread and draft answers
  add `url`, a signed link that works without a token (img tags, the PDF frame and download
  links cannot send one). Without the signature the route needs `mail:read`; a wrong signature
  answers 403, and a file of another account 404.
* **Downloads stay inert.** Every answer carries `X-Content-Type-Options: nosniff`, a
  `sandbox` CSP with `default-src 'none'` and `Cache-Control: private, max-age=3600`. A file
  is a download (RFC 6266 `filename*`) unless `inline=1` and its first bytes show png, gif, jpeg,
  webp or PDF matching the declared type. SVG, HTML, XML and everything else always download,
  as `application/octet-stream`.
* **Quota.** A download is an owner call charged to the card 23 budget: `messages.get` full (60
  units) to find the part, plus `messages.attachments.get` (20 units) when Gmail did not inline
  it, as Google's quota page lists them (6,000 units per user per minute).
* **Images inside the mail.** `cid:` images in the HTML point at the message's inline part through
  the signed attachment route; an unknown cid is dropped.
* **Older mail.** A thread with messages synced before attachments were kept refreshes from
  Gmail once when opened (the HTML rule above).
* **Uploads.** `POST uploads` (multipart field `file`, one file per call) keeps the file in
  `uploads/` beside the database (mode 0700), named by a random id, tied to the account that
  made it. It is removed after a successful send, by `POST uploads/delete`, or by a timer
  after 24 h.
* **Gmail's 25 MB limit.** A single upload over 25 MB answers 413, and so does a send or draft
  whose new and kept files together go over 25 MB ("Attachments are over Gmail's 25 MB limit").
  A message over 4 MB goes to Gmail through its multipart upload endpoint.
* **Rich text.** `html` in send and drafts is sanitized again on the server (card 24's sanitizer,
  remote images left as they are) and sent as `multipart/alternative` with a plain text part made
  from it. Files wrap it in `multipart/mixed`, base64 with RFC 2231 file names. Without either,
  mail stays plain text.
* **Forward and drafts.** `forwardAttachments: [{ messageId, attId }]` fetches files from a
  message and attaches them. Drafts are saved to Gmail with the same MIME, so they reopen with
  their files; GET drafts lists them, and re-saving keeps the ones listed in
  `forwardAttachments`. The outbox stores the built message, as before, and sends it once.
* **Signature.** `GET` and `PUT signature { html }`: stored sanitized, at most 10 KB. The web
  inserts it; the server never adds it on its own.
* **Recipient suggestions.** `GET contacts?q=` gives at most 8 `{ name, email, count, lastAt }`
  from synced and sent mail: people you sent to most first, then the most recent. It matches the
  start of a name or address, ignoring case and accents, and never lists your own address.
* **Not over MCP.** `get_mail_thread` lists file names, types and sizes only. There is no
  download or send tool.

## Triage

Added December 8, 2026 (run 10, card 28). Code: `server/src/mail/triage.ts` and `mail.ts`; tests:
`server/src/mail/triage.test.ts`. Set aside, sender statuses, reminders, due dates and steps are
btd's own (tables `mail_meta` and `mail_senders`); Gmail only sees the archive and label changes
they cause. Like the other mail tables they stay out of Export.

* **Set aside.** `POST aside {id, aside}` archives the thread in Gmail and lists it under
  `folder?name=aside`; `aside: false` puts it back in the Inbox. A new reply (Gmail puts the
  thread back in the Inbox) clears it, as with done.
* **Gatekeeper** (on by default). On sync, a sender btd has not seen before is new unless the
  owner wrote to them (synced Sent mail). Senders btd held before this change count as known.
  New senders' Inbox threads carry `newSender` and list under `new_senders`.
  `POST senders {email, status}` with `allowed` clears it, `new` marks them new again, and
  `blocked` archives their Inbox threads now and on every later sync; they list under
  `blocked`. Nothing is deleted. Unblocking (`allowed` or `new` on a blocked sender) returns the
  threads the block archived to the Inbox in one `batchModify`, unless the owner moved, trashed or
  marked them done since, and answers their ids as `restored`. The owner's own address cannot be
  blocked (400). The web's z and toast Undo after Block unblock, so the mail comes back. With the gatekeeper off (`PUT settings`) no thread shows as new, and blocks still apply.
* **Waiting on reply.** Sync also covers Sent threads of the last 30 days, inside the same Gmail
  budget. A thread waits when its newest message is the owner's, older than the waiting days
  (default 3, in `settings`), and it is neither done (archived after mail came in) nor trashed.
* **Follow up reminders.** `POST remind {id, at}`, or `remindAt` on send and drafts (set on the
  sent thread once it goes). A timer checks every minute; reminders are stored, so a restart only
  delays them. A reminder on a trashed thread clears without firing. At its time btd fetches the thread: if someone else replied after the newest
  message at the time it was set, the reminder just clears. Otherwise the thread goes back to the
  Inbox with its newest message unread and shows `noReply` ("No reply yet"). It fires once.
* **Deadlines.** `POST due {id, date, time?}` (a day in the owner's time zone, the calendar's
  setting, and an optional HH:MM) and `POST steps {id, steps}` (at most 20, 200 characters each).
  Every input is checked before anything is written. `due.overdue` is computed in that time zone; `folder?name=due` lists them soonest first.
* **Bulk and undo.** `POST bulk {ids, action, params?}` acts on up to 500 threads: done, undone,
  read, unread, star, unstar, label (`params.add`, `params.remove`), snooze (`params.until`),
  aside, unaside, trash and untrash. Every action goes to Gmail's `messages.batchModify`
  (1000 messages and 50 units a call): trash adds the TRASH label and untrash removes it, which
  Google's labels guide allows (developers.google.com/workspace/gmail/api/guides/labels), with no
  thread fetched again. 500 threads and their undo stay far inside the 4,800 unit minute. Everything is
  charged to the account's Gmail budget as an owner call. It answers per thread results and an
  undo token; `POST bulk/undo {token}` puts labels, trash, set aside and snoozes back, once,
  within 10 minutes. Tokens live in memory, so a restart ends them.
* **Inbox counts.** Rows carry `newSender`, `blocked`, `waiting`, `noReply`, `aside`, `due`,
  `steps`, `remindAt` and `groupKey` (the sender's address, for grouping); threads also carry
  `stepList`. The inbox answer adds `summary { people, newSenders, dueToday, overdue, waiting, noReply }`. `people` counts the web's People
  section: open people rows that are not pinned, due, no reply yet, new senders or waiting.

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
and on `POST /api/v1/mail/sync` (the Mail page's Sync button).

After connection, a separate background pass lists all thread IDs in pages of 100 with spam and trash included. It fetches missing threads using the shared quota budget. The next page token persists, and a restarted pass skips threads already stored. A history gap refreshes previously stored threads outside the inbox window. Only a Gmail 404 removes them. For 2,000 missing threads, 120 units per full thread at 4,800 units per minute takes roughly 50 minutes plus listing and network time. Storage grows with message text and sanitized HTML; attachment bytes are fetched on demand.

`POST /api/v1/mail/backfill` starts or resumes the pass. `GET /api/v1/mail/status` reports backfill.done, threads, total and error. Gmail may estimate the total during a pass.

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
| `GET messages/{id}/attachments/{attId}?inline=1&s=` | A received file, streamed from Gmail; with `s` (from the attachment's `url`) no token is needed |
| `POST uploads` · `POST uploads/delete {id}` | Upload one file (multipart `file`), `{ id, name, type, size }`; 413 over 25 MB |
| `GET signature` · `PUT signature {html}` | `{ html }`, sanitized, at most 10 KB |
| `GET contacts?q=` | At most 8 `{ name, email, count, lastAt }` |
| `GET done` | Archived rows, newest first |
| `GET folder?name=` | Rows of `trash`, `archive`, `starred`, `sent`, `drafts`, `snoozed`, `aside`, `blocked`, `waiting`, `due` or `new_senders`; `scheduled` gives the outbox items |
| `GET labels` | `{ labels: [{ id, name, system, color }] }` |
| `GET drafts` · `GET outbox` | Drafts `{ id, threadId, replyTo, to, cc, bcc, subject, body, html, messageId, attachments, updatedAt }`; outbox items `{ id, status, sendAt, …, attempts, error }` |
| `GET changes?since=` | `{ changed, removed, cursor }` |
| `POST archive {id}` · `POST unarchive {id}` | Out of or back to Gmail's Inbox; return the row |
| `POST done {id}` · `POST undone {id}` | The same as archive and unarchive, answering `{ ok, id }` as in run 7 |
| `POST read {id, read}` · `POST star {id, starred}` | UNREAD on every message; STARRED on the newest (unstar clears all) |
| `POST labels {id, add, remove}` | Label ids (a user label's name works too); SENT and DRAFT are refused |
| `POST trash {id}` · `POST untrash {id}` | Gmail's Trash, kept 30 days |
| `POST snooze {id, until}` · `POST unsnooze {id}` | Archive now, back unread at `until` |
| `POST drafts {id?, threadId?, replyTo?, to, cc, bcc, subject, body, html?, attachments?, forwardAttachments?, remindAt?}` | Create or update a Gmail draft; `replyTo` (a message id) sets the thread, In-Reply-To, References and `Re:` once. Addresses are `"a@b"` or `{ name, email }` |
| `POST drafts/delete {id}` | Delete a draft |
| `POST send {draftId? or the draft fields, sendAt?}` | `mail:send`. Into the outbox: `{ outboxId, sendAt }`, `undoSendSeconds` (default 10 s) from now or at `sendAt` |
| `POST send/cancel {outboxId}` | `mail:send`. Undo send, or cancel a scheduled or failed item; 409 once sent |
| `POST pin {email, pinned}` | Pin or unpin a sender |
| `POST aside {id, aside}` · `POST remind {id, at}` · `POST due {id, date, time?}` · `POST steps {id, steps}` | Triage; each answers the row |
| `POST senders {email, status}` | `allowed`, `blocked` or `new`; `{ ok, email, status, restored }`; 400 for the owner's address |
| `POST bulk {ids, action, params?}` · `POST bulk/undo {token}` | `{ results: [{ id, ok, error? }], undo }`; undo within 10 minutes |
| `GET settings` · `PUT settings {gatekeeper, waitingDays, undoSendSeconds?}` | Mail settings; `undoSendSeconds` is 5, 10, 20 or 30 (default 10), sets the send hold, and is kept when left out |
| `GET senders?status=blocked` | `{ senders: [{ email, name, blockedAt }] }`, newest first, also for senders with no mail left (`name` is null then); `allowed` and `new` work too |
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

## Folders and rules

Folders are local to each account. Muted senders, spam and trash appear in All mail. Other threads are sorted by people and replies, code words, exact sender, sender domain or folder words, then recipient aliases. The final destination is Other. Recipient matching includes To, Cc and Delivered-To, ignores case and removes plus tags. Important selects inbox threads with a waiting person, reply, recent code, unread recent travel, action words, star, pin, due date or fired reminder.

| Method | Route under /api/v1/mail | Result |
|---|---|---|
| GET | folders | Ordered slug, name, total and unread count |
| GET | folder?name=slug | Rows including folder, hidden and archived |
| GET, PUT | rules | Read or replace folders, mute and codeWords |
| POST | rules/import | Merge rules and return rules, added and skipped entries |

Folder records contain name, stable slug, addresses, senders and words. Import also accepts names without slugs. Entries beginning with TODO are reported as skipped. Rule changes refile stored messages locally.
