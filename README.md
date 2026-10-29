# btd

A native personal control panel for tasks and Mac screen time, with a Bun/SQLite
server and a thin browser client. Native clients keep a local task store and
sync through the server. SwiftUI apps live in `Mac/` and `iOS/`.

Production: [btd.gbwang.me](https://btd.gbwang.me). Deployment and recovery are
covered in [production operations](docs/PRODUCTION.md).

## Get started

```sh
bun install
bun run test
bun run typecheck
```

See [local development](docs/LOCAL-DEVELOPMENT.md) for synthetic server setup,
browser development, native builds and integration checks. Run `bun run clean`
to remove generated build output. JavaScript dependencies and local runtime data are retained.

## Project layout

| Path | Purpose |
| --- | --- |
| `BtdKit/` | Swift 6 task model, grammar, local store, outbox, sync and shared `BtdUI` controls |
| `Mac/` | SwiftUI Mac app, recorder, menu bar, capture panel and Xcode project |
| `iOS/` | SwiftUI iPhone and iPad app, native tabs and simulator UI tests |
| `Brand/` | Shared layered app icon |
| `shared/` | TypeScript contracts, task rules, screen time rules and synthetic fixtures |
| `server/` | Active loopback Bun/SQLite server with authenticated REST/SSE |
| `web/` | Thin online management client and synthetic preview server |
| `scripts/` | Build, validation, classification, transfer and deployment tools; service configuration in `scripts/deploy/` |
| `docs/` | Product, design, roadmap, development, validation and operations |

## Documentation

| Guide | Contents |
| --- | --- |
| [Roadmap](docs/BTD.md) | Current scope, implementation checklist and open acceptance gates |
| [Product](docs/PRODUCT.md) | Intended behavior and constraints |
| [Design](docs/DESIGN.md) | Visual system, materials and interaction rules |
| [Local development](docs/LOCAL-DEVELOPMENT.md) | Setup, builds, tests and cleanup |
| [Implementation](docs/IMPLEMENTATION.md) | Architecture, source evidence and limitations |
| [Mac validation](docs/MACOS-VALIDATION.md) | Consolidated functionality evidence and observed UI test round |
| [Production](docs/PRODUCTION.md) | Deployment, build identity, backups and transfer receipt |
| [Reference](docs/REFERENCE.md) | bkemo source map and deliberate ports |
| [Storage decision](docs/adr/0001-local-task-server.md) | Why the active server uses Bun and SQLite |

The sibling bkemo checkout is a source reference, never a build dependency.
Derived code retains bkemo and [Blinko](https://github.com/blinkospace/blinko)
upstream credit under [GPLv3](LICENSE).
