# btd rebuild

Status checked October 28, 2026. The fresh project now has a running local server,
a native task core, Mac client source and a thin browser client. The Mac app is
also built and installed at /Applications/btd.app with a selectable server
address. The local functional milestone is verified at the scopes below.
The owner approved the production snapshot transfer and HTTPS deployment on
October 28, 2026. The server now runs at https://btd.gbwang.me with production
data, Git build comparison and automatic browser updates. See
[PRODUCTION.md](PRODUCTION.md) for recovery and release details.
Native distribution and full client acceptance remain open. An authorized Mac UI round
now has observed passes and fixes in
[the local UI test round](MACOS-VALIDATION.md#local-ui-test-round); full acceptance remains open.

Checked means implemented and verified at the stated scope. Source inspection,
local unit checks, actual localhost HTTP tests, UI acceptance and production
verification remain separate. Historical bkemo checklists are not current btd progress. The local reference
archive has been removed; source provenance remains in [REFERENCE.md](REFERENCE.md).

Current evidence: [macOS functionality](MACOS-VALIDATION.md).
Run instructions: [local development](LOCAL-DEVELOPMENT.md).

## Project timer follow-up (October 30)

- [x] Server-authoritative task sessions, single running/paused lease, heartbeat
  expiry at last confirmed contact, online-only commands and explicit recovery.
- [x] Native project timer controls replace active Pomodoro controls. Task capture,
  Doing/reopen, saved-stop completion, pause/resume, correction, reassignment,
  split/delete and old-history browsing are connected to the server.
- [x] Synthetic verification: 277 TypeScript tests, typecheck, native loopback suite
  (117 tests; optional host Keychain case skipped), final Mac/iOS builds and
  native executable function checks pass.
- [ ] Current targeted Mac timer UI acceptance: both follow-up attempts exposed no
  application window and failed. Earlier release UI evidence is separate.
- [ ] Live cross-device disconnect, idle/lock/sleep and physical iPhone acceptance.
- [ ] General task writes still retain their compatibility outbox; the new timer
  is server-authoritative, but this does not remove offline task edits globally.
- [ ] Broader Timing personal parity: activity-tree redesign, rules, integrations,
  mobile imports, additional AI and exports are not implemented by this timer work.

Authoritative behavior: [project-timer](PROJECT-TIMER.md). Current receipts and
scope are in [implementation evidence](IMPLEMENTATION.md).

## Projects and attribution (November 3)

Design: [projects](PROJECTS.md). Layout chosen from the synthetic Mac demo:
two-lane timeline and tabbed lists, with rules in Settings › Screen time.

- [x] Synthetic Mac demo of attribution, the two-lane timeline, tabbed lists, Activity
  details, drag-to-assign and the Settings rules preview (debug preview build only).
- [x] Promoted tags as projects: color, archive, primary project per task (server).
- [x] Server rules with date ranges, attribution precedence and union totals;
  shared TypeScript matching with a Swift fixture port; manual periods; `timer/log`
  for assigning a period to a task. Synthetic server, shared and Swift tests pass.
- [x] Data path for recorder signals: `page`, `repo` and `idle` on spans, cleaned on the
  server and by `ScreenLocation.clean`; idle stretches upload apart and only attribution
  reads them. Tested from upload to attribution, including over real HTTP.
- [x] Recorder signals behind their own switches (page paths, Obsidian note, open
  documents, git repo), an "Idle after" setting with a 15 minute default, and idle
  stretches recorded as idle spans (`ActivitySpanner`). Tested with generated vaults,
  repositories, editor state and the test process's own open files.
- [ ] Recorder acceptance on the owner's Mac: each switch on real apps (Safari or Zen,
  Obsidian, UPDF, VSCodium, Ghostty or Terminal) and an idle stretch under a timer.
- [x] Timer revision (server and Mac): a lapsed lease or restart pauses as away at the last
  heartbeat; 8 hour pause limit; one session per task per local day; lock pauses
  and wake/unlock resumes within 30 minutes; 15 minute idle default; timeline
  session editor. Synthetic server tests (27 timer) and BtdKit controller tests
  (43 timer) pass and the preview builds.
- [x] Deploy the server before installing these clients: an older server rejects the
  new `timeZone` start field and the `away` pause reason as unknown keys.
- [ ] Timer acceptance on a real Mac: actual sleep, lid, lock and network return,
  and dragging in the session editor (the synthetic check could not focus the sheet).
- [x] iOS: backgrounding pauses as away and returning resumes within 30 minutes; the form
  editor blocks overlaps with other sessions; timer copy describes pausing.
- [x] iOS Lock Screen and Dynamic Island Live Activity (`btdTimerWidget` extension):
  task, ticking or paused total, and Resume/Stop links that open btd. Checked in the
  iOS 27 simulator against a local synthetic server: background pause, Lock Screen
  display, Resume, Stop with the completion question, and same-day continuation.
- [ ] Acceptance on a physical iPhone (signing the extension with the owner's team).
- [x] Mac Screen time (Color by Project, summary with Unassigned filter, hour chart,
  tabs, two-lane timeline, Assign menu), Activity details and Settings › Screen time
  projects and rules on real data, through `ProjectsModel`; the debug demo is removed.
- [x] Web Settings rules; Tasks chips, Analytics and AI report by project; iOS
  read-only rules; rule suggestions; renaming a project with its tags.

## T0: shared contract

- [x] Task schema, stages, lifecycle helpers, arrows, cycle rules, classifier and fixtures.
- [x] Shared task and repeat fixtures run in Swift.
- [x] Metadata and original offline timestamps are accepted by the active server.
- [x] Native JSON timestamps do not drift across repeated encoding.
- [x] Server repeat completion creates one successor; native queued successors use
  repeatHandled to avoid duplication. Retry dedupe is tested.
- [x] Common English capture dates on Mac/browser, inline atomic date/importance
  blocks, quiet empty syntax help and reduced-motion-aware recognition feedback.
  Synthetic grammar and editing checks do not close full native UI acceptance.
- [ ] Finish browser/native natural language recurrence parity. Both accept explicit
  `every:` grammar; English recurrence inference remains broader in the browser.

## T1: active server

- [x] Fresh Bun/SQLite runtime in server/, loopback binding and persistent database.
  This is an intentional local schema, not the archived Prisma implementation.
- [x] Password login, hashed expiring bearer sessions, logout, token creation/revocation
  and scoped authorization. Account isolation and denied writes are tested.
- [x] Task create/update/delete/restore, metadata, conditional revisions and operation
  dedupe. A reused operation id with different input is rejected.
- [x] Atomic capture plus parent/child links, cycle refusal and relationship changes.
- [x] Bootstrap, paged changes, purge tombstones, persistent dataset epoch and SSE.
- [x] Done archive after three days and Deleted purge after thirty days, checked on
  startup and hourly. Boundary tests exercise the actual lifecycle implementation.
- [x] Account scoped file storage, idempotent uploads and authenticated downloads.
- [x] Task events/history synchronization and ranked Words with per owner rules.
- [x] Screen time day uploads, replacement semantics, day/range readback, devices,
  icons, settings, categories, time blocks, windows and deterministic insights.
- [x] Authorized production service, HTTPS/Nginx, private data permissions,
  consistent daily backups and verified restore of the transferred snapshot.
  Legacy writer retirement and long term operational acceptance remain open.
- [x] Day report on Mac, iPhone and web: score, persona, headline, activity curve,
  figures, periods, notes for tomorrow and an 11 badge catalog. The server computes it
  (`shared/lib/screenReport.ts`); BtdKit's Swift port matches a shared fixture and
  serves offline. Badges are derived per day, not stored. See docs/AI-REPORT.md.
- [x] Daily AI prose with `claude-haiku-5-5`: written after 4 am for each finished day,
  Rewrite (three a day), usage ledger and a $2 monthly cap reserved before each call.
  Imported bkemo reports render with their own words, score and badges. Tested with a
  fake writer only.
- [ ] Production AI reports: the owner saves an Anthropic or OpenRouter key in web Settings.
  Without a key the server serves computed reports and makes no API calls.
- [x] Accounts and API: web registration while no account exists; passwords sign
  in only from the web; named access tokens with scopes and 30 day, 90 day, 1 year
  or no expiry; Mac and iPhone sign in with a token only. `/api/openapi.json`
  documents every route (a test fails when one is missing) and web Settings shows
  it as API Docs. Signing uses the GUANBO WANG team (`GZP9CK39AY`).

## T2: BtdKit

- [x] Swift model/grammar, SQLite snapshots, task queries, tags, links and durable outbox.
- [x] Offline capture/restart, coalescing, lost responses, conflict merge, retained losers,
  in flight edits, paging, epoch recovery and explicit missing task recovery.
- [x] Actual local HTTP bootstrap/writes/changes/SSE, password login and unauthorized replies.
- [x] Two clients merge independent fields and share events/history while preserving
  original offline capture and finish timestamps.
- [x] Synthetic Keychain save/read/remove round trip, with the temporary entry removed.
- [x] Offline attachment bytes persist in SQLite, upload before task metadata and
  retain stable upload identity. Downloads are cached for later offline reads.
- [x] Parent editor drafts commit fields and relationship diffs in one transaction;
  invalid links roll back field edits and concurrent parent additions survive.
- [x] Shared screen classification tables and native block grouping; native block
  labels match a TypeScript generated fixture. Day storage and range totals are tested.
- [ ] Actual backup restoration across installed devices and long running daily use.

## T3: Mac functions and UI acceptance

Active native paths are app/BtdKit/, app/Mac/ and app/iOS/. The earlier apple/ duplicates remain removed.

- [x] Local Debug build and existing command line function smoke test.
- [x] Capture, stage transitions, parent choices, repeats, search/tag filtering and timer
  core are verified locally, including the earlier 27 executable function checks.
- [x] Dashboard figures apply filters and the task panel has a Show all action.
- [x] Dashboard ranked feed guarantees overdue, Doing and due today work, adds
  upcoming/important/undated recommendations. Hidden scores and last opening
  times persist per task and sync to the server. Unattended overdue scores decay,
  and opening an editor restores them across native clients. Synthetic policy and native UI checks
  pass; see DASHBOARD-FEED.md.
- [x] Tasks Calendar consumes the recorded date filtered task collection.
- [x] Parent Link/Unlink remain in the editor draft until Save; Cancel does not mutate tasks.
- [x] Attachment add/remove, queued upload, cached read/open code is connected to the editor.
- [x] Task analytics reads synced completion events, retaining earlier completions
  when tasks reopen. Words has period/scope switches, trends, weekly bars, phrases,
  include tags, hide/unhide, merge rules and an offline cache of unfiltered combinations.
- [x] In process Mac recorder source is ported and wired. Recording is off by default;
  title and website recording require the owner's opt in and OS permissions.
- [x] Screen time controls and data wiring: Day/Week/Month, summary/categories,
  timeline, charts, Apps/Windows/Sites, local offline fallback and derived insights.
- [x] Account token controls, screen recording controls and local build scripts exist.
- [x] Actual local UI round: password sign in, capture/edit, subtask selection,
  parent completion, stage changes, search, Board Move to, delete/restore, history,
  attachment picker/Save/Cancel and cached external file open.
- [x] Actual server outage: capture and edit, quit/reopen with queued changes,
  reconnect, clear queue and independently verify one capture plus preserved notes.
- [x] Actual timer quit/reopen, startup register/unregister and floating Cmd N capture.
- [x] Actual daily repeat completion: one Done original and one To do successor
  due tomorrow, independently verified through HTTP without duplication.
- [x] Permission state is observable and refreshes when Settings opens, when the
  app becomes active, during normal recorder checks and through Refresh permissions.
  A synthetic regression script verifies grant/revocation and UI invalidation.
  Live verification of this followup is tracked in [the local UI test round](MACOS-VALIDATION.md#local-ui-test-round).
- [x] Fix and retest Archive and screen time segmented selection bindings, cached
  Week totals during an outage and single main window close/reopen.
- [x] Actual recorder upload/readback and screen time lists/charts are observed.
  Recording and title/site options are restored off. This included authorized real
  activity, not just synthetic spans; see the round's recording note.
- [x] Installed app at /Applications/btd.app with a selectable server address.
  `--url` and a baked default name the server; the scheme is inferred and plain
  HTTP to a remote host is refused. The install keeps the bundle id
  me.gbwang.btd.local and an Apple Development signature, so the recorder's
  grants, settings and recorded activity survive a reinstall. Verified by the
  synthetic recorder safety check and by an installed build resolving a real
  loopback server. The signature change means the owner must give one fresh
  Accessibility grant; that live grant is still open below.
- [x] Production build and install default to Release, with bundle identifier
  btd.gbwang.me, displayed app name btd and https://btd.gbwang.me pinned as the server.
  Production refuses demo/debug launch switches and development hosts. The
  `scripts/deploy.sh` validates, commits with the gb-wang identity, pushes through
  gh authentication, deploys the same revision with SSH and installs the Mac
  app. Recorder storage/device identity are retained; any prior session is
  carried over only if it already names production. The earlier local identity
  above is historical. Fresh OS privacy grants belong to the new identity.
- [ ] Complete remaining UI acceptance: drag/drop, full keyboard routes, every Words
  action, design fidelity, accessibility, materials and minimum window layout.
- [ ] Verify physical global shortcut and status menu actions. Automation did not
  establish these; the system menu inspector timed out.
- [ ] Verify actual OS login, controlled sleep/lock/wake/idle and excluded apps,
  final build Accessibility/Automation grants and icon behavior. Registration and
  earlier title/host observations do not close these acceptance checks.
  The earlier build reported Accessibility unavailable despite the owner's enabled
  grant. That was a runtime observation, not evidence the owner disabled permission.
  The observable refresh fix still needs final live verification.
  The installed build changed signature from ad hoc to the Apple Development
  certificate, so macOS needs one fresh Accessibility grant for it. That grant is
  not yet observed working in the running app.
- [ ] Verify Developer ID signing/notarization and release delivery separately.
  Local builds and script presence do not satisfy this gate.

## T4: browser and iPhone

- [x] Browser task client builds and passes its local module tests.
- [x] Browser HTTP smoke check against the real localhost server: login, tags,
  atomic capture, update, health, delete, restore and logout.
- [x] Browser navigation/loading/conflict fixes from the earlier audit remain in place.
- [x] Browser capture uses atomic server links and accepts a server repeat successor.
- [x] Web/server Git revision and build display, uncached assets and metadata,
  automatic update detection, draft/write protection and reload loop guard.
  Desktop/mobile synthetic browser checks pass with no console/runtime errors.
- [ ] Complete browser Calendar, Archive/restore UI, task editor, attachments, search,
  recorded date filter, analytics/Words, Pomodoro and advanced Board/Matrix behavior.
- [ ] Complete browser merge/retry UX, live session expiry, two factor login and SSE/polling.
- [x] Implement the native iPhone/iPad app in app/iOS/, reusing BtdKit and BtdUI.
  Capture/editor, feed, task layouts, calendar, Mac activity reader, analytics,
  Words, timer, account and token settings are connected to the local store.
- [ ] Complete physical iPhone signing, installation and daily use acceptance.
- [ ] Implement iPhone widgets and share extension.

## T5: data transfer and production cutover

- [x] Approved exact classification report from the supplied encrypted export:
  34 tasks retained and 130 other notes omitted from active btd.
- [x] Encrypted export and recovery key copied to protected production storage,
  all manifest checksums verified, imported values independently compared and
  a restored SQLite backup verified. This export contained zero vault entries.
- [ ] Empty legacy client outboxes and accepted native/browser readiness.
- [x] Explicit authorization for production connection, conversion, deployment,
  export folder deletion, private GitHub repository creation and v0.1.0 publication.

## T6 and T7: retirement and Google Calendar

- [ ] Retire old clients after owner acceptance and a recovery checkpoint.
- [ ] Remove legacy compatibility and complete infrastructure rename.
- [x] Google Calendar events (read only, server OAuth) in Month, Week and the day
  inspector on Mac, and the compact month on iPhone. Synthetic tests only; the
  owner's Google OAuth client and production connection are not set up yet.
- [x] Morning brief ported from the daily service into the server, with archive
  import and the health endpoint. Not deployed; the daily service still runs.
- [ ] Task links to calendar events.

## Validation

October 28, 2026. Automated suites and task/file fixtures use synthetic data;
the later authorized recorder round also captured actual Mac activity:

1. 232 TypeScript tests pass across shared, browser and active server modules.
2. 43 native tests pass when test:local runs with BTD_TEST_KEYCHAIN=1. The local
   HTTP suite runs against its own fresh SQLite server; no HTTP cases are skipped.
3. TypeScript typecheck and browser production bundle pass.
4. Updated Mac Debug build and command line function smoke test pass.
5. Browser client HTTP smoke check passes without opening or testing the UI.
6. Authorized Mac UI checks and four fixes are recorded in [the local UI test round](MACOS-VALIDATION.md#local-ui-test-round).
7. The installed /Applications/btd.app is signed with the Apple Development
   certificate under bundle id me.gbwang.btd.local. It resolves a loopback and a
   remote server address from --url and from its baked default, and refuses plain
   HTTP to a remote host. The recorder safety check and the permission check
   pass. The recorded activity on disk was byte identical across three installs,
   and the recording settings and device id were unchanged.

See docs/LOCAL-DEVELOPMENT.md for exact commands and evidence paths. Real activity
stays in local runtime storage; raw telemetry is not copied into the report/source.
Those earlier local checks did not use production data. The later authorized
production transfer and deployment are recorded in docs/PRODUCTION.md.
The current synthetic TypeScript suite has 240 passing tests; typecheck and the
clean Git browser build pass on the production ARM64 host as well.
