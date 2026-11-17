# btd roadmap

Status checked November 14, 2026. btd is a calendar with work items from self-hosted
Plane and detailed Mac screen time. Production runs an earlier release at
https://btd.gbwang.me; see [PRODUCTION.md](PRODUCTION.md). Run instructions are in
[local development](LOCAL-DEVELOPMENT.md), and evidence in
[implementation](IMPLEMENTATION.md).

Checked means implemented and verified at the stated scope. Source inspection, unit
checks, localhost HTTP tests, UI acceptance and production verification are separate.

## Notifications (November 17)

System notifications on the Mac and the iPhone, through the shell (`shell/src-tauri/src/notify.rs`).
Choices in Settings › General › Notifications, kept on the server for every device.

- [x] Work items close to due: at a chosen hour on the due day, the day before, or both (9:00 on
  the due day by default), scheduled with event reminders as one schedule
  ([work items](WORK-ITEMS.md#due-reminders)). Unit and route tests on synthetic data.
- [x] Rakazo's messages (since November 15, [RAKAZO.md](RAKAZO.md#notifications)), now with a
  switch to turn them off.
- [x] Why the Mac never notified: the shell was signed ad hoc as `btd_shell`, not as its bundle id,
  and macOS refuses such an app (`UNErrorDomain 1`) without asking. Reproduced with a probe app;
  `scripts/sign-shell.sh` now signs it as `me.gbwang.btd`, and the installer checks it. btd had
  never registered with the notification centre, so event reminders never showed either.
- [x] Settings › General › Notifications shows what the device allows, including a refusal.
- [ ] The re-signed shell installed, the system's prompt answered, then a rakazo message and a due
  reminder seen on the Mac, and each click opening its place.
- [ ] The same on the iPhone (signed by Xcode under its bundle id, so not affected by the above).
- [ ] Rakazo's messages while the iPhone app is suspended need push from the server.

## Agents: rakazo (November 14)

The Agents tab is the owner's self-hosted rakazo (`https://a.hax429.me`), framed through
btd's rakazo front in btd's Geist skin. It reuses rakazo's own UI, looks like btd, and must
stay compatible as the owner updates the instance about every two weeks. Requirements,
design, the update check and verification: [RAKAZO.md](RAKAZO.md). **The code is deployed
(November 14); rakazo is not yet set up on the server.**

- [x] Front (`server/src/rakazo/front.ts`): serves the instance's own app, links the skin
  into the app shell only, opens `frame-ancestors` to btd, and rewrites Origin, Referer,
  redirects and cookie domains. WebSockets are bridged. Tested against a synthetic
  instance, including a live WebSocket.
- [x] Skin (`server/src/rakazo/skin`): Geist on rakazo's theme tokens only, in both
  themes, with Geist fonts and an 8px radius. `scripts/rakazo-skin-check.ts` passes at the
  pinned v0.10.0 and at upstream main of November 14.
- [x] Tab (`web/src/ui/agents/RakazoTab.tsx`): frames the front, reopens at the last
  route, and notes a newer instance build. Without an address it points to Settings ›
  Agents. Settings › Agents shows the instance, its build and the skin's last check. Tested.
- [x] Against a.hax429.me, read-only, from a local btd: skinned shell, frame headers,
  assets, build id and status. A btd-origin page framed the sign-in page.
- [ ] Signing in, a chat and a computer screen through the front, against the real
  instance.
- [ ] The tab inside the Mac shell, whose navigation guard has not been checked with a
  cross-origin frame.
- [x] The rakazo address is set in Settings › Agents and applies without a restart. The
  front defaults to `agents.` under btd's domain, so only the instance's address is needed.
- [ ] Production: a proxied `agents.gbwang.me` DNS record, btd's certificate expanded to
  it, `scripts/deploy/rakazo-front.conf` in nginx, deploy, the address in Settings ›
  Agents, then a browser check. No firewall change.
- [x] Per-bot accent colour on the owner's messages, with bot replies unchanged: rakazo does
  this itself. Not yet checked in the skinned UI.
- [ ] File thumbnails: images show inline; PDF, video and text cards open a preview but have
  no thumbnail.
- [ ] Link thumbnails: none in rakazo's web chat.
- [ ] A filterable collection of every file and website the bots produce: rakazo's
  Artifacts page covers files by bot, search and date; websites and a type filter are
  missing. It needs a name other than "space", which rakazo uses for workspaces.
- [ ] Decide how to add the missing parts without breaking updates: contribute them to
  rakazo, or build a btd view over rakazo's API ([RAKAZO.md](RAKAZO.md#requests-from-before-the-switch-to-rakazo)).
- [ ] Decide what deeper integration with btd should mean, beyond the tab and the skin.
- [x] The Hermes connection removed (November 14): its proxy, settings, attachments, pages,
  scripts, nginx location and Markdown libraries. Only rakazo remains.
- [ ] Production data Hermes left: the saved connection and bot keys (`meta` row
  `config:agents`), the `agent_files` table and `data/agent-files`. Nothing reads them now;
  remove them by hand once you no longer want them, after a backup.

## Agents: Hermes bots (November 13, removed November 14)

The first Agents page talked to the owner's Hermes bots. The owner moved Agents to rakazo
and the Hermes connection was removed on November 14; its record is in
[implementation](IMPLEMENTATION.md#agents-hermes-bots-november-13).

## Plane-shaped work items (November 10)

Tasks are work items on btd's own server, shaped like Plane's, with screen time beside
them. Design: [work items](WORK-ITEMS.md), [ADR 0003](adr/0003-plane-shaped-tasks.md),
[conversion plan](../CONVERSION-PLAN.md). **Committed and pushed November 12; production
not checked since.**

- [x] Step 0: `main` fast-forwarded to v0.5.2, the uncommitted work reapplied on top.
- [x] Step 1: the work item store (states, priority, labels, sub-items, archive,
  history) and its routes. The Plane mirror and its settings are removed; the older
  `plane/items` routes serve the same store. Tests on synthetic data only.
- [x] Step 2, first part: React shell on propel; work items as list and board with
  quick add, drag between columns, and a detail panel (state, priority, labels, dates,
  parent, sub-items, history); manifest, icon and offline service worker. Checked in
  headless Chrome against a synthetic server, at desktop and phone widths.
- [x] Step 2, calendar: the default page; Month, Week and Day with items, events,
  weather, screen time and score; small month, add row and day list; ring and detail
  panel. Checked in headless Chrome against synthetic events and screen time.
- [x] Step 2, screen time: Day, Week and Month; figures, category bar, timeline with
  blocks, hour-by-hour or day-by-day chart, apps, windows and sites, time by project,
  insights; colour by category or project. Checked in headless Chrome against
  synthetic uploaded days and a synthetic project rule.
- [x] Step 2, the rest: the project timer (new on the web: start on a project, a work
  item or a note; pause, resume, stop, heartbeats while the tab owns it; asks whether
  the item is done), sign-in, the dashboard, the day report and all eight settings
  pages in React. The earlier views, their DOM helpers and their stylesheet are gone.
  Checked in headless Chrome against a synthetic server, at desktop and phone widths.
- [x] Step 3: the recorder as its own app ([ADR 0004](adr/0004-stable-recorder.md)):
  `app/Recorder`, bundle id `btd.gbwang.me`, settings read from the server, a `recorder`
  token scope. Built locally; its HTTP contract is tested against a synthetic server.
  Not yet installed, so grant carry-over is unchecked.
- [x] Step 4: Tauri Mac shell (`shell/`): the web UI in a window, menu bar item, ⌃Q,
  launch at login, lock and wake events for the timer. Built and launched locally
  against the synthetic server.
- [ ] Import of earlier tasks: still undecided.

## Plane and calendar (November 10, superseded)

btd became a calendar: tasks lived in self-hosted Plane, and on the Mac they sit among
the events. Design: [calendar](CALENDAR.md), [ADR 0002](adr/0002-tasks-in-plane.md).
The Plane connection below has since been replaced by work items.

Current checks: 167 TypeScript tests and typecheck pass; 131 BtdKit tests pass, and the
native HTTP suites pass against a local synthetic server; the Mac Debug build and its
self-test pass.

Server and web

- [x] Plane connection and mirror: v2, v1 and v1-issues; per-project switch; five minute
  refresh; signed webhook; write-through create and update. Synthetic Plane only.
- [x] btd's task store, routes, file attachments, Words and analytics routes removed.
  Old tables are left untouched in an existing database.
- [x] Timer runs on projects, with an optional work item or note. One-time migration
  keeps earlier sessions on their projects and titles.
- [x] Plane projects become btd projects, follow renames and can be tied by hand.
- [x] Per-day calendar API, day report counts and OpenAPI use Plane.
- [x] Web: Plane health, open items list, add box, inline due date, Settings › Plane.
  Tests and bundle build only; not opened in a browser.
- [x] ~~`web/mock.ts` still serves the old task routes~~: the mock is removed; the demo
  server is the preview.
- [x] ~~First connection to the owner's Plane~~: dropped with ADR 0003.

Recorder

- [x] Whole page addresses and focused control, from upload to server storage, each with
  a switch. Unit and server tests only. Firefox and Zen pages through Accessibility.
- [ ] Acceptance on the owner's Mac with real browsers and apps.
- [ ] **Show them.** The fields are recorded and uploaded, but no screen displays them
  yet. Activity details is the intended place.
- [ ] Each focus change starts a new span, so busy days hold far more spans. Watch the
  50,000 span and 26 MiB day limits, and merge if the timeline fragments.

Mac

- [x] Calendar is the main page: Day, Week, Month; work items in cells and the day list.
- [x] Fantastical-style left column: small month, add row, running day list, overdue
  under Today. Popover editor for title, due date, state and priority.
- [x] Task page, task window, capture panel, Dashboard, Analytics and Words removed. ⌘N
  and the global shortcut focus the add row.
- [x] Timer sheet, session editor, screen-time assign menus and Settings use projects and
  work items. Builds; self-test passes on demo data.
- [ ] **Look at it.** The layout has not been checked on screen: terminal capture lacks
  permission and an off-screen render drops the glass. Width and spacing against the
  reference are unconfirmed.
- [ ] Mac UI test target (`app/Mac/UITests`) and `test-macos-capture-editor.sh` still
  describe the old task UI.
- [ ] `test:macos-window` does not compile (`MenuBarPanelController` is not in its file
  list), and `deploy.sh` runs it, so deployment stops there until it is fixed.

iPhone

- [x] Calendar tab with work items among events, overdue under today, a work item sheet,
  add row, timer flow on projects, session pages and Settings. Dashboard, Tasks and
  Analytics tabs removed. The Simulator build passes and the demo launched and rendered.
- [ ] Physical iPhone, and a real server with Plane connected.
- [ ] `scripts/test-ios.ts` and `app/iOS/UITests` still describe the old task UI.

Release

- [ ] Deploy server and install clients together; see
  [the Plane cutover](PRODUCTION.md#plane-cutover).

## Still open

Acceptance that builds and synthetic tests cannot give:

- [ ] Timer on a real Mac: sleep, lid, lock, network return, and dragging in the session
  editor.
- [ ] Recorder on the owner's Mac: each switch on real apps, and an idle stretch under a
  timer. The final build's Accessibility and Automation grants working in the running app.
- [ ] macOS: login item, excluded apps, global shortcuts and the status menu by hand.
- [ ] Full UI acceptance: keyboard routes, VoiceOver, minimum window layout.
- [ ] Developer ID signing, notarization and release delivery.
- [ ] Physical iPhone: signing, installation, the Live Activity and daily use.

Last recorded as not done on the production server; check before relying on them:

- [ ] Google Calendar OAuth client and connection.
- [ ] Redar's token and routines for the screen report and the Daily Brief ([REDAR.md](REDAR.md#setting-it-up)).
  btd runs no AI itself since November 16, 2026.
