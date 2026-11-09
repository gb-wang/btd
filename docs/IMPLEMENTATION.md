# Implementation evidence

Updated November 8, 2026. Current progress lives in [BTD.md](BTD.md).
Native function evidence lives in [MACOS-VALIDATION.md](MACOS-VALIDATION.md);
run instructions live in [LOCAL-DEVELOPMENT.md](LOCAL-DEVELOPMENT.md).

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

## Projects part 4: everywhere else, November 3

Project time now shows outside Screen time too (see
[projects](PROJECTS.md#everywhere-else)):
- **Tag chips:** the Mac sidebar and the web show this week's time on project tags.
- **Analytics:** Projects panels on the Mac and iPhone.
- **AI day report:** carries project minutes and passes them to the writer.
- **Web:** Settings › Projects & rules, and Screen time by project.
- **iPhone:** a read-only Projects page.
- **Rule suggestions:** from three or more hand assignments, accepted or dismissed on the Mac
  and the web.
- **Rename:** renaming a project retags every task through normal task updates.

The project date check now refuses malformed dates as 400 instead of failing.

Checks:
- Shared: proposal and stem cases shared with Swift, and suggestion thresholds and
  exclusions.
- Server: suggestions end to end, including dismissal, an accepted rule, other accounts and
  scope; rename across tasks, rules, choices, periods and accounts; report project minutes.
- BtdKit: accepting, dismissing, week and month totals, rename, proposal parity.
- The web page was driven in the browser against the synthetic local server: accepting the
  suggestion, turning off and adding rules, renaming, week time on the chips and Screen
  time by project, with no console errors.
- The iPhone simulator showed the renamed tag after sync, Analytics week totals matching the
  web, and the read-only Projects page.
- The Mac preview showed the Analytics panel, week time on the #study chip, and the
  suggestion card; accepting it moved its time into #study.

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

## v0.5.0 timer revision and projects demo, November 3

The timer now pauses instead of stopping when a device goes away. A lapsed 35 second
lease or a server restart pauses a running session at its last confirmed heartbeat,
marked `pauseReason: "away"`. Paused sessions no longer lease-expire. A pause of
8 hours stops the session where the pause began. Starting a task again on the same
local day (the client sends `timeZone`) continues that day's session. `pause`
accepts `reason: "away"`. The server rejects both new fields as unknown keys if it
predates this release, so the server must be deployed before these clients.

The Mac pauses as away on screen lock and user switching, and resumes an away pause
under 30 minutes old on wake or unlock. Older pauses ask in the timer sheet. The
iPhone pauses on backgrounding (inside a background task) and resumes on return the
same way; Control Center and banners are not away time. The Mac session editor is
now a timeline: drag edges, move or add intervals over the recorded activity. Other
sessions and the present are walls. The iPhone form editor also blocks overlaps
with other sessions, and its timer copy describes pausing. The recorder idle default is
15 minutes. Task capture already shares one grammar (`TaskGrammar`) across Mac
and iPhone.

The debug-only projects demo (`app/Mac/Sources/ProjectsDemo.swift`) prototypes the
planned [projects](PROJECTS.md) design with synthetic data. It includes the chosen two-lane timeline,
tabbed lists, an Unassigned filter, Activity details, drag-to-assign, a preview of the
Settings rules, and a sample of the session editor that saves in memory.

Checks: 325 TypeScript tests (27 timer, including new lease-pause, pause-limit and
same-day cases) and typecheck pass. BtdKit reports 137 tests passing, including
away-pause, wake-resume and time-zone encoding cases. Mac preview and iOS simulator
builds pass. In the preview, the editor's wall and save were checked through
accessibility, and the owner confirmed dragging works. Real sleep, lid, lock,
backgrounding and network-return behavior, iOS on a device, and the iOS Live Activity
remain open. No production connection, installation or deployment was performed.

Deployed November 3: `scripts/deploy-server.sh` released `b208b20` to production.
`/healthz` reports 0.5.0 at that clean revision, timer routes still require
authorization, and the live OpenAPI document lists `timeZone` and `reason`.

Follow-up: the iOS `btdTimerWidget` extension adds the Lock Screen and Dynamic Island Live
Activity. `TimerActivityAttributes` is shared by the app and the extension. The app
starts and updates the activity from the active session, and ends it on stop. Buttons are
`btd://timer/resume` and `btd://timer/stop` links. They cancel the automatic resume, which
now waits one second after a return so a link can claim it first. In an iOS 27 simulator
against a local synthetic server, backgrounding paused the session as away and the Lock
Screen showed the paused total. Resume continued the session, Stop saved it without an
extra interval and asked Done/Not yet, and restarting the task continued the same session.
BtdKit timer tests: 44 passing. A physical iPhone remains unverified.

## Capture parsing and inline editing, October 30

Mac and browser capture now recognize common English dates before importance is
stripped, fixing the pinned `Review section 25 !! today` regression. Completed
date/importance expressions become atomic highlighted inline blocks, with native
TextKit attachments and browser noneditable spans serializing canonical grammar.
Empty capture moves syntax examples into on-demand help. Existing arrow identity,
native notes and browser failed-request retention remain at their existing
capture boundaries. No server schema, persistence or dependency change is needed.

Synthetic verification includes pinned-time grammar cases, separator deletion and
adjacent typing, atomic deletion/replacement, undo/redo, clipboard, Unicode caret
mapping, IME guards and midnight-safe canonical submission. The rerunnable native
check is `./scripts/test-macos-capture-editor.sh`; the browser fixture command is
in [local development](LOCAL-DEVELOPMENT.md#capture-recognition-checks).

Final checks: 285 TypeScript tests and typecheck pass; the isolated native
loopback suite reports 125 tests passing (optional Keychain case skipped).
The extended Chromium fixture passes, including boundary edits, real double-click
replacement, failed Enter retry across midnight and newer edits during an in-flight
capture. An integrated localhost browser check confirms a clean title, changed due
date and importance 2 reach the real server in one successful capture. The browser
bundle and Mac preview build; the native harness passes 45 assertions. A 390px
browser viewport has no horizontal overflow. Safari/Firefox and physical IME
acceptance are not established by the Chromium fixture.

The final full
native AX capture run did **not** pass: it failed waiting for the capture field
because the preview exposed no main window; an earlier attempt also reported AX
helper authorization trouble. Some individual UI cases passed earlier, but those
do not establish a green full UI suite. Physical IME, VoiceOver, installed-app
shortcuts and full desktop appearance remain unverified. English recurrence
parity remains open; explicit `every:` is the shared cross-client contract. No
production connection, installation or deployment was performed for this work.

## Project timer follow-up verification, October 30

This follow-up retains the server-authoritative timer and adds acknowledgement
barriers before starting/switching tasks, explicit re-resolution after parent
completion, paginated session history with affected-record replay, and Mac
away-interval subtraction without editing raw screen activity. The general task
outbox remains compatibility behavior, not a claim that all offline writes have
been removed. Broader Timing parity is not an implementation claim here.

Current synthetic checks: 277 TypeScript tests and typecheck pass. The isolated
native loopback suite reports 117 tests across 18 suites passing, with the opt-in
host Keychain case skipped. Final Mac preview and iOS simulator builds pass, as
do the preview executable's function smoke checks. In this follow-up the targeted
Mac timer UI regression was attempted twice and failed because the preview
exposed no application window; the earlier release receipt below is historical,
not evidence that this current UI run passed. Live disconnect/idle/sleep/lock and
physical-device acceptance remain open. This follow-up did not install, connect
to production or deploy.

Evidence: `/tmp/btd-project-timer-final-tests.log`,
`/tmp/btd-project-timer-final-typecheck.log`,
`/tmp/btd-project-timer-final-native.log`,
`/tmp/btd-project-timer-final-macos.log`,
`/tmp/btd-project-timer-final-ios.log`, and
`/tmp/btd-project-timer-ui-retry.xcresult` (failed).

## v0.3.0 server-authoritative project timer, October 29

The task-linked elapsed project timer replaces Pomodoro on Dashboard, sidebar,
menu bar and iOS; behavior is defined in [project-timer](PROJECT-TIMER.md). The
server owns one active session per account, closes disconnected sessions at the
last confirmed heartbeat and stops sessions whose task becomes Done or deleted.
Clients report those task-changed stops and offer reassignment for deleted tasks.
This release also carries the screen-time category work below. Regenerating the
classifier for that work had dropped its app-category memo, making unknown-app
days about 30× slower to aggregate (the responsiveness check caught it). The
generator now emits the memo, so regeneration keeps it.

Validation before release: 277 TypeScript tests, typecheck, 117 native tests,
Mac and iOS simulator builds and the targeted Mac timer UI regression pass.
Real-device sleep/lock/network behavior is not established by these checks.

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

## v0.2.1 pipeline and targeted UI validation, October 29

This release includes the unified Apple project and `app/` relocation below,
priority/replay recovery, and explicit-null conflict-history encoding. Further
synthetic regressions reproduce oversized history/day requests, incorrect local-day
bounds and duplicate browser captures after a committed create loses its response.

History uploads now share complete snapshot encoding with byte-aware selection:
the normal target is 1,500,000 encoded bytes, with a single larger record allowed
through on its own. Successful immutable batches alone are acknowledged. The
server measures actual streamed bytes, allows up to 26 MiB for history and whole
screen days (matching Bun and the deployed proxy), and retains the 2,000,000-byte
ordinary JSON limit. There is no unlimited upload guarantee.

Raw recorder files are unchanged. Shared native local/upload projections clip to
the calendar day and remove overlapping checkpoint time while retaining uncovered
tails and metadata. The server still rejects raw overlaps and wrong-day replacements;
calendar bounds are checked against the declared timezone, including DST. Browser
capture retries retain the original body/id in memory after uncertain failures.
Deployment activation now rolls back the release link after restart failures as
well as failed health checks; synthetic service stubs verify both failure paths.

Two-device HTTP coverage verifies newest-edit-wins and preserved conflict losers
in either upload order. Current checks pass: 249 TypeScript tests, typecheck,
72 native tests, both iOS UI tests, Mac preview and unsigned iOS device builds.
The targeted Mac category/interval UI test passes (one test, zero failures).
It exposed a real plain-button hit-area gap, fixed with a rectangular padded hit
area. Its native disclosure click now targets the arrow, and assertions accept
macOS static text's AXValue as well as AXLabel. Temporary diagnostics were removed.
The owner explicitly limited further UI execution to this problematic test;
the earlier full Mac UI run had failures and is not claimed green.

These are synthetic pre-deployment results, not a claim of installed production
recovery. No task outbox, account, conflict history or recordings were cleared.
Live release receipts are verified separately by the production deployment flow.
Evidence: `/tmp/btd-v021-tests.log`, `/tmp/btd-v021-types.log`,
`/tmp/btd-v021-native.log`, `/tmp/btd-v021-http-before.log`,
`/tmp/btd-v021-audit-batch-before.log`, `/tmp/btd-v021-audit-batch-after.log`,
`/tmp/btd-v021-ios-ui.log`, `/tmp/btd-v021-ios-device.log` and
`/tmp/btd-v021-ui-passed.log`.

## Sync priority recovery and Settings navigation, October 29

A synthetic HTTP regression reproduces the reported priorityScore block using
the current client and server together. When an offline task completion merges
with another device's edit, native priority recalculation previously retained
the old calculation timestamp. The server could keep its previous score, which
the client misidentified as missing priority support. Retrying the same operation
id then replayed that successful response indefinitely, blocking later writes.

Merged scores now use a calculation instant no earlier than the content edits
they rank. On a mismatched priority acknowledgement, sync checks the server's
current priorityScores capability and transactionally rebases a fresh metadata
update under a new operation id. Sent request bodies remain unchanged. Cached
create replies repair as updates against the accepted task without duplicating
it. Later local edits and the latest opening time survive. Unsupported servers
retain the original queue; repair attempts are bounded. No server change is
required for this client fix.

Settings hides the native window toolbar back button. Done, Escape and sidebar
navigation still return to the prior page with its task view retained.

Validation: 64 native tests pass against the isolated synthetic localhost server,
with the optional host Keychain test skipped. Coverage includes the original
concurrent edit, actual HTTP replay recovery, capability recovery, cached creates
and updates, later queued edits and duplicate prevention. The preview build and
Settings UI regression pass, asserting the absence of toolbar buttons and the
existing Done/Escape routes. All 242 TypeScript tests and typecheck pass. No
installation, production connection, commit, push or deployment was performed.

Receipts: `/tmp/btd-sync-before.log`, `/tmp/btd-sync-replay-before.log`,
`/tmp/btd-sync-final-native.log`, `/tmp/btd-back-before.log`,
`/tmp/btd-back-after.log`, `/tmp/btd-sync-typescript.log` and
`/tmp/btd-sync-typecheck.log`.

## Mac sidebar navigation, October 29

Sidebar page buttons define a rectangular hit area across their full padded
row, matching Settings. Icons and empty row space now navigate. The Go menu
exposes Control 1 through 6 for Dashboard, Tasks, Calendar, Screen time,
Analytics and Settings, matching sidebar order. Hover hints show the shortcuts.
Page shortcuts close Settings and select the destination while preserving task
view state and filters; they also work while the search field has focus.

The synthetic UI regression failed before the fix when clicking Dashboard's
empty trailing space from Settings. Both targeted UI regressions now pass,
covering icons and trailing space on all five pages, each numbered page shortcut
from search and Settings, and Control 6 for Settings. The preview build, all
242 TypeScript tests and typecheck pass. No installation, production connection,
commit, push or deployment was performed.

Receipts: `/tmp/btd-sidebar-hit-before.log`, `/tmp/btd-sidebar-after.log`,
`/tmp/btd-sidebar-tests.log` and `/tmp/btd-sidebar-typecheck.log`.

## Nullable conflict-history upload, October 29

Read-only diagnostics for the installed Mac's Account HTTP 400 identified repeated
`POST /api/v1/btd/history` rejections. In-memory validation of pending audit
metadata found missing nullable fields in a conflict snapshot. Production and
local history schemas match. Task-write outboxes were empty; the error did not
indicate an expired login. No tokens or task contents were printed or copied.

Native history uploads now include explicit nulls for absent nullable fields in
full task snapshots. Persisted snapshots and queue identities remain unchanged;
server validation is not relaxed. A synthetic same-field edit conflict reproduces
the exact HTTP 400 before the fix and syncs its preserved history to a second
store afterward. Additional coverage verifies populated fields and absent
snapshots survive. The existing preservation contract in PRODUCT.md is unchanged.

Validation: all 66 native tests pass against the isolated synthetic loopback
server, with the optional host Keychain check skipped. All 242 TypeScript tests,
typecheck, Mac preview and iOS simulator builds pass. The fixed build has not yet
been installed; live recovery is unverified. Production access was read-only,
with owner authorization. Separate `POST /api/v1/screen-time/days` 400s were also
observed and remain undiagnosed; this fix does not claim to resolve them. No
production write, queue clearing, sign-out, commit, push or deployment occurred.

Receipts: `/tmp/btd-history-null-before.log`, `/tmp/btd-history-null-after.log`,
`/tmp/btd-history-tests.log`, `/tmp/btd-history-types.log`,
`/tmp/btd-history-macos.log` and `/tmp/btd-history-ios.log`.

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

The new server lives in server/src. TaskDatabase owns SQLite task transactions,
revision/operation handling, changes, tombstones, history, files and credentials.
The HTTP adapter owns parsing, scope checks, route selection and SSE cleanup.
Screen time and ranked Words use the shared pure rules and account scoped storage.
The process binds only to loopback. The authorized production deployment uses
Nginx HTTPS in front of that listener; see PRODUCTION.md for service, backup,
transfer verification and Git based build details.

Server entry points are `server/src/index.ts`, `app.ts`, `store.ts`,
`screenTime.ts` and `terms.ts`. Passwords use Bun's password hashing; bearer
sessions are stored as SHA256 hashes and expire after 30 days. Routes enforce
account ownership and token capabilities. Lifecycle checks run at startup and
hourly, using finish/deletion age rather than capture age. Uploads retain stable
operation ids, file routes enforce ownership/scopes, and screen time uploads
replace a device/day. New AI reports remain unavailable until that integration
is implemented. The archived server and its migrations are never imported.

BtdKit owns native task snapshots, history/events, metadata, queued edits and file
bytes. SyncEngine first reads changes, uploads pending files, flushes task writes,
then exchanges audit records. The HTTP adapter sends original offline timestamps
and refuses a server without preservation capabilities. Native and server repeat
completion coordinate through repeatHandled to avoid duplicate successors.

Mac source lives in app/Mac/. Parent edits stay in the editor draft until an atomic
Save. Analytics reads events, Words has a server backed offline cache, and recorder
source is wired with recording off by default. The authorized
[local UI test round](MACOS-VALIDATION.md#local-ui-test-round) verifies task flows,
offline relaunch, attachments, timer and
startup registration. Remaining UI/OS acceptance stays open. Main uses a single
Window; screen time ranges are cached. Shared GlassSwitchBar controls use explicit
typed option values, a native Liquid Glass selection lens and a non-glass track.
The selected label is part of the glass view, rather than behind an independent
effect. Selection has a stable morphing identity, with reduced motion, solid
reduced transparency and increased contrast variants.
Settings is embedded in the main window; sidebar, app menu, Command comma and
the native menu action share that route. Closing Settings preserves the previous
page, task view and filters. There is no separate Settings scene or sheet.
RecorderPermissions owns an observable native permission snapshot. ScreenTimeModel
refreshes it on activation, configuration and regular checks; Settings exposes a
manual refresh and timestamp. Browser permission denials can be retried after
returning from System Settings. Automatic Keychain reads skip authentication UI.

The thin browser Store remains the route/data owner, with the hash as its browser
adapter. Rendering does not fetch screen time. Capture now uses atomic server links
and writes use returned task identities. Native durable queues are not a claim of
browser offline capability.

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

The remaining browser screens, iPhone widgets/share extension, external AI reports, Google Calendar,
legacy writer retirement and signed distribution gates remain open in [the roadmap](BTD.md).
The supplied snapshot's production import and backup restoration are verified;
this does not establish retirement of the old applications or later legacy edits.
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

## Local responsiveness and settings fixes, October 28

Control Q now hides NSApplication as well as ordering out the main window,
so macOS can return focus to the preceding app. Presenting the main window or
capture panel unhides the application. The synthetic window check asserts
application hiding as well as window visibility and close recovery.

SyncEngine keeps its observable status on the main actor and delegates protocol
reconciliation, merging and database work to SyncWorker. TaskStore shares
GRDB's serialized transactions across UI writes and background sync. API payload
encoding and decoding use the concurrent executor. Sync publishes one callback
per completed attempt; AppModel reads the resulting snapshot off the UI actor
and ignores stale refreshes following a local edit or account change. Equal
snapshots do not invalidate the task views.

ScreenTimeRepository reads and aggregates recordings and caches on its own
actor. Screen time publishes local activity before fetching the day and range
concurrently. Local recordings remain authoritative when a stale server day
returns, and unchanged navigation reuses the recent refresh. Dashboard has a
separate today snapshot with total, category proportions and top applications,
so inspecting history cannot replace today's dashboard. The timer schedules a
throttled local refresh rather than rereading a day's file every second.

App category inference caches repeated application lookups. The busy day
harness measured 5,000 spans at about 34 ms after the change versus 1.18 seconds
before it, and a main actor timer call around 0.02 ms versus 12 ms. These are
synthetic Debug measurements, not installed app or production acceptance.
Timeline span ribbons draw in one Canvas and compute their bounds once per
render, while selectable blocks retain their interval details. App icon views
load on appearance rather than resolving icons during every body evaluation.
Browser Apple Events and Accessibility window queries run on a serial background
actor. Cancelled, paused, reconfigured or superseded probes cannot record stale
results; stopping the tracker removes its observers.

Settings now has grouped categories and an account profile with the verified
username, server and explicit signed in, signed out or reauthentication state.
Connected accounts expose switch/sign out actions separately from the login
form. Access tokens load when Security & API opens and reuse the active API
client rather than rereading Keychain during rendering. Task layout and screen
time interval/category selection survive page switches.

Synthetic TypeScript tests (240), typecheck, native HTTP/package tests (48,
with only the optional Keychain test skipped), preview compilation, window,
permission state, recorder safety and responsiveness checks pass. The native
suite includes a 1,500 task sync heartbeat check with a 100 ms maximum gap.
Direct preview inspection verified the categorized account layout and the
Dashboard total, category bar and top app rows. The dashboard/navigation UI
regression passed after its accessibility labels were separated. Earlier runs
passed settings categories, login mode switches, Done/Escape, retained Board
selection and screen time/archive switches. The final three-test UI run is not
a passing suite: another foreground window intercepted range clicks, and macOS
then denied AX authorization for the settings launch. Installed app behavior,
physical Control Q routing and live permission acceptance remain unverified.
No production connection, installation, commit, push or deployment is part of
this change.

Receipts: `/tmp/btd-fixes-ts.log`, `/tmp/btd-fixes-types.log`,
`/tmp/btd-native-tests.log`, `/tmp/btd-fixes-build.log`,
`/tmp/btd-window-after.log`, `/tmp/btd-responsiveness-final.log`,
`/tmp/btd-permissions-final.log`, `/tmp/btd-recorder-final.log`,
`/tmp/btd-fixes-build-final.log`, `/tmp/btd-fixes-smoke.log`,
`/tmp/btd-fixes-ui.log`, `/tmp/btd-fixes-ui-final.log`.

## Ranked Dashboard feed, October 28

Dashboard now defaults to a grouped local feed rather than the Due subset.
DashboardFeed in BtdKit ranks open tasks, guarantees every overdue, Doing and
due today task, and reserves 12 additional places across upcoming, important
and undated work. Each task appears once. Important Backlog work is eligible;
ordinary later deadlines remain in All. Extra recommendations expand inline,
and neutral numeric scores expose the reasons through hover/accessibility.
The full policy and score formulas live in [dashboard feed rules](DASHBOARD-FEED.md).

DashboardTasks owns the feed controls and consumes the same filtered local
collection as the figures. Figure filters can be cleared back to Feed, and
completed task views include matching archived completions so the week count
matches its list. Date context refreshes once a minute without a fetch. The
shared TaskRow retains its stage, editor, action menu and keyboard behavior,
with an optional feed score. Synthetic preview data now demonstrates all six
feed groups, including older and important Backlog tasks.

Validation: 240 TypeScript tests and typecheck pass. The 53 test native run
uses the isolated synthetic loopback server; only the optional Keychain check
is skipped. Five new policy tests cover mandatory overflow, uniqueness,
recommendation diversity/backfill, eligibility, ranking stability and local
midnight. The preview builds, its native smoke checks pass, and the new UI
regression passes all six group checks, score explanation, figure filtering
and clearing. Direct synthetic visual inspection confirms the grouped rows,
priority numbers and readable explanation popover. No installation, commit,
push, production connection or deployment occurred.

Receipts: `/tmp/btd-feed-ts.log`, `/tmp/btd-feed-types.log`,
`/tmp/btd-feed-integration.log`, `/tmp/btd-feed-build.log`,
`/tmp/btd-feed-smoke.log` and `/tmp/btd-feed-ui-final.log`.

## Overdue attention decay, October 28

The owner's followup replaces ever-growing overdue urgency with attention
recency. After three local calendar days without attention, overdue scores
halve every seven days, down to a small importance-sensitive floor. A task's
attention anchor is the latest of its deadline, original capture and explicit
editor opening. Overdue tasks with a week without attention join Older overdue;
sections follow their highest task score, so stale work can move below current
work. All overdue tasks remain included regardless of score or recommendation
budget. Opening an editor restores the fresh score without changing the date,
stage or importance. The score can decay again later.

TaskStore persists last-open times in account-local metadata. AppModel loads
that map once per account and the shared editor presentation records openings
from every native task route, including an editor closed with Cancel. No task
revision, history event or outbox mutation is created. Ordinary sync updatedAt
values do not refresh attention. Attention is currently local to this Mac,
not part of the server task schema or cross-device sync.

A native UI regression caught a stale numeric score after a row moved into its
new section. Feed entries/sections now have explicit value equality and row
presentation identity includes relevance state, so a task can keep its data
while its score and explanation change. The regression verifies the actual
score restoration immediately after opening and cancelling the editor.

Validation: the preview build and native smoke checks pass. The 57-test native
HTTP/package run uses an isolated synthetic server, with only optional Keychain
coverage skipped. New tests cover gradual decay, opening/restoration, subsequent
decay, retained visibility, placement below current work, future timestamps,
sync timestamp isolation, account separation, persistence and unchanged
contents/history/outbox. Both targeted UI regressions pass: the grouped feed,
explanations/filters and opening a stale task to restore its score. TypeScript
suite (240) and typecheck also pass. No installation, commit, push, production
connection or deployment occurred.

Receipts: `/tmp/btd-attention-native-final.log`,
`/tmp/btd-attention-build.log`, `/tmp/btd-attention-smoke-final.log`,
`/tmp/btd-attention-ui-final.log`, `/tmp/btd-attention-ts.log`,
`/tmp/btd-attention-types.log`.

## Hidden synced priority and native iOS client, October 28

This followup supersedes the visible numeric scores and local only attention
behavior described in the two historical sections above. The Mac and iOS task
rows expose no priority score, including accessibility labels. Owner assigned
importance bars remain. Priority is stored with each canonical task record as
`priorityScore`, `priorityCalculatedAt` and `lastOpenedAt`. SQLite stores these
fields in the task JSON snapshot under its portable id, both locally and on the
server. REST create/update, bootstrap, changes, merge and native outbox writes
carry them. The new bootstrap capability `priorityScores` prevents new clients
from silently connecting to an older server that would discard the fields.
Deploy the updated server before installing the new clients. No deployment was
performed during this work.

Opening an editor queues the restored score and explicit opening instant even
when the editor is cancelled. Background refresh migrates legacy attention and
updates changed scores once a minute and after local edits. Unchanged scores
do not cause periodic revision churn. Metadata updates preserve the content
edit timestamp, stage, due date and importance, and do not add user edit history.
The most recent opening survives stale updates and native conflict merges.
Legacy tasks without the fields remain decodable and acquire a score on refresh.

The iOS 26 target in `app/iOS/` is a native SwiftUI iPhone/iPad app. It uses BtdKit's
TaskStore, SyncEngine, TaskGrammar, DashboardFeed, repeat/link rules, attachments,
audit models, screen summaries/classification/cache and Words client. BtdKit now
also owns the portable TaskClient and PomodoroClock. The new BtdUI package
product supplies actual task rows, stage rings, importance bars, priority colors
and screen styles to both native apps. Mac wrappers retain their keyboard,
context menu and child progress behavior. The earlier duplicate Mac helpers
were replaced by shared controls or aliases.

The phone has native tabs for Dashboard, Tasks, Calendar, Screen time and
Analytics; capture/editor sheets; account, sync, timer and token settings. It
keeps account scoped local SQLite stores and Keychain sessions, restores queued
edits offline, and syncs while active without blocking network calls on editing.
Task layouts include List, a four stage grouped Board, Matrix and Archive.
The editor supports title/notes, stage, importance, dates/repeats, tags, parent
links, attachments/Quick Look and history. The Dashboard uses the same decaying
feed, followed by its timer and today's uploaded Mac activity.

The phone reads Mac screen activity and caches it for offline use; it does not
record phone usage. Screen time has Day/Week/Month, categories, charts,
Apps/Windows/Sites, timeline detail and insights. Analytics includes task
completion figures, a 14 day chart, tag totals and cached Words. iPhone widgets,
share extension, background timer notifications and physical device acceptance
remain separate work. The device build command only compiles unsigned output;
Apple team signing and installation are still required for a real phone.

The isolated iPhone test harness uses ad hoc simulator signing so real Keychain
persistence is exercised. It starts its own synthetic Bun server and temporary
database, creates/deletes its own iPhone 15 Pro simulator, stops and restarts its
server during the test, and independently checks the final task records over
HTTP. No real credentials are written to preferences or source. Demo task stores
are in memory, and tests never connect to the production service.

Validation: `bun install` makes no dependency changes. All 242 TypeScript tests
and typecheck pass. The final 60 test Swift run uses the real isolated Bun
server, with only the opt in host Keychain check skipped. It includes two native
stores exchanging priority/opening metadata, offline controller persistence and
account isolation, async priority refresh, legacy decoding and the 1500 task
main actor heartbeat check. One earlier heartbeat run exceeded its 100 ms wall
clock budget while several Xcode builds ran concurrently; isolated reruns pass.
These measurements are synthetic checks, not installed production profiling.

Both iPhone UI tests pass, including native edits/stages/tabs, all four Board
stages, hidden score assertions, charts/settings, actual simulator Keychain
login, server outage, offline capture, relaunch and reconnection. Independent
HTTP verification finds each test task once with a numeric persisted score.
All five Mac UI regressions pass, as do final native function smoke checks.
Mac preview, signed simulator and unsigned generic device builds pass.
Exported iPhone screenshots were inspected for feed, editor, activity and
settings layout. No physical device install, commit, push or deployment occurred.

Receipts: `/tmp/btd-priority-final-tests.log`,
`/tmp/btd-priority-final-types.log`, `/tmp/btd-ios-native-final-validation.log`,
`/tmp/btd-ios-background-final-ui.log`, `/tmp/btd-hidden-scores-mac-ui.log`,
`/tmp/btd-reuse-final-mac-build.log`, `/tmp/btd-reuse-final-device-build.log`
and `/tmp/btd-reuse-final-mac-smoke.log`.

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
