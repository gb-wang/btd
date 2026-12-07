# btd has no Agents tab, morning brief or published pages

Date: December 7, 2026. Status: accepted. Narrows [ADR 0005](0005-btd-is-the-data-layer.md).

btd framed the owner's rakazo as an Agents tab, stored a morning brief with its weather, and
linked days to brief and report pages that the rakazo bot redar published. The owner moved
these out of btd: the brief belongs to a separate agent, and btd stays the work database.

**Decision.** The server drops the rakazo front and `/api/v1/agents/*`, redar's settings,
the brief and pages routes, `/api/brief/health`, the report facts route, and the scopes
`agents:read`, `brief:read`, `brief:write` and `pages:write`. `calendar/days` and MCP
`get_day` lose weather, mood and page links. The owner time zone stays as the server
setting group `owner`, read from the same stored value and `BRIEF_TZ`.

**Consequences.**

- Tokens that still list a removed scope keep working for their other scopes.
- The `briefs` and `pages` tables are kept, unread, so stored data and Export everything stay.
- `screen-time/report` keeps `page`, always null, so older clients keep their shape.
- The web app and the Mac shell lose their Agents, brief and pages parts in their own change.
