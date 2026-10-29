# Implementation evidence

Updated October 28, 2026. Current progress lives in [BTD.md](BTD.md).
Native function evidence lives in [MACOS-VALIDATION.md](MACOS-VALIDATION.md);
run instructions live in [LOCAL-DEVELOPMENT.md](LOCAL-DEVELOPMENT.md).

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

Mac source lives in Mac/. Parent edits stay in the editor draft until an atomic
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

The iOS 26 target in `iOS/` is a native SwiftUI iPhone/iPad app. It uses BtdKit's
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
