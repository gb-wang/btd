# btd agent guide

This is a fresh btd project. The sibling bkemo checkout is a reference, not a build dependency; so is a sibling rakazo
checkout, if present (read only; btd frames the owner's instance and copies no rakazo code).
Read docs/BTD.md, docs/PRODUCT.md and docs/DESIGN.md before implementation.
Tasks copy Plane's work item model but live on btd's own server: read docs/adr/0003-plane-shaped-tasks.md and CONVERSION-PLAN.md before changing anything about tasks.
On the Mac they stay inside the calendar, edited in place.

Active TypeScript code lives in shared/, scripts/ and web/. Native code lives
under app/: BtdKit/, Mac/ and iOS/; app/Brand/ holds the shared app icon.
The unified Xcode project and its XcodeGen spec live in app/.
The Mac is btd Recorder (app/Recorder, keeps the macOS grants, ships rarely) and the
Tauri shell in shell/; the UI ships with the server. Read docs/adr/0004-stable-recorder.md
before changing either, and keep RECORDER_ROUTES in server/src/app.ts stable.
The active Bun/SQLite server lives in server/src and binds to loopback.
The Agents tab is the owner's rakazo (a.hax429.me) framed through server/src/rakazo in btd's skin;
read docs/RAKAZO.md before changing it, keep theme.css to rakazo's theme tokens (only embed.css, for
rakazo's settings in btd › Settings, uses the hooks RAKAZO.md lists), and run
scripts/rakazo-skin-check.ts after the instance updates (about every two weeks; btd must stay
compatible without rework). The Hermes connection was removed on November 14, 2026; do not
bring it back without the owner asking.
Since November 16, 2026 btd runs no AI: the rakazo bot redar writes the screen time report and the
Daily Brief as pages and posts their addresses and the weather (server/src/pages.ts, docs/REDAR.md).
Do not bring back a writer, an AI key or `claude -p` without the owner asking.
BtdKit also exports shared BtdUI controls. Read docs/LOCAL-DEVELOPMENT.md before runtime work.
Read docs/IMPLEMENTATION.md and the checklist in docs/BTD.md for audited status.
The earlier apple/ paths were unused duplicates and have been removed.

The former local reference archive has been removed. The sibling bkemo checkout
remains a read only source reference; do not import its server modules or run its
migrations. See docs/REFERENCE.md for source provenance and deliberate ports.
Deployment scripts and service configuration live under scripts/.

Run bun install, bun run test and bun run typecheck. Tests must use synthetic data,
including a synthetic Plane.
Do not copy .env files, tokens, databases, backups, runtime storage or personal data.
Commit, push, connect to production or the owner's Plane, or deploy only with explicit user authorization.
Preserve GPLv3 licensing and Blinko upstream credit for reused code.

Project setup is centralized in docs/LOCAL-DEVELOPMENT.md. Keep README.md as
the single project entry point. Use bun run clean for generated build output;
never expand cleanup to runtime data, credentials or private evidence.
