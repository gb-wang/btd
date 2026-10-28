# macOS functionality status

Updated October 28, 2026 after implementing the local server and running actual
HTTP tests, followed by an owner authorized Mac UI round. This supersedes the
October 27 source only gap audit. Actual UI results, four fixes and remaining
OS checks are in [MACOS-TEST-ROUND.md](MACOS-TEST-ROUND.md). Backend tests alone
are not UI or OS acceptance.

Current checklist: [BTD.md](../BTD.md).
Commands, local credentials and limits: [local development](LOCAL-DEVELOPMENT.md).

## Functionality now verified

| Area | Evidence |
| --- | --- |
| Authentication | Password login and rejected password tested through the native HTTP adapter. Session expiry/logout, token scopes, creation/revocation and account isolation have active server tests. |
| Keychain | A uniquely named synthetic entry passes save/read/remove. It is removed afterward. |
| Durable task store | SQLite restart, snapshots, tags, links, queries, outbox coalescing and queued edits pass Swift tests. |
| Real sync | Native clients bootstrap, write, pull changes and receive SSE from an actual local Bun/SQLite server. |
| Offline timestamps | Original capture/finish instants survive actual HTTP sync. Repeated JSON encoding no longer loses a millisecond. |
| Conflict handling | Synthetic transport tests cover both same field winners, preserved losing values, response loss, retry identity, in flight edits and epoch recovery. Live HTTP checks cover stale revisions and two client independent field merge. |
| Repeats | A native completion creates one stable local successor; the server does not create a duplicate. Browser/server completion can create its own successor. |
| Subtasks | Both capture directions, multiple parents, cycle refusal, atomic server capture, parent only/all completion and transactional editor diffs are implemented and covered at their function seams. |
| Attachments | Offline bytes survive SQLite restart, upload before task writes, retry with a stable upload id and remain cached. Actual upload/download and second client metadata are verified. The UI round also passes native picker/Save, cancelling a removal and cached open in the external editor. |
| Lifecycle | The real server implements three day archive and thirty day purge, checks on startup/hourly, publishes changes and detaches parent links. Exact boundary and tombstone tests pass with synthetic dates. |
| History and events | Local events/history upload with stable ids; other clients import them with an audit cursor. Live tests verify history and completion events on a second client. |
| Analytics | Mac charts consume completion events, so reopening does not erase a prior completion. Charts, heatmap and Words render in the UI round; full correctness/design acceptance remains separate. |
| Words | The shared ranked term engine, periods/scopes, forms, phrases, trends, weekly counts, aliases, include tags and hide/unhide rules are ported. Server isolation/rules and native live Words reads/settings pass. Mac caches unfiltered period/scope combinations. |
| Screen time storage | The ported activity store retains local spans/current checkpoints and splits days. Native and TypeScript block labels match a shared fixture. |
| Screen time HTTP | Whole day replacement, device isolation, classification, ranges, settings/icons and synthetic native upload/readback are verified. The later authorized UI round also records actual Mac activity and verifies upload/readback. Raw telemetry is not copied into source/reports. |
| Recording implementation | FocusTracker is ported into the Mac process, with off by default controls, local storage, upload scheduling and icon upload code. Recording and title/site options are restored off after testing. Final Accessibility still fails its runtime check despite the exact bundle being selected and enabled in System Settings; controlled OS scenarios remain open. |
| Native build | Updated Debug Mac source compiles. The command line function smoke test passes. Local build scripts are present; Developer ID release/notarization are not verified. |

## Earlier gaps resolved in source

1. Native/server metadata and offline timestamp fields now agree. Bootstrap capabilities
   protect the native outbox from servers that cannot preserve these fields.
2. TaskEditor Link/Unlink edits the draft. Save commits field and relationship changes
   in a transaction; Cancel performs no task mutation.
3. Tasks Calendar receives the recorded date filtered collection.
4. Dashboard figures apply the corresponding filter and offer Show all beyond 20 tasks.
5. Attachment queues, files, cache and server ownership checks replace metadata only handling.
6. Analytics uses synced completion events and Words uses the ranked term implementation.
7. The screen time placeholder is replaced with data functions and page wiring for
   Day/Week/Month, categories, timeline, charts, Apps/Windows/Sites and local insights.
8. Token management and local/preview/release build scripts now exist.
9. The UI round fixes missing Archive/list Picker tags, caches screen time ranges
   for outages and uses one main Window to prevent duplicate reopen windows.

These statements confirm implementation and the described function checks. They
are not a claim that the owner has accepted every UI interaction.

## Still open

1. Owner UI review, design fidelity and accessibility.
2. Physical global shortcut, status menu actions and actual OS login. Startup
   registration, close/reopen, offline relaunch and timer relaunch now have observed
   passes, but the system menu inspector timed out and injected global keys did
   not establish hotkey acceptance.
3. Controlled sleep/lock/wake/idle and exclusions, final build Accessibility,
   browser Automation and icon behavior. The owner authenticated the grant flow;
   the final process still reports Accessibility missing after exact bundle
   selection and restart. This remains an explicit failed/open check.
4. Extended offline runs, actual backup restoration across installed devices and daily use.
5. External AI daily reports/spending cap and Google Calendar integration. No external
   credentials were configured or network requests made for those features.
6. Developer ID signing, notarization, data transfer, production operations and release.
7. Remaining browser surfaces and the iPhone implementation listed in BTD.md.

## Verification receipts

The TypeScript suite passes 232 tests. The native local integration command passes
33 tests with the Keychain flag, including every HTTP case. The Mac build, its
function smoke test, TypeScript typecheck, web bundle and browser client HTTP smoke
check pass. Detailed output paths are in LOCAL-DEVELOPMENT.md.

The original two UI tests did not execute because their runners were killed before
connecting. That historical runner failure is not used as functional evidence.
The owner subsequently authorized a native Computer Use round. Its actual passes,
failures and cleanup are listed in MACOS-TEST-ROUND.md; they do not retroactively
turn the failed XCTest runners into passes.

Automated fixtures and task/file inputs are synthetic. Authorized recording also
captured actual activity and stayed enabled across an interruption until the
morning resumption; it is now off. Raw activity stays in local runtime storage.
No bkemo files, production services, commits, pushes or deployments were changed.
