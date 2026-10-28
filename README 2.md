> Historical native notes. Some build scripts and paths below do not exist in
> this fresh project. Use [BTD.md](BTD.md) and [the source audit](docs/IMPLEMENTATION.md)
> for current paths and verified status. This file is retained for provenance.

# Native clients

`BtdKit/` is the shared Swift 6 package with the task model, grammar, GRDB store,
outbox, API, merge and sync engine. It builds for macOS 26 and iOS 26.

`Mac/` is the native SwiftUI application with AppKit window capture, menu bar and
Carbon shortcut registration. XcodeGen generates the project from `project.yml`.
The selected layered icon is in `Brand/AppIcon.icon`.

From the project root:

```sh
bun run test:swift
bun run build:macos
open apple/Mac/build/btd.app --args --demo
```

The signed build uses `BTD_SIGNING_IDENTITY` or an available Developer ID / Apple
Development identity. `bun run build:macos:preview` creates an ad hoc demo with
bundle id `me.gbwang.btd.preview`; it cannot connect to a server.

The iPhone app is Phase 4. Screen recording and the full screen time UI are Phase 3.
See `../docs/agents/PROJECT.md` and `../docs/PHASE2.md` for implementation details.
