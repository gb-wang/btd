# btd

A personal calendar in the style of Fantastical: Google Calendar events, work items
from a self-hosted [Plane](https://plane.so) and detailed Mac screen time, on one
grid, plus an Agents tab: the owner's self-hosted rakazo in btd's skin ([docs/RAKAZO.md](docs/RAKAZO.md)), or the Hermes bots without it ([docs/HERMES.md](docs/HERMES.md)). A Bun/SQLite server holds the Plane and Google connections, and native and browser
clients talk only to it. Native Apple code lives in `app/`, with one unified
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
| `app/BtdKit/` | Swift 6 Plane and calendar models, timer, projects, recorder core and shared `BtdUI` controls |
| `app/Mac/` | SwiftUI Mac app: calendar with work items in place, recorder and menu bar |
| `app/iOS/` | SwiftUI iPhone and iPad app: calendar with work items, timer and screen time |
| `app/Brand/` | Shared layered app icon |
| `shared/` | TypeScript Plane helpers, screen time and attribution rules |
| `server/` | Active loopback Bun/SQLite server with authenticated REST/SSE and data-storage logic |
| `web/` | Thin online management client and synthetic preview server |
| `scripts/` | Build, validation and deployment tools; service configuration in `scripts/deploy/` |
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
| [Production](docs/PRODUCTION.md) | Deployment, build identity, backups and the Plane cutover |
| [Reference](docs/REFERENCE.md) | bkemo source map and deliberate ports |
| [Work items](docs/WORK-ITEMS.md) | Tasks shaped like Plane's work items: model, rules and API |
| [Calendar](docs/CALENDAR.md) | The calendar, Google Calendar and the morning brief |
| [Projects](docs/PROJECTS.md) | Projects, screen-time attribution rules, recorder signals and the timer revision |
| [Agents: rakazo](docs/RAKAZO.md) | The Agents tab: the self-hosted rakazo framed in btd's Geist skin, its front, and the update every two weeks |
| [Agents: Hermes](docs/HERMES.md) | The Hermes bots: chats, streaming turns, kanban, memory and the proxy that keeps the keys |
| [Storage decision](docs/adr/0001-local-task-server.md) | Why the active server uses Bun and SQLite |
| [Plane decision](docs/adr/0002-tasks-in-plane.md) | Why tasks moved to Plane (superseded) |
| [Plane-shaped tasks](docs/adr/0003-plane-shaped-tasks.md) | Why tasks copy Plane's model on btd's own server |

The sibling bkemo checkout is a source reference, never a build dependency.
Derived code retains bkemo and [Blinko](https://github.com/blinkospace/blinko)
upstream credit under [GPLv3](LICENSE).
The web client is built on Plane's design system, `@makeplane/propel`, which is
AGPL-3.0-only, so the built web app carries AGPL terms too: anyone it is served or
given to may ask for its source. Plane's name and logo are not used.
