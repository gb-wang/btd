# btd

A fresh home for the native task and screen time rebuild.

Production: https://btd.gbwang.me. Sign in with the imported owner's existing
bkemo name and password. Deployment, Git build comparison, automatic browser
updates and recovery are documented in [PRODUCTION.md](docs/PRODUCTION.md).
Run `./deploy.sh` to validate, commit, push, deploy the server and install the
matching production Release app on this Mac. The Mac bundle identity is
`btd.gbwang.me`; its default server is the production HTTPS address.

The existing bkemo project remains at `/Users/hax429/Developer/bkemo` as a source
reference. This project has its own package names and dependencies. It does not
import code through symlinks or start the old server.

## Start

```sh
bun install
bun run test
bun run typecheck
```

Read [BTD.md](BTD.md) for current scope, [PRODUCT.md](docs/PRODUCT.md) for behavior,
[DESIGN.md](docs/DESIGN.md) for appearance and [REFERENCE.md](docs/REFERENCE.md)
for the source map.

## Included

1. `shared/`: task wire contract, lifecycle rules, capture arrows, cycle detection,
   grammar, repeat parser, legacy classifier and synthetic fixtures with tests.
   `noteTasks` remains only as a compatibility helper for the copied grammar tests.
2. `scripts/btd-classify.ts`: read only classification of a JSON export or a local
   restored database. Reports go to ignored `.btd-evidence/`. It never applies changes.
3. `reference/bkemo-phase1/`: the previous server service, routes, migration,
   integration tests and every existing local edit, preserved for deliberate porting.
   These files depend on bkemo and are excluded from the new project's tests and types.
4. `apple/Brand/AppIcon.icon`: the selected cycle icon, ready for the native rebuild.
5. `web/`: thin browser management client and synthetic preview server.
6. `BtdKit/` and `Mac/`: active Swift package and Mac UI implementation.
   `apple/` holds copied brand assets; no active iPhone target exists.
7. `server/`: active local Bun/SQLite server with authenticated REST/SSE, task
   persistence, files, history/events, Words and screen time APIs.

The native and server core pass actual localhost HTTP tests, including two client
sync, timestamps, SSE, history, offline attachments and synthetic screen time.
The Mac source builds; full UI/OS acceptance belongs to the owner. Recording is
off by default. Read [local development](docs/LOCAL-DEVELOPMENT.md) for credentials,
build commands and the reproducible integration test. The authorized snapshot
transfer and server deployment are verified. Native distribution, external
integrations and the iPhone app remain incomplete.

Derived code retains bkemo and Blinko upstream credit under [GPLv3](LICENSE).
Upstream: https://github.com/blinkospace/blinko
