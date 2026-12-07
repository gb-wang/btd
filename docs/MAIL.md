# Mail

Added December 7, 2026 (run 7), ported from pigeon (same owner). Code: `server/src/mail/`,
`server/src/secretBox.ts`, `shared/lib/mail.ts` and `shared/lib/classify.ts`; tests:
`server/src/mail/mail.test.ts`.

btd keeps a read only copy of the owner's Gmail inbox, so the web's Mail page, the REST API and
MCP can show and search it next to tasks and the calendar. Gmail stays the original.

## What btd does and does not do

* It reads Gmail with one scope, `https://www.googleapis.com/auth/gmail.readonly`. It never
  sends, deletes, archives, labels or marks mail read in Gmail.
* Done and pinned senders are btd's own state. Done hides a thread until someone else writes
  in it again; a pinned sender's threads lead the inbox.
* The inbox has four sections: Pinned, People, Newsletters and Notifications. A thread's kind
  comes from Gmail's category labels, a List-Unsubscribe header and no-reply senders
  (`shared/lib/classify.ts`).

## What is stored

In btd's database, in tables named `mail_*`:

* the Gmail address and its user labels;
* threads (subject, kind, newest time) and messages (from, to, cc, subject, snippet, labels,
  date, unread and the body as plain text);
* the sync point (Gmail's history id), the last sync time and its error;
* done marks, pinned senders, and a change list for `GET /api/v1/mail/changes`.

HTML bodies become plain text during sync: scripts, styles, images and every tag are dropped,
and nothing remote is fetched or kept. Attachments are not stored.

Export leaves the mail tables out: they are a cache of Gmail, which keeps the original. The
Data page counts threads and messages once Gmail is connected. Counts only, never content.

## Sync

The first sync pulls the inbox threads of the last 30 days (`MAIL_WINDOW_DAYS`). Later syncs
ask Gmail's history for what was added since the stored history id. When Gmail no longer has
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
2. On its OAuth consent screen, add the scope `.../auth/gmail.readonly`.
3. In btd, open Settings › Connections › Google and press **Connect Gmail**. Google asks for
   Gmail read access on the same account (incremental consent, `include_granted_scopes`); the
   calendar keeps working the whole time.
4. The first sync starts at once. Mail appears under Mail in the sidebar.

## API

All under `/api/v1/mail/`, with `mail:read` for reads and `mail:write` for changes. Browser
sessions hold both; named tokens get them only when the owner adds them in the token form.

| Route | |
| --- | --- |
| `GET status` | `{ connected, email, syncedAt, error, threads, unread }` |
| `GET inbox?q=` | `{ pinned, people, newsletters, notifications }` of rows `{ id, accountId, from, subject, snippet, time, count, labels, unread, pinned, kind }`; done threads left out |
| `GET thread?id=` | `{ id, accountId, subject, kind, labels, messages }`, bodies as text |
| `GET done` | Rows marked done, newest first |
| `GET changes?since=` | `{ changed, removed, cursor }` |
| `POST done {id}` · `POST undone {id}` | Done in btd only |
| `POST pin {email, pinned}` | Pin or unpin a sender |
| `POST sync {}` | Sync now; returns the status |

`GET /api/v1/google/status` carries `gmail: { granted, syncedAt, error, threads }`, and
`POST /api/v1/google/connect` takes `{ gmail: true }`. `GET /api/v1/search` and the MCP
`search` tool return kind `mail` with `mail:read`. MCP tools: [MCP.md](MCP.md#mail).

A work item made from a thread keeps the reference in its description:
`From mail: <subject>, <sender>, <date> (mail:<threadId>)`.

## Local demo

With `BTD_LOCAL_DEMO=1` the server starts pigeon's fake Gmail on loopback with synthetic
fixtures (every name and address is invented) and reports Gmail as connected, so the Mail
page can be tried without Google. Tests use the same fake and a guard that fails any request
off loopback.
