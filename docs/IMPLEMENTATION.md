# Implementation evidence

Updated October 28, 2026. Current progress lives in [BTD.md](../BTD.md).
Native function evidence lives in [MACOS-FUNCTIONALITY.md](MACOS-FUNCTIONALITY.md);
run instructions and receipts live in [LOCAL-DEVELOPMENT.md](LOCAL-DEVELOPMENT.md).

## Active architecture

The new server lives in server/src. TaskDatabase owns SQLite task transactions,
revision/operation handling, changes, tombstones, history, files and credentials.
The HTTP adapter owns parsing, scope checks, route selection and SSE cleanup.
Screen time and ranked Words use the shared pure rules and account scoped storage.
The process binds only to loopback. The authorized production deployment uses
Nginx HTTPS in front of that listener; see PRODUCTION.md for service, backup,
transfer verification and Git based build details.

BtdKit owns native task snapshots, history/events, metadata, queued edits and file
bytes. SyncEngine first reads changes, uploads pending files, flushes task writes,
then exchanges audit records. The HTTP adapter sends original offline timestamps
and refuses a server without preservation capabilities. Native and server repeat
completion coordinate through repeatHandled to avoid duplicate successors.

Mac source lives in Mac/. Parent edits stay in the editor draft until an atomic
Save. Analytics reads events, Words has a server backed offline cache, and recorder
source is wired with recording off by default. The authorized UI round in
MACOS-TEST-ROUND.md verifies task flows, offline relaunch, attachments, timer and
startup registration. Remaining UI/OS acceptance stays open. Main uses a single
Window; screen time ranges are cached and the static segmented pickers have tags.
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

The missing browser screens, iPhone target, external AI reports, Google Calendar,
legacy writer retirement and signed distribution gates remain open in BTD.md.
The supplied snapshot's production import and backup restoration are verified;
this does not establish retirement of the old applications or later legacy edits.
Final Accessibility remains a failed/open runtime check despite selecting the
exact local app in System Settings. Physical hotkey, status menu, actual OS login,
controlled sleep/wake/idle and full UI/design acceptance remain unverified.
The local/server/native functional suite does not certify those items.
