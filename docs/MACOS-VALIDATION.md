# macOS validation

These reports preserve the October 28, 2026 local verification history. Test
counts and permission observations belong to the builds described in each
section. Current progress is tracked in [the roadmap](BTD.md), and later
production work is recorded in [production operations](PRODUCTION.md).

1. [Functionality evidence](#functionality-evidence)
2. [Local UI test round](#local-ui-test-round)

## Functionality evidence

Updated October 28, 2026 after implementing the local server and running actual
HTTP tests, followed by an owner authorized Mac UI round. This supersedes the
October 27 source only gap audit. Actual UI results, four fixes and remaining
OS checks are in [the local UI test round](#local-ui-test-round). Backend tests alone
are not UI or OS acceptance.

Current checklist: [BTD.md](BTD.md).
Commands, local credentials and limits: [local development](LOCAL-DEVELOPMENT.md).

### Functionality now verified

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

### Earlier gaps resolved in source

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

### Still open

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
7. Remaining browser surfaces and the iPhone implementation listed in [the roadmap](BTD.md).

### Verification receipts

The TypeScript suite passes 232 tests. The native local integration command passes
33 tests with the Keychain flag, including every HTTP case. The Mac build, its
function smoke test, TypeScript typecheck, web bundle and browser client HTTP smoke
check pass. Detailed output paths are in LOCAL-DEVELOPMENT.md.

The original two UI tests did not execute because their runners were killed before
connecting. That historical runner failure is not used as functional evidence.
The owner subsequently authorized a native Computer Use round. Its actual passes,
failures and cleanup are listed in [the local UI test round](MACOS-VALIDATION.md#local-ui-test-round); they do not retroactively
turn the failed XCTest runners into passes.

Automated fixtures and task/file inputs are synthetic. Authorized recording also
captured actual activity and stayed enabled across an interruption until the
morning resumption; it is now off. Raw activity stays in local runtime storage.
No bkemo files, production services, commits, pushes or deployments were changed.

## Local UI test round

October 28, 2026. The owner authorized UI testing and required macOS permissions.
Target: `me.gbwang.btd.local`, built from this btd project, against
`http://127.0.0.1:43983`. Task records and the attachment were synthetic.

This is an observed functional round, not full design acceptance or a release
certificate. Native UI actions used Computer Use. Backend and package checks
were run separately. The earlier failed XCTest runners are not counted as passes.

### Passed in the actual app

| Check | Observed result |
| --- | --- |
| Password sign in | Synthetic account connects to localhost and loads tasks. |
| Capture grammar | Title, importance, due date and tag render in the saved task. |
| Task editor | Edited title and Markdown notes survive reopening the editor. |
| Attachment picker and Save | The synthetic text file is selected through the native picker and its metadata survives Save. |
| Cancel attachment removal | Removing the file in the draft and cancelling leaves the saved attachment intact. |
| Offline attachment open | The cached file opens in the default external editor while the server is stopped. |
| Subtask capture | Arrow autocomplete selects the existing parent; its progress changes to 0/1. |
| Stages and parent completion | Backlog, To do, Doing and Done work. Finishing a parent asks about subtasks; Finish all completes both. |
| Daily repeat through UI | Completing a daily task produces one Done original and one To do successor due tomorrow. |
| Search | Searching the round's task titles reduces the actual task collection. |
| Matrix and Board | The filtered task renders in the expected quadrant/stage. Board Move to changes the saved stage. |
| Delete and restore | The child moves to Deleted and restores with its parent relationship intact, after the picker fix below. |
| History | The editor exposes the saved task history. |
| Calendar | Today's due task appears; Next month advances the month grid. |
| Analytics and Words | Task figures, charts, heatmap and ranked Words render from the local/server data. This does not verify every Words rule through the UI. |
| Floating capture | Cmd N opens the panel with input focused; Cmd Return submits and closes it. The server sees one task. |
| Offline quit and reopen | With the server stopped, a new task and an edited note survive quitting and reopening. The app reports saved offline edits and two queued writes. |
| Reconnection | Sync clears the queue. An independent HTTP read confirms the new task exactly once and the edited notes unchanged. |
| Pomodoro relaunch | The running timer resumes with elapsed time after quit/reopen. Reset restores the stopped 25 minute timer. |
| Startup registration | Launch at login enables and remains enabled when Settings is reopened; unregistering returns it to off. Actual OS login is not tested. |
| Screen activity functions | Recorded activity uploads and reads back into summary, categories, chart, blocks and lists. |
| Screen time controls | Week totals include the earlier synthetic fixture day. Windows and Sites select different list content after the picker fix. |
| Cached Week during outage | After loading Week online, stopping the server and refreshing preserves the displayed total and app list with an offline message. |
| Main window reopen | The final build uses a single `Window`; closing and reopening returns the `main` window instead of creating another WindowGroup instance. |

The independent HTTP assertions also verify that the restored child is not
deleted, its parent id is preserved and the parent's attachment metadata remains.

### Defects fixed and retested

1. Archive's static Done/Deleted Picker lacked String tags. The UI changed its
   segment highlight while filtering still used Done. Explicit tags restore the
   selection binding; Deleted now shows the task and Restore works.
2. Screen time's Apps/Windows/Sites Picker had the same missing tags. Explicit
   tags now select the corresponding content.
3. A failed range request discarded `overview`, making offline Week totals zero.
   Range responses now persist by date range, with per day cache/local activity
   fallback for uncached ranges. A repeat of the same real outage preserves Week.
4. `WindowGroup` allowed additional main windows on reopen. A single `Window`
   now owns `main`; the final build and actual close/reopen check pass.

### Not passed or not exercised

| Check | Truthful status |
| --- | --- |
| Physical global shortcut | Unverified. The injected global key attempts did not reliably exercise the Carbon handler. Cmd N panel capture passing is separate evidence. |
| Status menu actions | Unverified. The system menu inspector timed out. Source presence is not a UI pass. |
| Real OS login | Not exercised. Registration passed; the owner was not logged out of the Mac. |
| Sleep, lock, wake, idle threshold, exclusions | Not exercised as controlled physical OS scenarios. An interrupted recording is not acceptance evidence for these behaviors. |
| Final build Accessibility | Not passed. After owner Touch ID authentication, the exact final bundle was selected in the system picker and the app was restarted. System Settings shows btd on, but the running process still displays Allow Accessibility to record window titles. Do not count the toggle as a successful grant. |
| Final build browser Automation | Unverified for the final binary. Earlier activity contained a host, but there was no controlled browser permission/site round on the final binary. |
| Stable credentials across a rebuild | A rebuilt binary required signing in again. Sign in succeeded; same build offline relaunch passed. Stable Developer ID/Keychain identity remains a release gate. |
| Other UI coverage | Drag/drop, all keyboard routes, every Words action, minimum window layout, accessibility, materials and design fidelity remain open. Move to passing is not a drag/drop pass. |
| Extended operation | No controlled backup restore, data migration, multi day offline acceptance or production rollout. |

### Recording and cleanup

The owner explicitly authorized permissions and recording tests. Actual Mac
activity was recorded; it must not be described as synthetic activity. Recording
remained enabled across an interruption until the morning resumption. It was
then stopped, and window title and website host recording were restored to off.
Launch at login is off, the shortcut is back to Ctrl W and the timer is reset.

Activity data stays in the local test app/server storage. No raw activity titles,
hosts or spans are copied into this report or the source tree. The synthetic
tasks and attachment remain available for inspection. No bkemo source files,
production services, commits, pushes or deployments were changed.

### Reproducible receipts

1. `/tmp/btd-round-test/mac-build.log`: final local Debug build succeeds.
2. `/tmp/btd-round-test/native-integration.log`: 33 native tests pass, including
   all HTTP cases and the synthetic Keychain round trip.
3. `/tmp/btd-round-test/http-verification.log`: independent HTTP assertions for
   the actual UI round's synthetic tasks pass.
4. `/tmp/btd-local-all-tests.log`: earlier 232 TypeScript tests pass.
5. `/tmp/btd-round-test/mac-self-test.log`: final binary's synthetic function
   smoke check passes with recording disabled.

Computer Use observations for the UI checks are in this chat. No aggregate UI
test count is claimed.

### Permission refresh followup

The owner confirms Accessibility has remained enabled in System Settings. The
earlier unavailable banner describes what that binary reported, not a disabled
owner setting or proof that the owner failed to grant access.

The UI previously read a non-observable native getter, and browser denial caches
were retained for the process lifetime. The app now owns an observable permission
snapshot, rechecks it on activation/Settings open and offers Refresh permissions
with a check timestamp. Manual/activation refresh clears stale browser denial
caches for the next opt-in sample; normal checks never request permissions.

The synthetic permission regression script, local Mac build, 33 native tests and
function smoke check pass. Actual OS grant transition verification is still open.
During the live followup, a stack sample identified startup blocked in a Keychain
read after rebuilding. Automatic token reads now skip items requiring UI rather
than waiting for an authentication dialog. The old pending dialog must be closed
before the updated running app can be verified. This is separate from Accessibility.

### Additional local receipts and runtime observations

Current evidence:

1. /tmp/btd-local-all-tests.log
2. /tmp/btd-local-integration-final.log
3. /tmp/btd-local-mac-build.log
4. /tmp/btd-local-mac-self-test.log
5. /tmp/btd-web-live-check.log
6. /tmp/btd-round-test/mac-build.log
7. /tmp/btd-round-test/native-integration.log
8. /tmp/btd-round-test/http-verification.log
9. /tmp/btd-round-test/mac-self-test.log

The earlier UI runner failures are historical. The owner later authorized native
UI testing and permissions. Read [the Mac test round](MACOS-VALIDATION.md#local-ui-test-round) for
observed passes, four fixes and remaining checks. Task/file fixtures are synthetic;
the authorized recorder round also captured actual Mac activity. Recording and
title/site options are now off. Raw activity stays in local runtime storage.

The exact final local app was selected in Device Control and Data Access after
owner authentication and restarted. System Settings shows btd allowed, but the
running app still reports Accessibility unavailable when title recording is
temporarily enabled. This check remains open; it was not bypassed. A rebuilt ad
hoc binary also required sign in again, while unchanged build relaunch preserved
the session. Stable signing/permission identity needs separate verification.

No external AI request, Google Calendar connection or production migration was
performed during this test round.

### Permission followup receipts

Followup receipts: `/tmp/btd-permission-refresh-checks.log`,
`/tmp/btd-permission-refresh-build.log`, `/tmp/btd-permission-refresh-native.log`
and `/tmp/btd-permission-refresh-smoke.log`. A startup stack sample also found a
Keychain authentication wait after rebuilding. Automatic token reads now skip
items requiring authentication UI; explicit sign in remains available.
