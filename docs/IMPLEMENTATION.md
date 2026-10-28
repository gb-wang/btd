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

The missing browser screens, iPhone target, external AI reports, Google Calendar,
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
