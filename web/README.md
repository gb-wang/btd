# Browser management client

The active thin online client lives in `src/`. It uses the shared task grammar
and a Store module for navigation, session lifetime, task writes and explicit
screen time loading. Views read state; rendering does not fetch screen time.

From the project root:

```sh
bun install
bun run test
bun run typecheck
bun run web:build
bun run web:dev
```

The dev proxy defaults to `http://localhost:3000`. It forwards `/api/` requests,
including their method and body. Set `BTD_SERVER` only to an intentionally selected
local test server during development. `server/src/` now provides the active local runtime. See ../docs/LOCAL-DEVELOPMENT.md.

For a synthetic preview, run `bun run mock.ts` from `web/`. It serves the browser
and fake endpoints from one origin. Any name and password work. This mock lacks
real authorization, idempotency, restore, changes replay, cycle checks and lifecycle
behavior; unknown API routes return 501. It is not the active server implementation; actual functionality tests use server/src.

Implemented surfaces and missing capabilities are recorded in [BTD.md](../BTD.md)
and [the function and UI audit](../docs/IMPLEMENTATION.md). The browser has no durable
offline queue. Native app code is at top level `BtdKit/` and `Mac/`.
