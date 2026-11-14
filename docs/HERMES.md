# Agents: Hermes in btd

**Superseded.** On November 14, 2026 the owner moved the Agents tab to rakazo
([RAKAZO.md](RAKAZO.md)). This page applies only when `RAKAZO_URL` is not set. It is kept
until the owner decides whether to remove it. The per-bot accent colour, thumbnails and the
filterable collection the owner asked for here are now tracked against rakazo in RAKAZO.md.

The Agents page shows and continues the owner's [Hermes Agent](https://github.com/NousResearch/hermes-agent)
conversations, the same chats he has on Telegram, with Hermes as the only engine. It is laid
out as [rakazo](https://github.com/elie222/rakazo) lays out its bots: every Hermes profile is a
bot with its own chats, memory, tasks and role, and a bot's panel opens beside its thread.
[hermes-desktop](https://github.com/fathah/hermes-desktop) was the reference for how a client
speaks to Hermes. Written November 13, 2026 from the exported client spec and the live host.

## The rule

Hermes is the source of truth, not Telegram. Hermes stores every turn from every platform,
including tool calls, tool output, errors and timing; the Telegram Bot API cannot read history
at all. So btd talks to Hermes, and Telegram and btd become two views of the same sessions.

btd stores nothing about the chats. Every read goes to Hermes on demand; the only state btd
keeps is the connection (Settings › Agents) and, in the browser, the chosen bot filter.

## Two Hermes surfaces

| Surface | Where | Auth | Used for |
| --- | --- | --- | --- |
| API server | `127.0.0.1:8642` on the Hermes host | one bearer key **per profile** | sessions, messages, turns (SSE), runs: stop, steer, approval, clarify |
| Dashboard | `127.0.0.1:9119` on the Hermes host | one session token for the host (`X-Hermes-Session-Token`) | kanban (`/api/plugins/kanban/*`), memory status, MEMORY.md and USER.md through `/api/fs/read-text`, SOUL.md (`/api/profiles/{name}/soul`), skills, cron jobs, media files |

The default profile answers at the API server's root; every other profile at `/p/<profile>/…`
with that profile's own key (the default key gets 401 there). The dashboard serves the whole host
and takes `?profile=` on per-profile routes. Its token is `HERMES_DASHBOARD_SESSION_TOKEN` in the
host's `~/.hermes/.env` (restart `hermes dashboard` after setting it); the dashboard's browser
login (basic auth and cookies) is a different path and is not used.

Both listen on the Hermes host's loopback. btd's server runs elsewhere, so it reaches them over
a tunnel or a private network, for example from the btd host:

```sh
ssh -N -L 8642:127.0.0.1:8642 -L 9119:127.0.0.1:9119 Oracle
```

## What btd does

Server, `server/src/agents/`:

- `config.ts`: the connection and one key per bot, saved from Settings › Agents in the `meta`
  table, with `HERMES_API_URL`, `HERMES_DASHBOARD_URL`, `HERMES_DASHBOARD_SESSION_TOKEN`,
  `HERMES_MEDIA_ROOTS`, `HERMES_API_KEY` (default profile) and `HERMES_API_KEY_<PROFILE>` as the
  environment fallback. Secrets are write only; reads give the last four characters.
- `upstream.ts`: the two surfaces with the right key, prefix and headers. A refused key is
  reported as Hermes refusing it (502), never as a btd sign-in problem.
- `redact.ts`: credential redaction before anything leaves the server: Telegram bot tokens,
  provider keys, GitHub, Slack, AWS and Google keys, btd tokens, `Authorization` headers,
  `KEY=value` assignments, private key blocks, and every secret this server itself holds.
- `messages.ts`: stored rows cleaned: `<memory-context>` blocks, trailing `[System: …]` notes
  and out-of-band wrappers stripped from user turns; `session_meta` and `hidden` rows dropped;
  tool output cut at 20 KB (an `{"output": …}` envelope keeps its shape); failed turns carry
  their error surface when the API exposes `display_metadata`.
- `routes.ts`: `/api/v1/agents/*` (listed in `openapi.ts`; the API docs page shows them).
  Reads need `agents:read`, writes `agents:write`. A turn is `POST /api/v1/agents/chat`, which
  relays Hermes's server-sent events through the redactor; `run.completed`'s stored rows come
  back in the same cleaned shape as history so the browser reconciles with exactly what Hermes
  stored. Media is `GET /api/v1/agents/media`, streamed from the dashboard only for paths under
  the allowed roots and never as HTML.
- `synthetic.ts`: a synthetic Hermes for the tests and for `scripts/synthetic-hermes.ts`.

Browser, `web/src/ui/agents/`:

- `model.ts`: stored rows folded into a thread (bubbles, "Used N tools" groups with outputs
  attached by call id, blocked and failed steps, failed-turn cards, notices, day marks); the live
  turn reduced from stream events (text, tools, commentary, approvals, clarify questions,
  subagents, steers, terminal state); the chat list grouped by day. Tested.
- `markdown.ts`: markdown-it with HTML off, KaTeX with code protected first, highlight.js
  with a copy button, Mermaid loaded lazily from `/vendor` under `securityLevel: "strict"`,
  `||spoilers||`, `•` bullets, `MEDIA:/path` cards, `[[audio_as_voice]]`. Every result passes
  DOMPurify, Mermaid's SVG included. Links open in a new tab with `rel="noopener noreferrer"`.
  Ported from the Hermes host's own chats viewer (`public-tools/chats/assets/app.js`). Tested.
- `store.ts`: profiles, the chat list, the open chat with its cursor, the live turn. History
  is polled every 8 seconds while a chat is open (turns that happen on Telegram arrive that
  way) and the list every 32 seconds; a turn sent here streams, then reconciles with storage.
- `AgentsPage.tsx`, `Thread.tsx`, `BotPanel.tsx`: the page, the thread with its composer
  (Enter sends, Shift+Enter breaks, images paste or attach, Stop during a turn, a note sent
  mid-turn becomes a steer), and the bot panel: Now (Hermes health, running turns, live chats,
  kanban workers, schedule), Tasks (the Hermes kanban board: add, move, assign, comment,
  delete, task drawer with runs and comments), Memory (provider, MEMORY.md notes, USER.md,
  SOUL.md with editing), About (role, skills).
- `settings/Agents.tsx`: the connection, a connection check per bot, and the bots.

Routes: `#agents`, `#agents/<profile>`, `#agents/<profile>/<session>`.

## Attachments

Hermes's own browser upload (`POST /api/chat/file-upload`) is switched off on the owner's
dashboard and capped at 16 MiB, so btd keeps attachments itself (`server/src/agents/files.ts`):

- Any file attaches in the composer, by the picker, by pasting, or by dropping it anywhere on
  the chat. Pasted text of 1,500 characters or 20 lines becomes a `pasted-text.txt` chip.
- Images up to 6 MB (8 MB together) ride inside the turn as `image_url` parts.
- Text files up to 256 KB are inlined into the turn as `<file name="…" mime="…">…</file>`
  blocks, the shape hermes-desktop uses, so the bot reads them without a round trip. The thread
  shows such a block as a folded card with the file's first lines.
- Everything else is streamed to `POST /api/v1/agents/upload` (up to 1 GiB, kept thirty days
  under `data/agent-files`) and the turn carries `[Attached file: <url>]`, where the url is
  `GET /api/v1/agents/file?id=<64 hex>`: the id is the whole secret, so the bot fetches it
  without a btd token. Production nginx needs the `location = /api/v1/agents/upload` block in
  `scripts/deploy/nginx.conf` for bodies above 26 MB.

## Stored messages

Each row from `GET /api/sessions/{id}/messages` has `id, role, content, tool_calls,
tool_call_id, tool_name, timestamp, finish_reason, reasoning, display_kind`. A turn is stored as
`user`, then `assistant` with `tool_calls` and `finish_reason: "tool_calls"`, then one `tool`
row per call (content a JSON string such as `{"output": "hi", "exit_code": 0, "error": null}`),
repeated per round, then `assistant` with the final text, then `session_meta`. `id` is the sync
cursor. `display_kind` is `steer` (sent mid-reply), `failed_turn`, `hidden` (never shown) or
`internal_notification`; a user message sent through `chat/stream` is also stored with that
last kind, so btd shows such a row as a notice only when it reads like one (starts with `[` or
`<`) and this tab did not send it.

## Stream events

`POST /api/sessions/{id}/chat/stream` answers `text/event-stream`; every payload carries
`session_id`, `run_id`, `seq` and `ts`. Seen on the host, in order for one tool turn:
`run.started`, `message.started`, `tool.started`, `tool.completed`, `assistant.delta`,
`assistant.completed`, `run.completed` (with the turn's stored `messages`), `done`. Also
handled: `run.queued`, `tool.progress`, `tool.failed`, `message.interim` /
`assistant.commentary` (skipped when `already_streamed`), `reasoning.available`,
`subagent.start` / `subagent.complete`, `approval.request` (`request_id`, `command`,
`description`, `choices` of `once`, `session`, `always`, `deny`), `clarify.request`
(`prompt_id`, `question`, `choices`, `multi_select`, `execution_generation`; the API server's
source lists it among the control events it forwards), `approval.responded`,
`clarify.settled`, `run.steered`, `run.stopping`, `run.failed`, `run.cancelled`,
`run.interrupted`. Only `run.completed` means success; a dropped stream is shown as
interrupted and the history is read again from storage.

## Verified on the host, November 13

- The six profiles, their `/p/<profile>` routing and per-profile keys; `GET /v1/capabilities`
  names the bot (`model: "Chief"`).
- The session and message shapes above, the `source` values and `is_internal_child`.
  `/messages` rows do **not** carry `display_metadata`, so a failed turn's card shows the stored
  text; the error surface would only come from `state.db`.
- A turn on a throwaway `api_server` session: `run.started`, `message.started`,
  `assistant.completed`, `run.failed` (the provider was rate limited at the time) and `done`;
  the user row stored as `internal_notification`, the reply as `failed_turn`, then
  `session_meta`. `run.failed` carries `messages` like `run.completed`, and btd keeps them.
- `POST /v1/runs/{run_id}/steer` takes `input`, `message` or `text`; btd sends `message`.
- A clarify answer is stored as the `clarify` tool call's result (`{"answers": {qid: …},
  "outcome", …}`), so a reloaded chat shows it inside the tool group.
- The dashboard's session-token provider: `HERMES_DASHBOARD_SESSION_TOKEN` in the host's
  `~/.hermes/.env` registers it on start (`/api/status` lists `session-token`), and the
  `X-Hermes-Session-Token` header then answers `/api/auth/me`, `/api/profiles`, the kanban
  plugin, `/api/memory`, `/api/fs/read-text`, `/api/cron/jobs`, `/api/skills` and
  `/api/profiles/{name}/soul` with 200. The proxy follows the live shapes: the board's
  `columns` is a list of `{name, tasks}`, memory providers report `available` and
  `configured`, cron jobs carry `schedule_display` and ISO `next_run_at`, task details carry
  `links`, `read-text` answers `text` and `byteSize`.
- `GET /api/fs/download?path=` serves any file the Hermes user can read, which is why btd
  only forwards paths under the media roots in Settings › Agents.

## Still unverified

1. Whether `chat/stream` on a `telegram` session works, and whether its reply reaches Telegram
   (the API server has a `session_history_delivery` setting for API sessions; nothing was
   sent to a real chat).
2. A clarify question raised live over the API stream (none occurred during the check).
3. Turns started on Telegram have no push event; polling covers them.

## Production

btd runs on a different host from Hermes, and both Hermes surfaces listen on loopback. The
dashboard is already published with TLS at the owner's dashboard host; the API server joins
it under `/hermes-api/` with the `location` in `scripts/deploy/hermes-api-location.conf`.
Then:

1. Deploy btd (`./scripts/deploy.sh`), which ships the Agents page and routes.
2. In btd › Settings › Access & API, create an access token with `settings:write`.
3. On the Hermes host run `scripts/hermes-connect.sh` with `BTD_URL`, `BTD_TOKEN`,
   `--api https://<host>/hermes-api --dashboard https://<host>`. It reads every profile's
   `API_SERVER_KEY` and the dashboard token from the Hermes home and sends them to btd over
   HTTPS; nothing passes through a third machine. Re-running it updates the keys.
4. In btd › Settings › Agents, press **Check connection**: every bot should answer with its
   name and the dashboard should read Connected.

## Checklist

- [x] Server-side proxy holds the keys; no key reaches the client
- [x] Session list across every bot, grouped by date, bot filter, live indicator
- [x] Paged history with the `id` cursor
- [x] Roles, `display_kind`, tool grouping, failed-turn cards
- [x] User-text cleanup (memory context, system notes, out-of-band wrappers)
- [x] Full Markdown, code highlighting, math, Mermaid, spoilers, MEDIA files, voice notes
- [x] HTML sanitization and server-side credential redaction
- [x] Streaming turns with every event type and the correct terminal state
- [x] Clarify buttons, approvals, stop, steer
- [x] Idempotency keys on every turn
- [x] Polling for Telegram-originated turns
- [x] Kanban (todo), activity (what the bot is doing now), memory viewing
- [x] Open questions answered against the live host (steer field, clarify storage, display_metadata, the dashboard token and shapes, media)
- [ ] Production: the nginx location, the deploy, `hermes-connect.sh`, then a check in the browser against the owner's Hermes
