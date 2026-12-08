# Implementation evidence

Updated December 7, 2026. Current progress lives in [BTD.md](BTD.md); run instructions
live in [LOCAL-DEVELOPMENT.md](LOCAL-DEVELOPMENT.md). The first section and Active
architecture are current; the rest are dated records of work that still exists. A record's
"uncommitted" or "not deployed" describes the day it was written: everything through
November 13 is committed and pushed; BTD.md has the current state.

## Rakazo, redar, brief and pages removed from the server, December 7

[ADR 0006](adr/0006-no-rakazo.md). Removed `server/src/rakazo`, `brief/`, `redar.ts`, `pages.ts`,
`shared/lib/rakazo.ts`, the skin check, the brief import and the nginx front config, with their
routes, scopes and settings. The owner time zone is server settings group `owner`, still stored
at `config:brief`. Tests: stale scopes keep working, removed routes and groups answer 404 or
400, and the stored zone still drives `calendar/days`. Synthetic data only; the web app follows
in its own change.

## Agents: rakazo, November 14

The Agents tab became the owner's self-hosted rakazo, framed through a front in btd's server
(`server/src/rakazo`) that serves the instance's own app with btd's Geist skin linked in.
btd does not build rakazo, so the client always matches the instance's API. Design, the
skin rule and the update check: [RAKAZO.md](RAKAZO.md). Validation: typecheck, 193 server
and shared tests and 105 web tests (15 new: the front against a synthetic instance with a
live WebSocket, the status route, route checks, and the tab), the production web build, and
`scripts/rakazo-skin-check.ts` at v0.10.0 and upstream main. Against `https://a.hax429.me`,
read-only, from a local btd: the shell skinned, `frame-ancestors` naming btd, assets and
build id through, and headless Chrome framing the skinned sign-in page from a btd origin.
Sign-in, chats and computer screens were not tried against the instance. Deployed on
November 14 (not yet set up on the server).

Later the same day the Hermes connection was removed: `server/src/agents/` (proxy,
settings, attachments), `shared/lib/agents.ts`, the Hermes page and its Markdown renderer in
`web/src/ui/agents/`, `scripts/synthetic-hermes.ts`, `scripts/hermes-connect.sh`,
`scripts/deploy/hermes-api-location.conf`, nginx's upload location, the `agents:write` scope
and markdown-it, DOMPurify, KaTeX, highlight.js and Mermaid. Settings › Agents now shows the
rakazo instance. The server's body limit is back to 26 MB. Saved Hermes data in the
database and `data/agent-files` is left for the owner. Validation: typecheck, 167 server and
shared tests and 83 web tests. The agents stylesheet had also redefined `.btd-chip`; with it
gone, screen time's and work items' chips use their own style from `components.css` again.

Then the rakazo address moved into Settings › Agents (the `rakazo` group of the server
settings, with `RAKAZO_URL` as the fallback), read on every request so a change applies at
once. The front now always listens (3031 in production, the port after btd's in
development) and defaults to btd's own name on port 8443, which is the same site as btd, so
the owner enters only `https://a.hax429.me`. Settings › Agents warns when a shown-at address
is not the same site as btd. The default then moved from port 8443 to `agents.` under btd's domain on
443, so nginx serves it beside btd and no firewall port opens. Validation: typecheck, 170 server and shared tests and 84 web
tests.

## Agents: Hermes bots, November 13

Removed on November 14 (above). Kept as a record.


`server/src/agents/` proxies the two Hermes surfaces (the API server per profile, the
dashboard per host) with keys kept in btd's `meta` table or the environment, and cleans
every answer before it leaves: injected context stripped, credentials redacted, tool output
cut, stored rows normalized into `shared/lib/agents.ts` shapes. `web/src/ui/agents/` renders
the bots, their chats and a live turn from Hermes's stream events; `markdown.ts` ports the
Hermes host's chats viewer (markdown-it, KaTeX, highlight.js, Mermaid, DOMPurify). Design,
verified shapes and open questions were in `docs/HERMES.md`, removed with the code. Validation: 176 server and
shared tests and 97 web tests (22 and 19 new), typecheck, the production web build, and
headless Chrome against `scripts/synthetic-hermes.ts` at 1440×900 and 390×844 (chat list,
thread with tool group and failed turn, a streamed turn with math and a spoiler, the panel's
four tabs, Settings › Agents, no console errors, no horizontal overflow on the phone). Not
checked against the owner's Hermes at the time; committed and pushed the same day.

## Geist components and the screen time day view, November 11

The web follows Geist throughout ([DESIGN.md](DESIGN.md)). `ui/geist.tsx` rebuilds
Geist's Kbd, Loading Dots, Pie Gauge, Project Banner, Clearable Input, Search Input
and Filter Params on Propel's tokens. A task input parses `+project ~state !priority
#label @due ^start` as you type (`items/capture.ts`, tested) and replaces the add rows
on the calendar and Dashboard. Work items gain a URL-backed filter bar (state,
priority, label, due). Shortcuts come from one registry and can be changed in
Settings › Keyboard shortcuts. Failed operations and every destructive confirmation
use the page banner instead of toasts and `window.confirm`. Screen time's day view is
an activity tree (Unified, By category, Chronological) beside a lane timeline whose
blocks and hours narrow the tree. Validation: 198 synthetic tests, typecheck, and the
pages checked in the browser against a local synthetic server.

## Shared web components, November 10

The Geist-inspired foundation now reaches the calendar, work item list/board and
inspector, create form, dashboard, screen time, timer, report, sign-in and all eight
settings categories. `ui/primitives.tsx` and `components.css` define shared buttons,
icon actions, fields, search, keyboard-operable segmented controls, metrics, empty
states, toolbars and panels. [WEB-DESIGN.md](WEB-DESIGN.md) records their rules.

Calendar dates are keyboard-focusable buttons; month-cell capacity follows the
available height so busy days retain their overflow action and activity footer.
The calendar uses the agenda at tablet widths below 1024px, and the inspector
overlays the page below 1280px rather than squeezing its content. Shared settings
rows stack their controls at narrower widths. Screen-time periods show loading
instead of briefly presenting the previous period's figures.

Visual review found native create-item dialogs obscured body-portalled controls.
The create form now uses Propel's dialog; real date and state selection and their
persisted values were verified through the resulting inspector. Popovers retain
Propel behaviour and a neutral date-selection treatment.

Validation: `bun install`, all 183 synthetic TypeScript tests, typecheck and the
web build pass. Browser plugin unavailable; Playwright was installed only in
`/private/tmp/btd-design-qa`, using installed headless Chrome and a throwaway
synthetic server at `http://127.0.0.1:3097`. Checked at 1440×1000 and 390×844:
sign-in, calendar modes, search/Escape and arrow selection, busy-cell footer
containment, list/board, create/date/state/inspector, timer start/pause/resume/stop,
screen-time periods and colour/list choices, report, and all settings categories.
Checked document overflow at 768, 1024 and 1280px too, plus increased contrast,
reduced motion and visible keyboard focus. No page or console errors in the run.
Screenshots and the temporary harness remain outside the repository in that QA
folder. No project dependencies were added. Safari, real touch/VoiceOver and
external Google/AI services remain unverified; native apps were not changed.
No commit, push or deployment.

## Web design foundation, November 10

The web foundation now follows Geist's separation of neutral backgrounds,
component fills, borders and text, mapped to Propel's existing semantic tokens in
`web/src/foundations.css`. Shared keyboard outlines cover native and portalled
controls; increased contrast strengthens dividers and supporting text. Tabular
figures stabilise changing numbers. Status, priority, project and category colours
retain their existing semantics. As of November 11, [DESIGN.md](DESIGN.md) is the one
Geist-based system for every platform and [WEB-DESIGN.md](WEB-DESIGN.md) its web
implementation.

Validation: `bun install`, all 183 synthetic TypeScript tests, typecheck and the
web build pass. The first sandboxed test run could not bind loopback ports; the
approved rerun passed both HTTP tests. Computed neutral text contrast on the three
documented surfaces ranges from 6.80:1 to 16.91:1. Browser tools and Playwright were
unavailable, so rendered appearance, keyboard traversal, portals and responsive
acceptance remain unverified. No native implementation, commit or deployment.

## Web: everything in React, November 10

The rest of the web app is React on propel, and the earlier DOM views, their helpers and
their 1,300-line stylesheet are removed. New on the web is the project timer, at the foot
of the sidebar: start on a project, one of its open work items (search narrows them) or a
note; pause, resume and stop; the tab confirms a running session it owns every ten
seconds, so closing it lets the server pause the session as away; stopping a session
about an open work item asks whether it is done, and any work item's panel can start
it. Sign-in (with first-visit registration), the dashboard (health, numbers, add box,
due, in progress and next), the day report (score ring, the day's landscape, periods,
notes and badges, with Rewrite and day stepping) and all eight settings pages (account,
access tokens, API docs, projects and rules with suggestions, AI day reports with
backfill, Google Calendar, morning brief, version and health) were ported with the same
server calls. The browser store now keeps only the session, health and projects. The
earlier mock server, which served btd's first task model, is removed.

Evidence, all synthetic: 183 TypeScript tests and typecheck, including the trimmed
store (sign-out drops late answers, refused project writes change nothing) and the
timer store (worked time, start payload, heartbeats only while owning a running
session, the done question); headless Chrome against a synthetic server for sign-in,
the timer from start through pause, resume, a kept lease, stop and the done question,
the dashboard, every settings page, creating a token, the day report, sign-out, and the
earlier work item, calendar and offline checks again, at desktop and phone widths, with
no page errors.

Not evidence of: Google, the brief writer or AI reports against real services; Safari.

## Web screen time in React, November 10

Screen time on the web is now React and follows the product page: Day, Week and Month
with figures (total and active hours, focus share and sessions, longest focus, switches
or late night, and the day score), the category bar, the day's timeline with its blocks,
an hour-by-hour chart for a day or a day-by-day chart for a week or month, the busiest
apps (with their icons), windows and sites, time by project split into timer, rules and
by hand, and the day's insights. Colour by project draws the attribution's pieces on the
timeline and the projects on the bar and chart. Week and Month merge the days with the
shared summary code. The day report still opens the earlier dialog. The earlier
screen-time view is removed.

Evidence, all synthetic: 184 TypeScript tests, including period ranges, merging days and
windows, the timeline window and joining project pieces; headless Chrome with six
uploaded days and a project rule, at desktop and phone widths, for each period, both
colourings and the report dialog, with no page errors.

Not evidence of: real recorded days or app icons; Safari.

## Web calendar in React, November 10

The calendar is now React and the page btd opens on: Month, Week and Day grids with work
items by due day and by completion day, Google events (overlaps share the hour column),
the brief's weather, and each past day's screen time and score; a left column with a
small month, an add row due on the selected day, the selected day's screen time by
category, and three weeks of days with overdue items under Today. On a phone the left
column is the page. Events come from `GET /api/v1/calendar/days`, items from the work
item feed.

Evidence, all synthetic: 180 TypeScript tests, including the month and week ranges, item
placement by local day and time zone, overlap columns and the ring's done and reopen
states; headless Chrome with synthetic events and uploaded screen time for the default
page, the ring both ways, the small month, the add row and opening an item, with
screenshots at desktop and phone widths.

Not evidence of: real Google events or briefs; Safari.

## Web: React on Plane's design system, November 10

The web client is now a React shell on `@makeplane/propel` 0.9.9 (pinned, AGPL-3.0-only)
with Tailwind 4. Work items are fully React: a list grouped by state or priority, a
board with drag between columns (Plane's midpoint sort order), quick add in every group,
and a side panel that edits the title and description in place and sets state,
priority, labels (with add-from-search), start and due dates and the parent, with
sub-items and history. The page follows the server's change stream, shows a change at
once and puts it back if the server refuses. The dashboard, screen time, settings and
sign-in are the earlier views inside the shell. A manifest, an icon flattened from
`app/Brand` and a service worker make it installable and readable offline.

Evidence, all synthetic: 175 TypeScript tests and typecheck, including the grouping,
drop and sort-order rules; headless Chrome against a local synthetic server for sign-in,
quick add, the priority menu, editing the title, adding a sub-item, the item address,
a board drop that stamps `completed_at`, offline reading after a reload, and sign-out
clearing the kept answers; screenshots at 1400 and 390 pixels wide.

Not evidence of: Safari or an installed iPhone app; real data; drag with a real pointer
(the drop was dispatched as events).

## Plane-shaped work items, November 10

Tasks are work items on btd's own server, with Plane's model and rules: states,
priority, labels, sub-items, archive and history ([work items](WORK-ITEMS.md),
[ADR 0003](adr/0003-plane-shaped-tasks.md)). The Plane mirror, its settings page, its
webhook and project linking are removed. The older `plane/items` routes now read and
write the same store, so the SwiftUI apps and the current web client keep working.
`main` was fast-forwarded to v0.5.2 first, with the uncommitted work reapplied on top.
Uncommitted and undeployed.

Evidence, all synthetic: 170 TypeScript tests and typecheck, including the Plane rules,
routes and scopes; 131 BtdKit tests, with the native HTTP suites against a local server
creating and completing a work item; Mac and iOS Simulator Debug builds.

Not evidence of: any UI for states, labels or sub-items, which comes with the React UI;
migrating real data.

## Plane and calendar, November 10

Tasks moved to self-hosted Plane and the Mac became a calendar ([ADR 0002](adr/0002-tasks-in-plane.md),
since superseded by the section above). Uncommitted and undeployed.

Evidence, all synthetic: 167 TypeScript tests and typecheck, including a fake Plane on
all three API shapes, the signed webhook, the real server routes driven by the web
client, and the migration of a database from before Plane. 131 BtdKit tests. `test:local`
ran the native HTTP suites against a temporary server (work items without a Plane
connection, timer on projects with lost replies, projects, screen upload). The Mac Debug
build and `--self-test` on demo data pass; so do `test:macos-permissions`,
`test:macos-responsiveness` and the recorder safety check (removed with the Recorder app on
December 8, 2026).

Not evidence of: a connection to a real Plane; the recorder on real browsers; how the
Mac layout looks. An off-screen render could not draw Liquid Glass, and terminal window
capture has no permission, so the new layout has not been seen. `test:macos-window` does
not compile, and `test:macos-production` and the Mac UI tests were not run. The iOS target
builds for the Simulator, and its demo was launched and looked at once; `test:ios` and
the iOS UI tests still describe the old UI. Open items are in [the roadmap](BTD.md#plane-and-calendar-november-10-superseded).

## v0.5.2 Mac menu bar calendar, November 8

The menu bar is now one plain icon that opens a panel with today's recorded time, the
project timer, a month calendar and the coming days' events and tasks (see
[calendar](CALENDAR.md#menu-bar-panel-mac)). It turns green while a timer runs. The
calendar now indexes events by day, shows each server answer as it arrives, and reuses
a range fetched within the last minute unless refreshed. The panel browses its own month
through a sibling `CalendarModel`.

Checks: 357 TypeScript tests, typecheck and 178 BtdKit tests pass. Mac and iOS simulator
builds pass, as do the permission, window, responsiveness, recorder safety and production
checks. A hosted render confirmed the panel with synthetic data. Clicking the real menu
bar icon and the Mac UI tests were not exercised from the agent shell.

## v0.5.1 Mac glass inspector and motion, November 8

The Mac Dashboard is a dense task table beside one glass inspector for the task in
focus, with Today's calendar and Today's screen time as flat widgets beneath it. Tasks ›
List uses the same table. Selecting a Dashboard row fills the inspector; Open goes to the
editor. The sidebar timer is a quiet row when idle, so Start lives in one place. The
Calendar tab inside Tasks is removed in favour of the Calendar page. Delete and finishing
a parent task confirm in a glass popup. Pointer navigation and view switches share one
transition, and `GlassSwitchBar` animates only its lens, which removes the layout
animation that made content switches lag. Keyboard page shortcuts stay instant.

Checks: 357 TypeScript tests and typecheck pass; Mac window, responsiveness and
production checks pass; Debug and Release compile. Offscreen renders confirmed the
layout at minimum and default widths. The Mac UI tests could not start from the agent
shell because macOS did not enable automation mode, so they were not run.

## Projects part 3: recorder signals, November 3

The Mac recorder collects the optional signals that project rules read, each behind its own
switch in Settings › Screen time, off by default: page paths, the open Obsidian note, open
documents and git repositories. An "Idle after" setting was added too (see
[projects](PROJECTS.md#recorder)). `RecorderSignals` (BtdKit) does the lookups with caches.
`FocusTracker` now runs on `ActivitySpanner`, which keeps the existing span rules and adds
idle spans: after the threshold, the window continues as an idle span instead of ending,
and it uploads apart from activity.

Checks: `RecorderSignalsTests` (9 tests) cover:
- the settings default to off, and page paths need website hosts
- page cleaning
- Obsidian vault choice, the active leaf and the last opened file, refusing paths that
  leave the vault, and seeing workspace changes
- git remotes from nested folders and worktrees, the first remote, refused local remotes,
  and no repository
- VS Code storage and terminal titles
- the test process's own open files and its child process's folder
- the Spotlight fallback on a name no file has
- combining the signals
- the spanner's joins, idle split, return from idle, gaps and empty spans
- idle spans reaching the upload apart

Acceptance on the owner's Mac with real apps is still open.

## Projects: wider tests and readiness for parts 3 and 4, November 3

- **Recorder data path:** spans now carry optional `page`, `repo` and `idle` from the
  recorder through to attribution. Uploads send idle stretches as a separate `idle` list;
  the server cleans locations (`location()`, with `ScreenLocation.clean` as the Swift copy)
  and rejects idle stretches that overlap activity. Screen-time summaries, reports and
  their fixtures are unchanged, because they never read idle time.
- **Shared logic for iOS:** the day lens and free-time logic moved from the Mac views into
  BtdKit (`ProjectDayLens`, `ProjectFreeTime`), along with the rule kind labels.
- **Bug fixed:** a period assigned to a project that was later demoted acted as a clearing
  and hid timer and rule time. It is now ignored, in both engines.

New tests:
- 80 seeded parity cases shared by TypeScript and Swift (`projects-random.json`), with
  invariants: each second counted once, pieces inside the day, sources adding up.
- Engine edge cases: demoted and archived projects, and a heavy day under two seconds.
- Server: cleaning and idle uploads, signals reaching attribution, a 25-hour New York day,
  operation id reuse, archived-project refusals, account isolation for rules, periods
  and totals, demoted periods, and a 20,000-span day within 1.5 seconds.
- BtdKit: old stored spans decoding, location cleaning, idle split on upload and in local
  days, kept and dropped idle time, lens keys, totals, reasons, runs and lists, free time,
  period reload and restart, offline refusal, and synthetic archive and copy.
- `ProjectsHTTPTests` drives the whole flow over real HTTP: projects, rules (including
  one turned off on its first day), an upload with a page, a repo and idle time, a task log
  and a refused overlap, periods, task choice, totals, archive and demote. At every step it
  requires the Mac's attribution to equal the server's, piece for piece.

Checks: 352 TypeScript tests and typecheck pass. BtdKit has 160 tests, which pass both
offline and with `bun run test:local` against the real local server.

## Projects part 2: Mac screens, November 3

The Mac's Screen time page and Settings now use real projects (see
[projects](PROJECTS.md#built-on-the-mac)). `ProjectsModel` in BtdKit caches projects,
rules and periods per account and changes them only online. The Mac computes each
day's attribution locally with the shared engine. `ProjectTimerModel.log` records
work assigned to a task. The server gained `GET /projects/periods`, and accepts a rule
that ends the day before it starts (turned off on its first day). The debug projects demo was
removed; the preview build uses synthetic `ProjectsPreview` data instead. The Project
timer settings now describe pausing instead of stopping.

Checks: 343 TypeScript tests and typecheck pass. BtdKit has 149 tests passing (6 for
`ProjectsModel`, 1 for timer log). The Mac preview, iOS simulator and iOS device
builds pass. In the preview, background control confirmed these with synthetic data:
Project mode, the summary and chips, the hour chart, tabs, the two-lane timeline,
the Unassigned filter switching to Windows, the drag-to-assign popover, Settings
projects and rules, and that turning off a rule moves its time to unassigned. A click
inside the popover and a click on a timeline block could not be delivered to the background
window; they remain for the owner to try. Not deployed.

## Projects part 1: server and engine, November 3

Projects, rules and attribution now exist on the server, with no client UI yet (see
[projects](PROJECTS.md#server-and-engine)). `shared/lib/projects.ts` matches rules and
attributes each second to at most one project, following the precedence: manual
period, then timer, then the most specific rule. `ProjectAttribution` in BtdKit is its
Swift port. Both produce the same output on the shared fixture `projects.json`, which
was also checked by hand: calc 6300 s, ip 5400 s, fys 4500 s, 22000 s counted.
`server/src/projects.ts` adds projects, date-ranged rules, manual periods, per-task
project choices, and day and range attribution under `/api/v1/btd/projects`.
`POST /api/v1/btd/timer/log` records a stopped session for work assigned to a task.
`ScreenSpan` gained the optional `page`, `repo` and `idle` fields that part 3's recorder will send.
The existing day-boundary check is now `dayBounds()` in `screenTime.ts`.

Checks: 343 TypeScript tests (13 shared projects, 5 server projects) and typecheck pass.
BtdKit has 142 tests passing, including 4 project-attribution tests. Not deployed.

## Screen-time app categories, October 29 (after v0.2.1; released in v0.3.0)

The owner approved Readest as Reading & research, ThinkRail as Code and btd as
Communication & planning, and requested Utilities for Finder and related tools.
Installed bundle metadata verified `com.bilingify.readest`, `ai.thinkrail.app`,
`com.apple.finder` and `btd.gbwang.me`; known btd local/preview/iOS identities are
also classified. The existing 15 system/helper tools move from Other to neutral
Utilities. Unknown apps remain Other. Shared TypeScript rules still generate the
Swift classifier; the shared native palette adds Utilities without recoloring
existing categories.

Summary version 6 refreshes historical per-device server summaries lazily on day
and overview reads, replacing only the derived summary of the exact account-scoped
payload read. Tests verify source spans and other accounts remain unchanged.
Native local recordings use current rules on aggregation. Offline remote snapshots
remain intact until their next successful online refresh; no unsafe single-device
normalization is applied to merged multi-device caches.

Validation: 252 TypeScript tests, typecheck and 74 native tests pass. The single
Mac category/interval UI regression now selects and clears both Code and Utilities
and passes (one test, zero failures); its synthetic screenshot was inspected for
the Utilities legend and chart color. The full UI suite was not rerun. No new
production connection, deployment or installation was performed for this follow-up.
Evidence: `/tmp/btd-categories-before.log`, `/tmp/btd-categories-cache-before.log`,
`/tmp/btd-categories-tests.log`, `/tmp/btd-categories-types.log`,
`/tmp/btd-categories-native-all.log` and `/tmp/btd-categories-ui.log`.

## Native app folder organization, October 29

All Apple app source now lives under `app/`: `BtdKit/`, `Mac/`, `iOS/`, `Brand/`,
`project.yml` and `btd.xcodeproj`. Server, web, shared TypeScript, scripts and docs
remain separate root folders. Runtime databases, recordings, credentials and
private evidence were not moved. Native build/install/test commands, generated
screen-rule output, deployment path exclusions and the cleanup allowlist follow
the new paths. The existing standard clean command removed generated output
before relocation to avoid stale absolute build paths; browser output was rebuilt.

Validation from the relocated tree: Mac preview, signed iOS simulator and unsigned
iOS device builds pass. The 64-test native loopback HTTP/package suite passes,
with the opt-in host Keychain check skipped. Both isolated iOS UI tests pass,
including offline/relaunch/reconnect and independent HTTP verification. Native
permission, window, recorder safety, production-policy and responsiveness checks
pass; the production-policy check uses synthetic data, not the production service.
All 242 TypeScript tests, typecheck and browser build pass. Mac UI test execution
and physical-device installation were not performed for this relocation. Existing
uncommitted edits were preserved; no commit, push, install or deployment occurred.

Receipts: `/tmp/btd-layout-macos.log`, `/tmp/btd-layout-ios.log`,
`/tmp/btd-layout-device.log`, `/tmp/btd-layout-native.log`,
`/tmp/btd-layout-ios-ui.log`, `/tmp/btd-layout-tests.log`,
`/tmp/btd-layout-typecheck.log`, `/tmp/btd-layout-web.log` and
`/tmp/btd-layout-{permissions,window,recorder,production,responsiveness}.log`.

## Unified Apple project, October 29

`app/project.yml` generates one `app/btd.xcodeproj` with a single `btd` app
scheme and native iOS/macOS run destinations. Source and resource destination
filters retain the separate platform interfaces without compiling AppKit code on
iOS. SDK-specific settings preserve the existing bundle identifiers, signing
modes and platform Info.plists. The shared `btdUITests` target selects the
matching platform tests. The separate Mac/iOS projects and generator specs are
removed; build scripts and the isolated iOS harness use the unified project while
retaining their existing output directories.

Validation: Xcode lists My Mac, iOS devices and iOS simulators for the same
scheme. Mac preview, signed iOS simulator and unsigned iOS device builds pass;
both platform UI-test bundles compile. Both isolated iOS UI tests pass, including
login, offline capture, relaunch and reconnection, with final synthetic records
independently verified through HTTP. All 242 TypeScript tests and typecheck pass.
Mac UI tests were compiled, not executed for this project migration. No physical
device installation, production connection, deployment or commit was performed.
Pre-existing source changes were retained and are included in these build results.

Receipts: `/tmp/btd-unified-destinations.log`, `/tmp/btd-unified-macos.log`,
`/tmp/btd-unified-ios.log`, `/tmp/btd-unified-device.log`,
`/tmp/btd-unified-macos-test-build.log`, `/tmp/btd-unified-ios-test-build.log`,
`/tmp/btd-unified-ios-ui.log`, `/tmp/btd-unified-tests.log` and
`/tmp/btd-unified-typecheck.log`.

## Active architecture

The server lives in server/src and binds only to loopback; in production Nginx terminates
HTTPS in front of it (see PRODUCTION.md). `store.ts` (TaskDatabase, a name kept from
earlier) owns SQLite, accounts, bearer tokens, settings and the change signal. `plane.ts`
owns the Plane connection and mirror, and `google.ts` the calendar. `timer.ts` is the
project timer, `projects.ts` projects and attribution, `screenTime.ts` uploads. `app.ts`
owns parsing, scope checks, route selection and SSE. `index.ts` runs the periodic work.
Passwords use Bun's password hashing; bearer tokens are stored as SHA256 hashes. Screen
time uploads replace a device's day.

BtdKit holds `PlaneModel` (open items, the calendar's range, a cached copy, write-through
changes), `CalendarModel`, the timer and projects models and the recorder core. There is
no local task database. `Core.swift` has the wire helpers.

Mac source is in app/Mac/. `CalendarPage` is the grid and `CalendarSidebar` the left
column, the work item row and its popover. `AppModel` owns the session and follows the
server's `events` stream, refreshing work items on each signal and every five minutes.
Settings is embedded in the main window. RecorderPermissions owns an observable native
permission snapshot. `FocusTracker` samples the front app and window every two seconds.

The thin browser Store is the route and data owner, with the hash as its adapter.
Rendering does not fetch screen time. Writes go through the server and the reply replaces
the item.

## Source provenance

bkemo remains a read only reference for this work. No active server code imports
its server modules or archived Prisma implementation. Shared screen time and term
rules/tests and native activity/recorder source were deliberately ported under GPLv3.
Upstream Blinko credit is retained. See REFERENCE.md.

## Current limits

The production Mac pipeline uses Release configuration, btd.gbwang.me as the
bundle identifier, btd as the displayed app name, and the production HTTPS server. The
`scripts/deploy.sh` validates source, compiles before committing, commits/pushes using
gb-wang, builds the final clean revision, deploys it to gbwang and installs the
matching Mac app. Existing recorder storage and device preferences remain in
place. The application accepts a migrated session only for the production
server; no development account enters the new identity. Synthetic production
checks cover host pinning, account isolation and repeat-safe preference handoff.
Build probes work without initializing an account or starting the recorder.

The iPhone conversion, the checks listed in the first section above, signed distribution
and a first real Plane connection remain open in [the roadmap](BTD.md).
Final Accessibility remains a failed/open runtime check despite selecting the
exact local app in System Settings. Physical hotkey, status menu, actual OS login,
controlled sleep/wake/idle and full UI/design acceptance remain unverified.
The local/server/native functional suite does not certify those items.

## Native Liquid Glass refinement, October 28

Applied the owner's linked Liquid Glass skill and Apple's current custom view
guidance while retaining the floating control panel composition. Glass sampling
is scoped to sidebar, header and navigation destinations. Keeping one container
above the navigation stack allowed hidden page effects to remain visible; the
destination containers prevent that artifact without discarding page state.

Synthetic validation: 240 TypeScript tests, TypeScript typecheck, the Mac preview
build, native function smoke checks and all four Mac UI tests pass. The UI suite
checks main window and sheet counts, sign in mode switching, Done, repeated
Command comma, Escape, preserved Board selection, navigation away from Settings,
screen time Day/Week/Month and Archive Done/Deleted. Native preview rendering was
also inspected, including selected label legibility and separation from the
previous page. OS accessibility preference combinations and full design
acceptance remain separate checks. This refinement builds a demo preview and
does not install or publish a production update.

Receipts: `/tmp/btd-liquid-glass-tests.log`, `/tmp/btd-liquid-glass-build.log`
and `/tmp/btd-liquid-glass-final-ui.log`.

## Native screen time inspection and window controls, October 28

Control Q is registered separately from the configurable capture shortcut and
routes to the main window toggle. The Window menu and status menu expose the
same action; Settings reports shortcut conflicts. Hidden and minimized windows
can be presented again, while the single SwiftUI Window handles a closed main
window. CFBundleName and CFBundleDisplayName are btd; the existing bundle
identifier remains unchanged.

Screen time now shows colored category proportions, stacked hourly and daily
charts, hover/pinned category breakdowns, keyboard interval inspection, category
highlighting, focus/sitting/break metrics, inline computed insights, proportional
app/window/site rankings and app window details. The scaled timeline retains
exact span colors and opens each block's recorded apps, titles and websites.
The native inspection helper clips spans to an interval before aggregation;
cross-hour windows cannot be charged in full to both buckets. It does not change
recordings or recover titles/sites that were never recorded.

Validation for this change: 240 TypeScript tests and typecheck passed. The
45-test native run against an isolated synthetic loopback server passed, with
only the opt-in Keychain check skipped. The macOS preview build and existing
native function smoke checks passed. The standalone AppKit window check also
passed hide, reopen, close recovery and repeated toggling. Direct synthetic UI inspection confirmed
the btd app menu name, rendered stacked bars, category selection, Week/Month,
interval selection and timeline window details. Xcode UI test sources compile,
but their runner stopped before executing tests because macOS reported canceled
LocalAuthentication. This is not a passing UI suite. Physical global Control Q
and installed production acceptance remain open. No commit, push, production
connection, installation or deployment was performed for this change.

Receipts: `/tmp/btd-screen-tests.log`, `/tmp/btd-screen-typecheck.log`,
`/tmp/btd-screen-integration.log`, `/tmp/btd-screen-build.log`,
`/tmp/btd-screen-smoke.log`, `/tmp/btd-window-check.log` and `/tmp/btd-screen-ui.log`.

## Screen time day report and badges, November 2, 2026

`ScreenDayReport` (BtdKit) turns one recorded day into the report opened from the
Mac Insights panel. The score is 55 points of focus share, 25 for the longest focus
(full at 90 minutes) and 20 for calm switching (zero at 60 switches an hour). Periods
are sittings split by 30 minute breaks, with periods under ten active minutes merged
and at most six kept; the best period weighs score by up to an hour of activity.
"Your usual" is the median of at least three earlier cached days of 30 minutes or
more. Tasks done count Done tasks finished that day. Badges are rules over the same
facts, recomputed every time, so nothing new is stored or synced. The footer states
that no AI wrote the report. Historical imported AI reports are not rendered.

`ScreenReportTests` cover periods, scoring order, persona, headline, notes, the badge
catalog partition, the usual median and an empty day. The iPhone capture footer
now shows what the grammar recognized instead of sample tokens, and `tmr`/`Tmr` join
the date regression cases. Mac preview and iOS simulator builds pass; the report
sheet was not visually inspected in a running app.

## v0.3.1 server day report and AI prose, November 2, 2026

The report engine now lives in `shared/lib/screenReport.ts`, a line for line port
of BtdKit's `ScreenDayReport`. `Fixtures/screen-report.json` holds one synthetic
day and the expected report; both the Bun and Swift tests assert it, including the
curve. `GET /api/v1/screen-time/report` returns the computed report with stored
prose applied; `POST .../report/rewrite` writes it again. Mac and iPhone decode
that response and fall back to the Swift engine offline; the web Screen time page
opens it as a dialog with day navigation.

`ScreenReports` writes prose with `claude-haiku-5-5` through `messages.parse` and a
zod output schema, then checks lengths and counts again. Scores, figures, curve
and badges are never taken from the model. The prompt carries per-period apps,
window titles and sites, never raw spans. The hourly lifecycle timer writes each
finished day of the last four once its next local day passes 4 am; failures retry
up to three attempts, a capped day waits for the next month. Each call reserves
its worst case cost (counted input plus `max_tokens` output) against the monthly
cap before it is made, and `aiUsage` records actual tokens and cost.

Earlier settings rows stored a fixed `aiReports: false`; rows without
`aiMonthlyCapCents` now ignore it, so daily reports default on. Tests use a fake
writer: prose overlay, refusal, malformed and wrong-count replies, cap, rewrite
limit, the daily schedule, imported reports and the HTTP routes. No test or check
called the Anthropic API. Web was checked in the browser at desktop and phone
width against a local demo server with one synthetic day; Mac and iOS builds pass
but their sheets were not viewed in a running app.

## v0.3.2 access tokens, API docs and token-only apps, November 2, 2026

Password sign-in (`/api/auth/login`, `/api/v1/user/login`) and the new
`/api/auth/register` answer only requests marked `X-Btd-Platform: web`; others get
403 pointing to access tokens. The header is a client convention, not a security
boundary: anyone holding the password can still sign in from a browser. The point
is that the apps never ask for or store a password. Registration works only while
the server has no account. `sessions` gained `name`, `kind`, `created` and
`lastUsed` (written at most every five minutes). Tokens are named, carry chosen
scopes (never wider than the creating token's), and expire after 30, 90 or 365
days or never. Platforms do not restrict tokens.

The Anthropic key is set from web Settings and stored in `settings` as `ai-key`;
`AiKeys` builds one writer per key, so `ScreenReports` looks a writer up per
account. `server/src/openapi.ts` lists every route with its scope, query
parameters and body schema (zod `toJSONSchema` of the real contract and timer
schemas) and serves OpenAPI 3.1 publicly at `/api/openapi.json`; a test reads
`app.ts` and fails when a served route is missing from the list or vice versa.
Web Settings now has General, Security & API (tokens, create form with presets,
the once-shown secret, AI key, cap and spend) and API Docs (grouped, filterable,
each route with scope, parameters, body schema and a curl example).

Mac and iPhone sign in with server address and access token only, link to the web
to create one, and list tokens by name. Signing prefers `Apple Development:
GUANBO WANG` and the Xcode spec sets `DEVELOPMENT_TEAM: GZP9CK39AY`. Because the
certificate name changes, macOS asks once more for Accessibility and browser
Automation after the first build signed with it.

Checked: 303 Bun tests (7 new for registration, platform refusal, tokens, scope
limits, expiry, the AI key and OpenAPI coverage), typecheck, the local HTTP suite
with Swift (131 tests, including token sign-in, revocation and native password
refusal), Mac preview, iOS simulator and Mac UI test builds. The web flow was
exercised in the browser on a fresh local server: register, create a token, save
a made-up key, read API Docs, at desktop and phone width. The Mac and iPhone
sign-in screens were built but not viewed running, and the iOS UI test was not run.

## v0.3.3 OpenRouter as a second AI provider, November 3, 2026

The AI key setting now stores `{ provider, apiKey }` with provider `anthropic` or
`openrouter`; keys saved earlier read as Anthropic. Settings offers both, a pasted
key selects its provider by prefix, and the server rejects a key that does not
match the chosen provider. `openRouterWriter` sends the same prompt to
`anthropic/claude-haiku-5.5` on OpenRouter's chat completions API with a strict
JSON schema (zod `toJSONSchema` of the same fields), `reasoning.effort: medium`
and `usage.include`, then maps refusal, length and content filter finishes like
Anthropic's stop reasons. The ledger records OpenRouter's reported cost; the cap
reservation estimates input at three characters a token since OpenRouter has no
counting endpoint. Tests use a fake `fetch`; no request reached OpenRouter. The
panel was checked in the browser with a made-up key.

## Past reports backfill, November 3, 2026

Settings → Security & API → AI day reports has "Write past reports" for a date
range (last 30 days preselected, a year at most). `POST /api/v1/screen-time/report/backfill`
starts one in-memory job per account and returns at once; `GET` on the same path
reports progress, which the page polls every two seconds. The job writes each
finished, recorded day without a ready report, one at a time, skipping imported
reports. It counts against the monthly cap and stops there, records failed days,
and does not use the three rewrites a day. A server restart ends a running job;
starting it again resumes, since written days are skipped. Tests cover skipping,
the cap stop, failures, one job at a time and range limits with a fake writer;
the browser check covered the control and the no-key error only.

## Reports and the brief handed to redar, November 16, 2026

btd stopped writing prose. `server/src/aiKey.ts`, both report writers, the cap, the `aiUsage`
writes, Rewrite, backfill, `claude -p` and the brief's sources and settings were removed, with
the `@anthropic-ai/sdk` dependency. New: `server/src/pages.ts` (a day's `brief` and
`screen-report` page addresses, `POST /api/v1/pages`, scope `pages:write`),
`GET /api/v1/screen-time/report/facts` for a writer, a brief post that needs only the summary
line and today's weather and may carry its page, and an hourly `ScreenReports.tick` that keeps
each finished day's score for the calendar. The report dialog links to redar's page, the
calendar's selected day links to both pages, and Settings › Reports & brief shows status and
makes redar's token (`screentime:read`, `brief:write`, `pages:write`). The viewer brings a page
into focus from a blur as it loads (`shell/src-tauri/src/reveal.js`, Mac and iOS). See
[REDAR.md](REDAR.md).

Checked: `bun run test` (server, shared and web) and `bun run typecheck` pass with synthetic
data; `cargo check` of the shell passes; the reveal script's stages and cleanup were run in
headless Chrome on a synthetic slow page. Not checked: the web pages in a running browser, the
shell rebuilt and opened on the Mac or iPhone, redar's routines against a deployed btd, and the
retired SwiftUI apps, which still call the removed Rewrite route and were not changed.
