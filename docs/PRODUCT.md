# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

btd is native first: a SwiftUI Mac app and a SwiftUI iPhone app on one shared package
(`BtdKit`), connected to the owner's server at `btd.gbwang.me`. The Mac is the main
device and the only one that records. The thin browser client lives in `web/`. Native
code is in `app/BtdKit/`, `app/Mac/` and `app/iOS/`. btd is the owner's personal
workstation and the online database for all their work data. Its API and MCP
([MCP.md](MCP.md)) are the main interface: agents and other apps depend on it as context. This document describes intended behavior; a listed capability is
not an implementation or deployment claim. Status is in [`BTD.md`](BTD.md).

## Users

- **The owner, and only the owner.** btd is single-tenant: one person runs their own
  server and checks btd many times a day, mostly on the Mac. Jobs, in order:
  1. See the day: what is scheduled, what is due, what is overdue.
  2. Add, reschedule or finish a task without leaving the calendar.
  3. Track intentional work against a project with a timer.
  4. See exactly where screen time went: apps, windows, whole page addresses.
- **The owner's agents and apps.** Bots and other apps (for example gb-wang/isle) read
  and write btd through its API and MCP with scoped tokens, and use it as context.

## Product Purpose

**The owner's work database, with a calendar that holds the day.** btd is the one place
for the owner's work data: work items, the Google calendar cache and a read only copy of the
Gmail inbox (Mail, [MAIL.md](MAIL.md)), long term goals and notes (card 33: a note can become a task or a Gmail draft,
and each day's notes are served as a bundle for an end of day agent) today, saved links and memos later (planned, not built). Agents and apps read it as context through
the API and MCP; the calendar UI is one client among several. Events and work items
share one grid, as in Fantastical, with each day's screen time beside them. Success is that nothing due is missed, a task
can be handled where it appears, a day can be read in five seconds, and an agent gets the
same data through a stable contract.

## Name

**btd** stands for **b**acklog · **t**odo · **d**one. The name stays from when btd was a
task manager. Always lowercase, in the UI, the icon and prose.

## Positioning

**One work database instead of scattered apps.** btd holds the data and serves it; the
owner's agents do the thinking. Work items follow Plane's model on btd's own server, and
events come from Google into a cached copy. The calendar is where the day is seen and
worked through; the API and MCP are where agents and other apps connect. See
[ADR 0005](adr/0005-btd-is-the-data-layer.md).

## Surfaces

| Surface | What it is |
| --- | --- |
| **Calendar (Mac)** | The main window. Day, Week and Month grids with events and work items together. A left column holds a small month, a row to add a work item, then the selected day and the days after it. Overdue items wait under Today. See [calendar](CALENDAR.md). |
| **Screen time** | Day / Week / Month on the Mac's recording: summary, timeline, chart and lists (Apps · Windows · Sites), colored by category or project. |
| **Menu bar (Mac)** | Control Q shows or hides the main window. The icon opens today's screen time, the timer, the month and the coming days' events and work items. btd keeps running there when the window closes, so recording continues. |
| **iPhone** | A compact month with the selected day's events and work items, and screen time from the Mac. |
| **Web** | Opens on the Dashboard: the add row, the day's figures (each filters the feed in place) and a feed of work items ranked by what needs attention, ported from btd's earlier feed (`web/src/ui/dashboard/feed.ts`). A row says why it is there; its title opens the item beside the feed. Health is a status in its header and takes page space only when a part is unhappy. Also the calendar, Work items for managing properties, screen time, Agents and settings. |
| **API and MCP** | The REST API (`/api/v1`, described by its OpenAPI file) and the MCP server, with scoped tokens per agent or app. They are first class: other apps and bots depend on them, so routes, shapes and tools stay stable and are covered by tests. See [MCP.md](MCP.md). |

There is no task page or task window on the Mac. Removed from btd: its own task database
and offline edit queue, the capture grammar, List/Matrix/Board/Archive,
task analytics and Words.

## Capabilities and Constraints

- **A work item is the only kind of task.** It is shaped like Plane's: states, priority,
  labels and sub-items, kept on btd's own server. See [work items](WORK-ITEMS.md).
- **btd is the data layer.** Its API and MCP contracts stay stable: existing routes,
  response shapes and tools are added to, never broken. A new data kind ships with its
  API routes, scopes, MCP tools and tests together ([ADR 0005](adr/0005-btd-is-the-data-layer.md)).
- **Work items sit among events.** A ring row beside the day's events marks an item done.
  Clicking its title edits it in a popover, in place. Adding is one row, due on the
  selected day, in a chosen Plane project.
- **Two priority layers, two colour families.** Urgency is automatic and warm: 3 overdue
  (red), 2 due today (orange), 1 due within two days (yellow). Plane priority is chosen
  and cool, drawn as bars: urgent three, high two, medium one.
- **The server connects; apps do not.** Plane and Google credentials stay on the server.
  The calendar is readable offline from a cached copy. Writes need the server and are
  never queued; one that is refused is shown, and a typed draft is kept.
- **Timers run on projects.** A timer names a project and optionally one work item or a
  note. The server enforces one active timer across devices. Sleep, lock and lid close
  pause it, and returning within 30 minutes resumes it. Starting or stopping changes
  nothing in Plane; if the session named a work item, Stop asks whether it is done. See
  [project-timer](PROJECT-TIMER.md).
- **Projects collect time.** Each Plane project switched on gets a project, and others
  can be added by hand. Project time combines timer, rule-matched and hand-assigned
  screen time, counting each minute once. See [projects](PROJECTS.md).
- **Screen time is the Mac's, and specific.** btd records the frontmost app and window
  in-process and uploads whole days. The iPhone shows the Mac's screen time and does not
  record the phone. Spans are clipped to the recording timezone's calendar day; earlier
  spans own overlapping time, and duplicate checkpoints never double-count.
- **What the recorder keeps.** With its parent switches on, a span holds the window
  title, the document, the site, the **whole page address with its query and fragment**
  and the **focused control's role and name** from Accessibility (`text field: Search`).
  Credentials in an address are always removed, and a control's contents are never read,
  so typed text and passwords are not recorded. Whole addresses are uploaded to the
  owner's server; each detail has its own switch. btd takes no screenshots or video.
  Page paths, the open Obsidian note, open documents and git remotes have switches too,
  off by default. Idle stretches are recorded apart and count only toward project time.
- **Categories** distinguish Utilities from unknown apps in Other; both are neutral.
  Shared rules generate the native classifier.
- **AI.** btd runs none, and has no Agents tab, morning brief or published pages ([ADR 0006](adr/0006-no-rakazo.md)).
- Single-tenant. No multi-user provisioning, public signup or marketing site.
- Derived from Blinko under GPLv3; credit stays with upstream.

## Brand Commitments

- The name is **btd**, always lowercase.
- Voice: short and plain, written to one person. Labels over sentences:
  "Due today", "Doing", "Add a task". No greetings, no "What's on your mind?".
- It should feel like a **calendar you can act on**: dense, calm, status at a
  glance, and every row handled where it appears.
- **Geist, flat, calm.** Every surface follows Vercel's Geist design system
  in its dark theme (owner's decision, 2026-11-11, replacing the Liquid Glass
  direction of 2026-10-27): one flat page, a gray scale for hierarchy, colour
  only for meaning, Geist Sans and Geist Mono. The stage rings and the two
  priority families keep their meaning. See [DESIGN.md](DESIGN.md).
- The icon is the three stage rings.

## Evidence on Hand

- The owner's real tasks and screen-time data live on their server; never copy
  them into mocks. Use the design lab's synthetic demo data
  (`out/macos/design-lab`) or local seed data. Never put a real-looking key or
  token in a mock: use `sk-demo-…` style placeholders.
- There are no testimonials, user counts or public metrics, and nothing like
  that should be invented.

## Product Principles

1. **One grid.** Events and work items belong on the same days. A task that needs its
   own screen to be seen or changed is a design failure on the Mac.
2. **Store and serve.** btd holds the owner's work data and serves it to the UI, agents
   and apps alike. Google owns events; btd keeps a cached copy and adds time beside them.
3. **Glanceable first.** Any new element must earn its space with something that changes
   what the owner does next.
4. **Server authority, cached views.** Reading cached data is instant and available
   offline. Changes need the server's acknowledgement.
5. **Honest state.** A refused write, a stale mirror or a lost connection is shown, never
   hidden behind a success.
6. **Detail with a switch.** The recorder can be very specific because each detail can
   be turned off and stays on the owner's own server.
7. **Three panels at most.** Any screen shows at most three panels side by side:
   navigation, a list, and the thing being worked on. A fourth panel is not added; one of
   the others folds into another (owner's decision, 2026-11-14). The sidebar's shape is the
   owner's, not the page's: they drag its width or fold it to the icon rail, and every page,
   Agents included, keeps that shape (owner's decision, 2026-11-14). Popovers and menus float
   and do not count.

## Accessibility & Inclusion

No formal standard has been set. Existing commitments: the Mac app is
keyboard-driven (⌘N, ⌃W, ⌘F, ⌘K, Esc). Rings, rows and day cells have accessible labels
and actions. Colour is never the only
signal, text meets WCAG AA, and Reduce Motion and Increase Contrast are honoured
(see [DESIGN.md](DESIGN.md#accessibility)).
