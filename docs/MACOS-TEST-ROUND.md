# Mac local test round

October 28, 2026. The owner authorized UI testing and required macOS permissions.
Target: `me.gbwang.btd.local`, built from this btd project, against
`http://127.0.0.1:43983`. Task records and the attachment were synthetic.

This is an observed functional round, not full design acceptance or a release
certificate. Native UI actions used Computer Use. Backend and package checks
were run separately. The earlier failed XCTest runners are not counted as passes.

## Passed in the actual app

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

## Defects fixed and retested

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

## Not passed or not exercised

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

## Recording and cleanup

The owner explicitly authorized permissions and recording tests. Actual Mac
activity was recorded; it must not be described as synthetic activity. Recording
remained enabled across an interruption until the morning resumption. It was
then stopped, and window title and website host recording were restored to off.
Launch at login is off, the shortcut is back to Ctrl W and the timer is reset.

Activity data stays in the local test app/server storage. No raw activity titles,
hosts or spans are copied into this report or the source tree. The synthetic
tasks and attachment remain available for inspection. No bkemo source files,
production services, commits, pushes or deployments were changed.

## Reproducible receipts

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

## Permission refresh followup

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
