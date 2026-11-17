# btd's work items over MCP

Added November 17, 2026. Code: `server/src/mcp.ts`, tests: `server/src/mcp.test.ts`.

btd serves its work items as an MCP server, so Claude (or any MCP client) can read and change
tasks. It is part of btd's own server: no separate process, no new dependency, and no AI in btd
(btd only answers tool calls; the client is the one that thinks).

## Endpoint

`POST /api/mcp` — Streamable HTTP without sessions. Each POST carries one JSON-RPC 2.0 message
and gets one JSON answer; notifications get `202`. `GET` answers `405` (no server-sent stream).
Supported methods: `initialize`, `ping`, `tools/list`, `tools/call`.

Authentication is an ordinary btd access token as `Authorization: Bearer <token>`, created in
Settings → Security & API. Connecting needs `tasks:read`; the write tools also need
`tasks:write`, and `tools/list` shows only the tools the token may call. A read-only token is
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

## Connecting Claude

Claude Code (production, or `http://127.0.0.1:3000/api/mcp` locally):

```sh
claude mcp add --transport http --scope user btd https://btd.gbwang.me/api/mcp \
  --header "Authorization: Bearer <token>"
```

Claude Desktop and other clients that speak only stdio can go through `mcp-remote`:

```json
{ "mcpServers": { "btd": { "command": "npx", "args": ["-y", "mcp-remote", "https://btd.gbwang.me/api/mcp",
  "--header", "Authorization: Bearer ${BTD_TOKEN}"], "env": { "BTD_TOKEN": "<token>" } } } }
```

claude.ai's custom connectors sign in with OAuth, which btd does not offer, so they cannot use
this endpoint yet.

## Not yet

- States, projects, the timer and screen time are not exposed.
- No OAuth, so no claude.ai web or mobile connector.
