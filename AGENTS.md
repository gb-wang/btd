# btd agent guide

This is a fresh btd project. The sibling bkemo checkout is a reference, not a build dependency.
Read docs/BTD.md, docs/PRODUCT.md and docs/DESIGN.md before implementation.

Active TypeScript code lives in shared/, scripts/ and web/. Native code lives
under app/: BtdKit/, Mac/ and iOS/; app/Brand/ holds the shared app icon.
The unified Xcode project and its XcodeGen spec live in app/.
The active Bun/SQLite server lives in server/src and binds to loopback.
BtdKit also exports shared BtdUI controls. Read docs/LOCAL-DEVELOPMENT.md before runtime work.
Read docs/IMPLEMENTATION.md and the checklist in docs/BTD.md for audited status.
The earlier apple/ paths were unused duplicates and have been removed.

The former local reference archive has been removed. The sibling bkemo checkout
remains a read only source reference; do not import its server modules or run its
migrations. See docs/REFERENCE.md for source provenance and deliberate ports.
Deployment scripts and service configuration live under scripts/.

Run bun install, bun run test and bun run typecheck. Tests must use synthetic data.
Do not copy .env files, tokens, databases, backups, runtime storage or personal data.
Do not commit, push, connect to production or deploy without explicit user authorization.
Preserve GPLv3 licensing and Blinko upstream credit for reused code.

Project setup is centralized in docs/LOCAL-DEVELOPMENT.md. Keep README.md as
the single project entry point. Use bun run clean for generated build output;
never expand cleanup to runtime data, credentials or private evidence.
