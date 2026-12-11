# btd's work items over MCP

Added November 17, 2026. Code: `server/src/mcp.ts`, tests: `server/src/mcp.test.ts`.

btd serves its work items as an MCP server, so Claude (or any MCP client) can read and change
tasks. It is part of btd's own server: no separate process, no new dependency, and no AI in btd
(btd only answers tool calls; the client is the one that thinks).

## Endpoint

`POST /api/mcp` — Streamable HTTP without sessions. Each POST carries one JSON-RPC 2.0 message
and gets one JSON answer; notifications get `202`. `GET` answers `405` (no server-sent stream).
Supported methods: `initialize`, `ping`, `tools/list`, `tools/call`.
`GET /api/v1/mcp/tools` (any valid token) returns this address and the full tool catalog, in `tools/list` order,
with each tool's scope and whether it only reads or can delete; the web's Agents & MCP page shows it.

Authentication is an ordinary btd access token as `Authorization: Bearer <token>`, created in
Settings › Connections › Access tokens. Connecting needs `tasks:read`, `calendar:read`, `calendar:write`, `screentime:read`, `mail:read`, `goals:read`, `notes:read` or `notes:write`; the work item
tools need `tasks:read` (write tools `tasks:write`), the calendar tools `calendar:read` (event writes `calendar:write`), and `tools/list` shows only the tools the token may call. A read-only token is
the safe choice for a client that should only look.

## Tools

The tools take what a person would say rather than ids: a project by identifier or name, an item
by key (`BTD-12`, any case), a state by name or group, labels by name. Every write goes through
`WorkItems`, so the rules in [WORK-ITEMS.md](WORK-ITEMS.md) hold here as well.

| Tool | Scope | |
| --- | --- | --- |
| `list_projects` | read | Projects with their states, labels and open item count |
| `list_work_items` | read | Filter by project, state groups or state, priority, label, text, due range, parent; open items by default, soonest due first |
| `get_work_item` | read | One item with description, sub-items and the last 50 history entries |
| `create_work_item` | write | Name, project, and optionally description, state, priority, labels, parent, dates |
| `update_work_item` | write | Any field; `add_labels` / `remove_labels`; null clears a date or parent; `project` moves it |
| `complete_work_item` | write | Moves it to the project's completed state |
| `archive_work_item` · `restore_work_item` | write | Archive needs a completed or cancelled item |
| `delete_work_item` | write | Soft delete; marked destructive |
| `create_label` | write | A label in a project |
| `create_project` | write | A project by identifier, optional name and colour, with Plane's default states; a taken identifier is refused |
| `update_project` | write | Name (null clears), colour, archived, and a new identifier (renamed on rules, periods and timer sessions; item keys follow) |
| `list_events` | calendar | Events overlapping `from` to `to` (at most 62 days), from btd's cached copy; filter by calendar name or id and text |
| `free_busy` | calendar | Merged busy blocks in a time zone; skips all day, free (working location) and declined events. Computed locally, no Google call |
| `get_day` | calendar | One day from `calendarDays`: events, plus tasks and screen time when the token holds those scopes, and the running timer with `tasks:read`. Weather and the brief and report pages were removed with ADR 0006 |
| `search` | read, calendar or mail | One query over work items, cached events and mail (kind `mail` with `mail:read`; also `GET /api/v1/search`); results carry `kind`, `ref`, `title`, `snippet`, `day` and follow the token's scopes |
| `list_calendars` | calendar | Enabled calendars with id, name, colour, primary and whether btd can write to them |
| `create_event` | calendar write | Title, start and end (days for all day), optional calendar (default the primary; when it is hidden in btd or read only, the call is refused and lists the writable calendars, never another calendar), location, description, guests, reminders, Meet link. Goes through Google; a read only calendar is refused |
| `update_event` | calendar write | Event as `calendarId/eventId` or id plus calendar; only the fields sent; start and end together; `move_to` another calendar |
| `delete_event` | calendar write | Event as above; `scope` one, following or all for a series; guests are not emailed unless `notify`. Marked destructive |

### Screen time

Read only, scope `screentime:read`, over the Mac's uploaded days (the same data as `/api/v1/screen-time/day` and `/overview`). Idle time never counts. Seconds are integers with a readable `duration`; local times use the day's recorded zone.

| Tool | Scope | |
| --- | --- | --- |
| `screen_time_day` | screentime | One day: total, first and last activity, categories, focus, switches, late night, top apps and websites; with `tasks:read` also time per project. No recording gives total 0 |
| `screen_time_range` | screentime | Per day totals and one merged summary, at most 92 days |
| `screen_time_breakdown` | screentime | One dimension over a range: `app`, `website`, `page`, `url`, `window`, `document`, `repo`, `category`, or `project` (also `tasks:read`). Optional `app` filter (bundle id or name), `limit` 25 by default and 200 at most, plus the seconds left out. At most 31 days (92 for project). `page` and `url` are optional recorder signals: when missing the list is empty with a note |

Full URLs come back with query values hidden (`?token=…`, names kept) and fragments removed; rows that match after hiding are merged.

### Mail

Over btd's copy of the Gmail inbox ([MAIL.md](MAIL.md)). Reads need `mail:read`; changes and
drafts need `mail:write` and go to Gmail (gmail.modify). Bodies are plain text. A tool is in
`tools/list` only when the token holds its scope.

**Agents draft, Gabriel sends.** There is no send tool, and none will be added: sending needs
`mail:send`, which only the REST send route checks, which no token preset includes, and which
the token form marks as dangerous. An agent writes a draft with `create_mail_draft`; the owner
reviews and sends it from the Mail page.

| Tool | Scope | |
| --- | --- | --- |
| `list_mail_threads` | mail | Open threads newest first, with `section` (pinned, people, newsletters, notifications, or the folders archive, starred, snoozed, drafts, waiting, aside, due, new_senders, blocked), optional `q` and `limit` (25, at most 100); archived threads are left out of the sections. Rows carry `starred`, `snoozedUntil`, `labelIds` and the triage fields (`newSender`, `waiting`, `noReply`, `aside`, `due`, `steps`, `remindAt`) |
| `get_mail_thread` | mail | One thread by `id`, with every message: from, to, date, text body and its attachments by name, type and size (no download tool) |
| `search_mail` | mail | Threads whose subject, sender or text holds `q`, archived ones included; `limit` 20 by default |
| `archive_mail` | mail write | Archive a thread (this is done in btd); `archived: false` puts it back in the Inbox |
| `mark_mail_read` | mail write | Mark read, or unread with `read: false` |
| `star_mail` | mail write | Star the newest message, or unstar the thread with `starred: false` |
| `label_mail` | mail write | `add` and `remove` Gmail labels by name or id; an unknown label is refused with the list |
| `snooze_mail` | mail write | Archive now, back in the Inbox and unread at `until` (ISO time) |
| `create_mail_draft` | mail write | A draft: `to`, `cc`, `bcc`, `subject`, `body` or `html`; `replyTo` (a message id) makes a reply in that thread with `Re:` once; `id` updates a draft and keeps what the call leaves out (formatting and files too); `dropFiles` removes the files |
| `set_mail_deadline` | mail write | `id`, `date` (YYYY-MM-DD in the owner's time zone, or null), optional `time` (HH:MM) and `steps` (texts, at most 20) |
| `set_mail_aside` | mail write | `id`, `aside`: archive to read later, listed under aside; false puts it back |
| `set_mail_reminder` | mail write | `id`, `at` (ISO time or null): back in the Inbox, unread, as no reply yet, if nobody replied by then |
| `allow_or_block_sender` | mail write | `email`, `status` (`allowed`, `blocked` or `new`); blocking archives their mail now and on later syncs, never deletes; unblocking returns the threads the block archived (answers `restored`); the owner's own address is refused |

### Goals and notes

Card 33 (`server/src/goals.ts`, `notes.ts`; REST routes under `/api/v1/goals` and `/api/v1/notes`, in `/api/openapi.json`).
Goals and notes are archived, never deleted. A note's `day` is the owner's day (Settings › Server time zone) it was written in.

| Tool | Scope | |
| --- | --- | --- |
| `list_goals` | `goals:read` | Goals, pinned first in the owner's order; `include_archived` adds archived ones. Each: `id`, `title`, `why`, `targetDate`, `progress` (0 to 100), `pinned`, `pinOrder`, `archivedAt`, `createdAt`, `updatedAt` |
| `save_note` | `notes:write` | `text`; answers `{ note }` with `id`, `text`, `day`, `createdAt`, `updatedAt`, `archivedAt`, `convertedTo` |
| `get_notes_bundle` | `notes:read` | `date` (YYYY-MM-DD, default the owner's today): `{ date, timeZone, notes, importantMail, importantTasks }` |
| `mark_important` | `importance:write` | `kind` (`mail` or `task`), `id` (thread id, or a key like `BTD-12`), `important` (true, false or null), `reason` (one line, needed unless `important` is null). An agent mark beats btd's rules (mail: unread from a person, or Gmail IMPORTANT from an allowed sender; tasks: urgent or high, or due within 3 days); null hands the item back to the rules. Same as `PUT /api/v1/importance`. Answers `{ kind, id, important, reason, by }` |

Goal writes over REST need `goals:write`. Turning a note into a task or a draft (`POST /api/v1/notes/convert`) needs
`notes:write` plus `tasks:write` or `mail:write`, and never sends; there is no MCP tool for it.

## Agents and apps without MCP

A client like isle can do the same writes over REST with a token holding the same scope
(the OpenAPI file at `/api/openapi.json` has the bodies):

| Write | MCP tool | REST route | Scope |
| --- | --- | --- | --- |
| Create an event | `create_event` | `POST /api/v1/calendar/events` | `calendar:write` |
| Change or move an event | `update_event` | `PATCH /api/v1/calendar/events/{calendarId}/{eventId}` | `calendar:write` |
| Delete an event | `delete_event` | `DELETE /api/v1/calendar/events/{calendarId}/{eventId}?scope=one` | `calendar:write` |
| Create a calendar | none | `POST /api/v1/calendar/calendars` | `calendar:write` |
| Create a project | `create_project` | `POST /api/v1/btd/projects/promote` | `tasks:write` |
| Rename, recolour, archive | `update_project` | `POST /api/v1/btd/projects/update` | `tasks:write` |
| Change an identifier | `update_project` | `POST /api/v1/btd/projects/rename` | `tasks:write` |

## Connecting Claude

Claude Code (production, or `http://127.0.0.1:3000/api/mcp` locally):

```sh
claude mcp add --transport http --scope user btd https://btd.gbwang.me/api/mcp \
  --header "Authorization: Bearer <token>"
```

Claude Desktop and other clients that start a local command go through btd's own stdio bridge,
`scripts/mcp-stdio.ts` (no dependencies, nothing downloaded at launch). It reads JSON-RPC lines
on stdin, posts each to `/api/mcp` with `BTD_TOKEN`, and writes the answers to stdout in order. A
refused token or an unreachable server comes back as a JSON-RPC error the client shows.

To add it to Claude Desktop, run this from the checkout and restart the app:

```sh
bun run mcp:install                 # asks for the token, checks it, then writes the config
bun run mcp:install -- --remove     # takes it out again
```

The installer writes `mcpServers.btd` into
`~/Library/Application Support/Claude/claude_desktop_config.json` with this Bun's absolute path
(the app does not see the shell's PATH), keeps every other key, saves the old file as `.bak`
and leaves the file readable only by you, since it holds the token. `--url` points it at a
local server (`http://127.0.0.1:3000`), `--config` at another client's config file of the same
shape. Any other stdio client can use the same entry:

```json
{ "mcpServers": { "btd": { "command": "/Users/<you>/.bun/bin/bun", "args": ["<checkout>/scripts/mcp-stdio.ts"],
  "env": { "BTD_URL": "https://btd.gbwang.me", "BTD_TOKEN": "<token>" } } } }
```

The bridge moves with the checkout: run the installer again if the repository moves.

claude.ai's custom connectors sign in with OAuth, which btd does not offer, so they cannot use
this endpoint yet.

## Not yet

- No series scope when editing an event (the REST route has none either).
- No OAuth, so no claude.ai web or mobile connector.

Mail folder queries use `list_mail_threads` with `section: "folder:<slug>"`. Use `folder:important` for important inbox threads or `folder:all` for every stored thread, including muted mail, spam and trash. Rows include folder and hidden. The existing `people` section still means open unpinned people. The separate `folder:people` includes archived conversations.
