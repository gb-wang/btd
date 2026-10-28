# btd agent guide

Do not use dashes in chat responses. Keep them concise, direct and a little humorous.

This is a fresh btd project. The sibling bkemo checkout is a reference, not a build dependency.
Read BTD.md, docs/PRODUCT.md and docs/DESIGN.md before implementation.

Active TypeScript code lives in shared/, scripts/ and web/. Native code lives
at top level BtdKit/ and Mac/; apple/ currently holds the copied brand assets.
The active Bun/SQLite server lives in server/src and binds to loopback.
No active iPhone target exists. Read docs/LOCAL-DEVELOPMENT.md before runtime work.
Read docs/IMPLEMENTATION.md and the checklist in BTD.md for audited status.
Do not treat the earlier apple/BtdKit and apple/Mac paths as existing targets.

reference/bkemo-phase1 is an archival copy of the previous local Phase 1 work.
Do not import its server modules into active code or run its migrations.
Its completed checklist boxes describe work in bkemo, not work completed here.
Use docs/REFERENCE.md to locate existing implementations when porting deliberately.

Run bun install, bun run test and bun run typecheck. Tests must use synthetic data.
Do not copy .env files, tokens, databases, backups, runtime storage or personal data.
Do not commit, push, connect to production or deploy without explicit user authorization.
Preserve GPLv3 licensing and Blinko upstream credit for reused code.
