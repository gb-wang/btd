# bkemo source map

Source checkout: `/Users/hax429/Developer/bkemo`.
It remains outside this project's build and runtime dependencies. The former
local reference archive has been removed; use the sibling checkout for study.

| Area | Existing implementation to study |
| --- | --- |
| Task contract and fixtures | Active `shared/lib/btdTask.ts` and `shared/fixtures/btd/contract.json` |
| Prior task service and API | `server/lib/btdTasks.ts` and `server/routerTrpc/btd.ts` in the sibling checkout |
| Prior schema and migration | `prisma/` in the sibling checkout |
| Original roadmap | `docs/plans/BTD.md` in the sibling checkout |
| Native glass shell and screen time study | `/Users/hax429/Developer/bkemo/out/macos/design-lab` |
| Native recorder | `/Users/hax429/Developer/bkemo/out/macos/native-tracker` |
| Global capture panel | `/Users/hax429/Developer/bkemo/out/macos/native-capture` |
| iPhone local store and outbox | `/Users/hax429/Developer/bkemo/out/ios/bkemo/Data` |
| Swift task grammar | `/Users/hax429/Developer/bkemo/out/ios/Shared/Sources/BkemoShared/LineTasks.swift` |
| Web task and timeline screens | `/Users/hax429/Developer/bkemo/app/src/components/bkemo` |
| Server auth and gateway | `/Users/hax429/Developer/bkemo/server/middleware.ts` and `server/lib/integrationGateway.ts` |
| Existing deployment and backup rules | `/Users/hax429/Developer/bkemo/docs/agents/DEPLOYMENT.md` |

Sibling source paths are for study only and require adaptation before porting.

## Deliberate ports on October 28, 2026

1. bkemo shared/lib/screenTime.ts and its tests became the active shared category,
   aggregation and block rules. Native classification tables are generated from
   those active rules with scripts/generate-screen-rules.py.
2. bkemo shared/lib/termMap.ts and its tests supply the ranked term engine.
3. Native ActivitySpan.swift, ActivityStore.swift and FocusTracker.swift were
   adapted into app/BtdKit and app/Mac. The new recorder defaults to off and uses btd settings,
   paths and uploads. Only source code and synthetic fixtures were copied.

These ports retain GPLv3 licensing and Blinko upstream credit. No runtime activity,
credentials, databases, backups or personal data were copied from bkemo.

## Morning brief port on November 3, 2026

The owner's daily service (`~/services/daily` on the btd host) was ported into
`server/src/brief/`: fetch-sources.sh became `sources.ts`, build-brief.sh and
healthcheck.sh became `brief.ts`, and its curation prompt and output schema were
kept with the reader description moved to `BRIEF_READER` and the accent palette
removed. `scripts/brief-import.ts` reads its archive pages. No `.env`, tokens,
archived briefs or logs were copied into the repository; tests use synthetic briefs.
