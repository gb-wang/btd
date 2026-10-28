# btd server

Production runs at https://btd.gbwang.me with Nginx HTTPS and a dedicated
systemd service. Read ../docs/PRODUCTION.md for configuration, deployment,
verified transfer and recovery. The example below is for synthetic development.

Active implementation: src/index.ts, src/app.ts, src/store.ts, src/screenTime.ts
and src/terms.ts. Bun serves authenticated REST/SSE over loopback and SQLite keeps
tasks, credentials, changes, operations, history, files and screen time. Shared
rule modules supply task semantics, categories, block grouping and ranked terms.

From the btd root:

```sh
bun install
bun run web:build
BTD_LOCAL_DEMO=1 BTD_LOCAL_DATABASE=.btd-local/server.sqlite PORT=3000 bun run server/src/index.ts
```

Synthetic login: synthetic-owner / synthetic-password. Fixture bearer
sk-demo-phase2 exists only in this explicit demo mode. Normal mode requires
BTD_OWNER_NAME and BTD_OWNER_PASSWORD to provision the first owner. Passwords use
Bun's password hashing and stored bearer tokens are SHA256 hashes. Tokens expire
after 30 days and routes enforce account scope and capabilities.

The lifecycle runs at startup and hourly. Archive/purge use finish/deletion age,
not capture age. The task journal includes deleted snapshots and purge tombstones.
Uploads retain stable operation ids; file routes require ownership and scopes.
Screen time uploads replace a device/day, not append another copy. Reports are
explicitly unavailable unless a later authorized AI integration is implemented.

Run bun run server:test for isolated synthetic handler/store tests. Run
BTD_TEST_KEYCHAIN=1 bun run test:local for actual native HTTP integration with a
fresh temporary server/database. See ../docs/LOCAL-DEVELOPMENT.md.

Production deployment, the approved snapshot transfer and backup restoration
were separately authorized and verified on October 28, 2026.
The archival reference server is not imported and no legacy migration is run.
