# Local task server storage

Date: October 28, 2026. Status: Bun and SQLite still stand; the task storage below was
replaced by Plane in [ADR 0002](0002-tasks-in-plane.md).

btd is a fresh, single owner application. Its local server uses Bun and SQLite
rather than importing the archived bkemo Express/Prisma implementation. The
wire contract remains compatible with the task shape consumed by BtdKit and web,
with explicit capabilities for metadata and original client timestamps.

Transactions contain task writes, revisions, journal snapshots, history and
operation dedupe. SQLite WAL and a persistent dataset epoch support local restart.
A separate typed HTTP adapter handles credentials/scopes and SSE. Native clients
retain their own GRDB stores and outboxes.

This decision makes local functional verification self contained. It does not
approve a production migration, choose production hosting, establish backup
operations or claim that the old server database can be opened by this runtime.
Production topology and restore rehearsal remain open plan gates.
