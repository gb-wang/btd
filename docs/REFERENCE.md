# bkemo source map

Source checkout: `/Users/hax429/Developer/bkemo`.
It remains outside this project's build and runtime dependencies. The former
local reference archive has been removed; use the sibling checkout for study.

| Area | Existing implementation to study |
| --- | --- |
| Original roadmap | `docs/plans/BTD.md` in the sibling checkout |
| Native glass shell and screen time study | `/Users/hax429/Developer/bkemo/out/macos/design-lab` |
| Native recorder | `/Users/hax429/Developer/bkemo/out/macos/native-tracker` |
| Server auth and gateway | `/Users/hax429/Developer/bkemo/server/middleware.ts` and `server/lib/integrationGateway.ts` |
| Existing deployment and backup rules | `/Users/hax429/Developer/bkemo/docs/agents/DEPLOYMENT.md` |

Sibling source paths are for study only and require adaptation before porting.

## Deliberate ports on October 28, 2026

1. bkemo shared/lib/screenTime.ts and its tests became the active shared category,
   aggregation and block rules. Native classification tables are generated from
   those active rules with scripts/generate-screen-rules.py.
2. Native ActivitySpan.swift, ActivityStore.swift and FocusTracker.swift were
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
