# btd is the owner's work database

Date: December 5, 2026. Status: accepted. Builds on
[ADR 0003](0003-plane-shaped-tasks.md); see [PRODUCT.md](../PRODUCT.md).

btd began as a calendar beside Plane. Work items now live on btd's own server, and the
owner's agents and other apps (for example gb-wang/isle) read it as context through its
REST API and MCP. Notes, saved links and memos are planned next.

**Decision.** btd is the owner's work database and the source of truth for work items and
the cached calendar, and later for notes, links and memos. The REST API and MCP are first
class surfaces beside the calendar UI, which is one client among several. btd stores and
serves; agents think. btd still runs no AI.

**Consequences.**

- API and MCP contracts must stay stable. Existing routes, response shapes and tools are
  added to or versioned, never changed in place, and tests cover them.
  A removal needs its own ADR, as [ADR 0006](0006-no-rakazo.md) removed the brief, pages and agents routes.
- A new data kind ships with its API routes, scopes, MCP tools and tests together, not as
  UI only.
- btd stays single tenant: one owner, scoped tokens per agent or app.
- Tests use synthetic data only.
