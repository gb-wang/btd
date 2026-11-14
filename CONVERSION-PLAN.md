# btd conversion plan: Plane-shaped tasks, screen time, one web UI

Revised November 10, 2026. Supersedes the first version of this plan from the same day.
Decision record: [ADR 0003](docs/adr/0003-plane-shaped-tasks.md).

## Goal

One app that holds both tasks and screen time. Plane has the task UI and work item rules
the owner wants, but it does not record screen time, and its hosted free plan has limits.
So btd copies Plane's work item model and UI and runs them on its own server, next to the
screen-time recorder, the project timer and the calendar.

1. Tasks work like Plane's work items: the same model, rules and UI.
2. Screen time and the timer sit beside them and attach to the same projects and items.
3. A small Swift recorder holds the macOS grants and never changes with the UI.
4. One React UI serves the browser, the Mac (in Tauri) and the iPhone (as a PWA).

## Decisions made

- **No Plane instance.** btd does not connect to Plane. The Plane mirror in the
  uncommitted working tree (`server/src/plane.ts`, ADR 0002) is replaced.
- **First version of the model:** states, priority, labels and sub-items. Cycles,
  modules, relations, assignees, estimates and intake come later or not at all.
- **The calendar stays.** Work items appear on it by target date, beside events and
  screen time.
- **iPhone is a PWA.** No Tauri or Xcode build for iOS.

## Where tasks and screen time meet

This is what Plane lacks and the reason btd exists.

| btd today | Plane-shaped btd |
| --- | --- |
| Project = promoted tag (`projects.tag`) | Plane project. Its identifier is the existing tag, so screen-time rules, periods and timer sessions keep working |
| Timer on a project, optionally a task | Timer on a project, optionally a work item (`BTD-12`) |
| Screen time attributed to a project | Unchanged. The work item's detail view shows its timer time and the project's screen time |
| Calendar shows events and tasks | Calendar shows events, work items by target date, and screen time |

Plane's own time tracking is a paid feature. btd's timer fills that place.

## The task core, copied from Plane

Taken from `apps/api/plane/db/models/{issue,state,label}.py` in `makeplane/plane`
(commit `618d0eb`, November 3, 2026). Plane's backend is Django, so the rules are
rewritten in TypeScript on Bun and SQLite.

### Tables

- **projects:** the existing table, plus a name and the last sequence number used.
- **states:** project, name, colour, group, sequence, default. Groups: `backlog`,
  `unstarted`, `started`, `completed`, `cancelled`. Plane's `triage` group is left out.
- **labels:** project, name, colour, sort order, optional parent. Names are unique in a
  project.
- **workItems:** project, sequence id, name, description, priority, state, parent,
  start date, target date, sort order, completed at, archived at, deleted at, created at,
  updated at.
- **workItemLabels:** item and label.
- **activity:** item, field, old value, new value, time. This is what the detail view
  shows as history.

### Rules

- A new project gets Plane's default states: Backlog (default), Todo, In Progress, Done,
  Cancelled.
- A new item without a state gets the project's default state, else its first state.
- Sequence ids count up per project and are never reused, even after a delete (Plane
  keeps a separate `IssueSequence` table for this).
- A new item's sort order is the largest in its state plus 10,000. The default is 65,535.
- Moving into a `completed` state sets `completed_at`. Moving to any other state clears
  it. Nothing else touches it.
- Priority is `urgent`, `high`, `medium`, `low` or `none`.
- A sub-item's parent is in the same project, and no item can be its own ancestor.
  These are btd's choices and need checking against Plane's API.
- Archive and delete are separate. Deleted items are soft-deleted.

### API

btd's own routes, using the field names of Plane's web type `TBaseIssue`
(`packages/types/src/issues/issue.ts`): `sequence_id`, `state_id`, `priority`,
`label_ids`, `parent_id`, `start_date`, `target_date`, `sort_order`, `completed_at`,
`archived_at`. This keeps the ported components close to their originals. Scopes stay
`tasks:read` and `tasks:write`.

## Target shape

| Part | What it is | Changes when |
| --- | --- | --- |
| **btd server** | Bun/SQLite: work items, projects, timer, screen time, calendar | With the model |
| **btd UI** | One React app on `@makeplane/propel`, at btd.gbwang.me, installable as a PWA | Every UI change |
| **btd Recorder** | Headless Swift Mac app, launched at login, holding Accessibility and Automation | Rarely |
| **Tauri Mac shell** | Loads the UI and adds the menu bar panel, ⌃Q and ⌃W, the capture window and launch at login | Rarely |
| **rakazo front** | In the server process: the owner's rakazo, framed by the Agents tab in btd's skin ([RAKAZO.md](docs/RAKAZO.md)) | When rakazo's theme surface changes |

### UI

- Use propel 0.9.9, pinned. It was tested here: it renders under React 19 and its
  tokens compile through Tailwind 4. It exports `StateGroupIcon`, the priority icons and
  1,068 CSS variables.
- Port these from `apps/web/components/issues/issue-layouts` and `packages/blocks`,
  replacing Plane's MobX stores with btd's API: list, kanban, quick add, the detail
  view (peek), and the state, priority, label and parent pickers.
- The calendar, screen time and the timer have no Plane equivalent. Build them from
  propel's parts so they match.
- `web/` is vanilla TypeScript built with `scripts/build-web.ts`. It moves to React.
- Add a manifest and a service worker so the iPhone can install it and read offline.
- Leave out propel's Plane logo files and brand icons (`PlaneAi` and similar).

### Recorder

- Its own `.app`, not a Tauri sidecar, with the current identifier `btd.gbwang.me` and
  certificate, so the existing grants should carry over. Untested.
- Uploads to `/api/v1/screen-time/days` and pauses the timer when the Mac sleeps or locks.
  Today that pause runs in the UI (`app/Mac/Sources/ShellView.swift:167`).
- Give it a narrow scope of its own. Reading `/api/v1/screen-time/settings` currently
  needs `settings:read`, which also lists tokens, and `tasks:write` would let it edit
  work items.
- Check website recording first. The installed app has the hardened runtime but no
  `com.apple.security.automation.apple-events` entitlement, which should block the
  Apple Events it sends.

## What is given up

- Liquid Glass, the native iOS tab bar and the native capture panel.
- The Lock Screen and Dynamic Island Live Activity. Web push is the closest substitute.
- Reliable pausing when the iPhone backgrounds. The server's 35-second lease pauses at
  the last heartbeat.
- The Mac and iOS UI tests, replaced by browser tests.

## Licence

btd is GPL-3.0-only. Plane and propel are AGPL-3.0-only. Ported Plane code keeps its
AGPL notice, and the combined app is effectively AGPL. That is fine for private use;
distributing it, or offering it to other people over a network, means offering the
source. Plane's name and logo stay out.

## Risks

- Porting Plane's layouts is the largest piece of work. They depend on MobX stores and
  Plane's internal packages, not only on propel.
- propel is pre-1.0 and its tokens are still changing.
- Grant carry-over to the recorder is untested until it is installed. The shell avoids
  remote IPC: it only dispatches DOM events into the page ([ADR 0004](docs/adr/0004-stable-recorder.md)).
- WKWebView keyboard and safe-area bugs on iOS 26–27 also affect PWAs.

## Order of work

0. **Done.** `main` fast-forwarded to v0.5.2, with the uncommitted work reapplied.
1. **Done.** Server: the work item core above, with tests on synthetic data
   ([work items](docs/WORK-ITEMS.md)). The Plane mirror is removed; the calendar, timer
   and project changes from the working tree are kept.
2. **Done.** Web: React on propel. Done: the shell, work items (list, board,
   quick add, detail panel with state, priority, label, date and parent pickers,
   sub-items and history), the calendar (month, week, day, small month, add row, day
   list, screen time and score per day), screen time (day, week and month; colour by
   category or project), and the manifest and service worker. The rest followed:
   the project timer (new on the web), sign-in, the dashboard, the day report and every
   settings page. No earlier view remains.
3. **Built.** Recorder: extracted from the Mac app as its own app
   ([ADR 0004](docs/adr/0004-stable-recorder.md)). Grant carry-over is unchecked until it
   is installed.
4. **Built.** Tauri Mac shell (`shell/`), launched locally against the synthetic server.
5. Retire the SwiftUI Mac and iOS apps and the widget extension.

## Still open

- Whether old btd tasks, or tasks already in Plane, are imported.
- Whether descriptions are rich text, as in Plane, or plain text.
- Whether moving an item to a `started` state should offer to start its timer.
- Whether to add web push for timer events on the iPhone.

## Sources

- [makeplane/plane](https://github.com/makeplane/plane)
- [@makeplane/propel on npm](https://www.npmjs.com/package/@makeplane/propel)
- [Tauri releases](https://github.com/tauri-apps/tauri/releases)
- [Tauri capabilities](https://v2.tauri.app/security/capabilities/)
- [Tauri plugins workspace](https://github.com/tauri-apps/plugins-workspace)
