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

## Hermes chats viewer port on November 13, 2026 (removed November 14)

The code and dependencies below were removed with the Hermes connection on November 14.

The owner's read-only chats viewer on the Hermes host (`~/public-tools/chats`: a Python
server reading each profile's `state.db`, and `assets/app.js` rendering with markdown-it,
KaTeX, highlight.js, Mermaid and DOMPurify) was studied for
`web/src/ui/agents/markdown.ts` (math protection, code boxes, Mermaid under the strict
security level, bullet conversion) and `server/src/agents/redact.ts` (the credential
shapes its export scrubber removes). btd reads Hermes through its API server and dashboard
instead of `state.db`. [hermes-desktop](https://github.com/fathah/hermes-desktop) (MIT)
was studied for the dashboard's token header, kanban and memory routes;
[rakazo](https://github.com/elie222/rakazo) for the bots-and-chats layout. No code was
copied from either. New browser dependencies: markdown-it, DOMPurify, KaTeX, highlight.js
and Mermaid (all MIT); Mermaid and KaTeX's stylesheet are copied into `web/dist/vendor`.
No keys, `.env` files, databases or chats were copied from the Hermes host.

## rakazo as the Agents tab on November 14, 2026

[rakazo](https://github.com/elie222/rakazo) (Apache-2.0) is not copied into btd. The Agents
tab frames the owner's own instance, whose app and NOTICE are served by that instance. btd
adds a proxy (`server/src/rakazo/front.ts`) and a skin written for btd
(`server/src/rakazo/skin`). The skin names rakazo's public theme tokens
(`packages/ui-tokens`) and follows the instance theme format of
`apps/web/src/instance-theme.ts`. The values are btd's Geist steps. A checkout of rakazo
v0.10.0 was read to learn the token names, the app shell, the build handshake and the frame
policy. No rakazo code, keys or account data were copied.

## Morning brief port on November 3, 2026

The owner's daily service (`~/services/daily` on the btd host) was ported into
`server/src/brief/`: fetch-sources.sh became `sources.ts`, build-brief.sh and
healthcheck.sh became `brief.ts`, and its curation prompt and output schema were
kept with the reader description moved to `BRIEF_READER` and the accent palette
removed. `scripts/brief-import.ts` reads its archive pages. No `.env`, tokens,
archived briefs or logs were copied into the repository; tests use synthetic briefs.
On November 16, 2026 the writer, its sources, prompt and schema were removed again: redar
(rakazo) writes the brief ([REDAR.md](REDAR.md)). `brief.ts` keeps storage, the import and health.
