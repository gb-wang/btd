# btd

A native personal control panel for tasks and Mac screen time, with a Bun/SQLite
server and a thin browser client. Native clients keep a local task store and
sync through the server. Native Apple code lives in `app/`, with one unified
`app/btd.xcodeproj`. Open it, select the `btd` scheme, and choose **My Mac**
or an iOS device/simulator in the run-destination menu.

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
| `app/` | Native Apple app: unified `btd.xcodeproj` and XcodeGen `project.yml` |
| `app/BtdKit/` | Swift 6 task model, grammar, local store, outbox, sync and shared `BtdUI` controls |
| `app/Mac/` | SwiftUI Mac app, recorder, menu bar and capture panel |
| `app/iOS/` | SwiftUI iPhone and iPad app, native tabs and simulator UI tests |
| `app/Brand/` | Shared layered app icon |
| `shared/` | TypeScript contracts, task rules, screen time rules and synthetic fixtures |
| `server/` | Active loopback Bun/SQLite server with authenticated REST/SSE and data-storage logic |
| `web/` | Thin online management client and synthetic preview server |
| `scripts/` | Build, validation, classification, transfer and deployment tools; service configuration in `scripts/deploy/` |
| `docs/` | Product, design, roadmap, development, validation and operations |

Runtime databases, recordings, credentials and private evidence are not source
folders. Their locations are unchanged; use the documented runtime configuration
rather than copying data into `app/` or `server/`.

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
| [Projects](docs/PROJECTS.md) | Projects, screen-time attribution rules, recorder signals and the timer revision |
| [Storage decision](docs/adr/0001-local-task-server.md) | Why the active server uses Bun and SQLite |

The sibling bkemo checkout is a source reference, never a build dependency.
Derived code retains bkemo and [Blinko](https://github.com/blinkospace/blinko)
upstream credit under [GPLv3](LICENSE).
