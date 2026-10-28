# bkemo source map

Source checkout: `/Users/hax429/Developer/bkemo`.
It remains outside this project's build and runtime dependencies.

| Area | Existing implementation to study |
| --- | --- |
| Task contract and fixtures | Active `shared/lib/btdTask.ts` and `shared/fixtures/btd/contract.json` |
| Prior task service and API | `reference/bkemo-phase1/server/lib/btdTasks.ts` and `server/routerTrpc/btd.ts` under the same reference root |
| Prior schema and migration | `reference/bkemo-phase1/prisma/` |
| Prior sync and backup fixes | `reference/bkemo-phase1/server/lib/` and `working-tree.patch` |
| Original roadmap | `reference/bkemo-phase1/docs/plans/BTD.md` |
| Native glass shell and screen time study | `/Users/hax429/Developer/bkemo/out/macos/design-lab` |
| Native recorder | `/Users/hax429/Developer/bkemo/out/macos/native-tracker` |
| Global capture panel | `/Users/hax429/Developer/bkemo/out/macos/native-capture` |
| iPhone local store and outbox | `/Users/hax429/Developer/bkemo/out/ios/bkemo/Data` |
| Swift task grammar | `/Users/hax429/Developer/bkemo/out/ios/Shared/Sources/BkemoShared/LineTasks.swift` |
| Web task and timeline screens | `/Users/hax429/Developer/bkemo/app/src/components/bkemo` |
| Server auth and gateway | `/Users/hax429/Developer/bkemo/server/middleware.ts` and `server/lib/integrationGateway.ts` |
| Existing deployment and backup rules | `/Users/hax429/Developer/bkemo/docs/agents/DEPLOYMENT.md` |

The snapshot preserves all local changes present when this folder was created.
`reference/source-manifest.json` lists copied source paths and their SHA256 values.
`working-tree.patch` records tracked changes only; copied files also preserve new files.
Server references intentionally retain their original imports and names for traceability.
They require adaptation to the new server and cannot run independently.

## Deliberate ports on October 28, 2026

1. bkemo shared/lib/screenTime.ts and its tests became the active shared category,
   aggregation and block rules. Native classification tables are generated from
   those active rules with scripts/generate-screen-rules.py.
2. bkemo shared/lib/termMap.ts and its tests supply the ranked term engine.
3. Native ActivitySpan.swift, ActivityStore.swift and FocusTracker.swift were
   adapted into BtdKit/Mac. The new recorder defaults to off and uses btd settings,
   paths and uploads. Only source code and synthetic fixtures were copied.

These ports retain GPLv3 licensing and Blinko upstream credit. No runtime activity,
credentials, databases, backups or personal data were copied from bkemo.
