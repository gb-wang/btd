<!-- Copied from the bkemo reference project. Paths describing shipping clients belong to bkemo until ported here. -->

# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

btd is native first: a SwiftUI Mac app and a SwiftUI iPhone app on one shared
package (`BtdKit`), caching the owner's tasks for offline viewing and
connecting to the authoritative server at `btd.gbwang.me`. The Mac is the main
device. The thin online browser management client lives in `web/`. Native implementation
lives in `app/BtdKit/`, `app/Mac/` and `app/iOS/`. BtdKit also exports the shared
`BtdUI` package product for task rows, stage rings, importance bars and screen styles. The rebuild
is tracked in [`BTD.md`](BTD.md), with source evidence in
[`IMPLEMENTATION.md`](IMPLEMENTATION.md). This document describes intended product
behavior; a listed capability is not an implementation or deployment claim. Existing
bkemo clients belong to the sibling reference checkout.

## Users

- **The owner, and only the owner.** btd is single-tenant: one person runs
  their own server and checks btd many times a day, mostly on the Mac (main
  window, menu bar, ⌃W capture) and on the iPhone. Jobs, in order:
  1. Know what to do next: what's overdue, due today, important, in progress.
  2. Get a task down in one line and sort it later.
  3. Move work along: triage on the matrix, push cards across the board, break
     work into subtasks.
  4. Track intentional work with a task-linked project timer.
  5. See where the day's screen time went, and how well tasks are getting done.

## Product Purpose

A personal control panel for **tasks** and **screen time**. Open it and the
state of things is visible at a glance: what's due, what's moving, how the day
is going. Success is that nothing due is missed, a new task takes one line,
and the dashboard can be read in five seconds.

## Name

**btd** stands for **b**acklog · **t**odo · **d**one, the stages every task
moves through. Always lowercase, in the UI, the icon and prose.

## Positioning

**One small dashboard instead of two apps.** A task manager and a screen-time
app, cut down to what one person actually uses and shown together on one
screen. It is not a notes app, a journal, a password manager or a knowledge
graph.

## Surfaces

| Surface | What it is |
| --- | --- |
| **Dashboard** | Figures (overdue, due today, doing, done this week, Mac screen time), the capture box, the ranked task feed (Feed · Doing · All · Done), the project timer and today's screen time. |
| **Tasks** | The all-data view. One switcher: **List** (Overdue / Today / Upcoming / No date), **Matrix** (Eisenhower 2×2), **Board** (Backlog · To do · Doing · Done), **Calendar**, **Archive** (Done · Deleted, searchable). Tag chips act as projects; a recorded-date filter shows what was written when (the old Stream). |
| **Calendar** | Month and Week (Mac) over tasks, read-only Google Calendar events, the morning brief's weather and each day's screen time and report score; the selected day beside it with its agenda, screen time and the full brief. See [calendar](CALENDAR.md). |
| **Screen time** | Day / Week / Month on the Mac's recording: a summary (figures and categories), the timeline of time blocks, one chart (hour by hour or recent days), one list (Apps · Windows · Sites). Insights open as a full report. |
| **Analytics** | About tasks only: created vs done, completion and on-time rates, time to done, overdue age, by tag and by quadrant, completion heatmap, Words. |
| **Menu bar (Mac)** | Control Q shows or hides the main window globally. One icon, no numbers. Clicking it opens today's screen time, the timer, the month and the coming days' events and tasks; btd keeps running there when the window closes, so recording continues. |
| **⌃W capture (Mac)** | A floating capture panel from anywhere, same grammar as the capture box. |

Removed in btd: Stream (now a Tasks filter), Trash (now Archive › Deleted),
the vault, iPhone Screen Time, the Obsidian plugin and its API, share-as-image
and public share links.

The native Dashboard feed always includes overdue, Doing and due today tasks,
then adds upcoming, important and older undated work. Priority scores are hidden
from the interface and persisted with each task id in the local database and
server snapshot. Unattended overdue work gradually loses priority; opening its
editor restores it without changing the task content, stage or importance. See
[dashboard feed rules](DASHBOARD-FEED.md).

## Capabilities and Constraints

- **A task is the only record.** Fields: title, notes (light markdown: bold,
  italic, strikethrough, inline code, links, bullets, code blocks), stage,
  importance, due date (with repeat), tags, attachments, recorded at and
  finished at (both to the second), archived at, and optionally a calendar
  event. Derived priority score, calculation time and last opening time sync
  with the task; they are separate from owner assigned importance.
- **Four stages.** Backlog, To do, Doing, Done (`[?]`, `[ ]`, `[/]`, `[x]`).
  Each row starts with one stage ring (dashed, empty, half-filled, filled);
  one click moves it forward, Done reopens to To do. New captures default to
  Backlog.
- **Task grammar** is shared by every client and must stay consistent:
  `due:today|fri|3d|9/27|…`, `every:` repeats, `!` / `!!` / `!!!` importance
  (standing alone or glued to a word), `#back` `#todo` `#doing` `#done` stage
  tags, `#tag` tags. Mac and browser capture recognize common English dates
  and show completed dates and importance as highlighted inline editing blocks.
  Backspace/Delete removes a whole block to replace it; empty capture keeps syntax
  examples in on-demand help. See [task-capture](CAPTURE.md).
- **Subtasks.** While writing a new task, `A -> B` makes the new task A a
  subtask of existing task B; `C <- D` makes the new task C the parent of
  existing task D. The new task is always on the left. After the arrow,
  autocomplete picks an existing task and the link is stored by id. A task may
  have any number of parents and subtasks; cycles are refused. A parent shows
  its progress ("2/5") and indents open subtasks in List. Marking a parent
  done asks before finishing its open subtasks.
- **Archive and delete.** Done tasks archive themselves 3 days after they are
  finished. Delete moves a task to Archive › Deleted for 30 days, then it is
  purged. Nothing else is ever silently removed.
- **Two priority layers, two colour families.** Urgency is automatic and warm:
  3 overdue (red), 2 due today (orange), 1 due within two days (yellow).
  Importance is chosen and cool: `!` light violet, `!!` violet, `!!!` purple,
  drawn as one, two or three bars. Lists sort by urgency, then importance. The
  matrix treats urgency ≥ 1 as urgent and importance ≥ 1 as important.
- **Server-centered, offline viewable.** Local caches keep tasks and reports
  readable without a connection; offline-first editing is not the product goal.
  The server is authoritative for task data, sync and project time. The project
  timer requires online commands, enforces one active timer across devices and
  ends disconnected sessions at their last confirmed heartbeat. Existing task
  clients still retain a durable edit outbox as compatibility behavior; that
  subsystem is not globally rewritten by the timer change. Conflicts merge
  field by field; competing edits to one field keep the newer value and retain
  the older one in history.
- **Tasks belong to projects; a project is a tag.** Promoting a tag makes it a
  project with a color, rules and an archive state; other tags stay labels
  (planned). An elapsed timer chooses an existing task or explicitly creates one
  through the shared capture grammar, then moves it to Doing. Starting the same task
  again that day continues its session. Sleep, lock and lid close pause the timer, and
  returning within 30 minutes resumes it. Stop saves first and asks whether to mark it
  Done. Sessions are edited by dragging on a timeline. Corrections never change
  automatic screen recordings. Project time combines timer, rule-matched
  and hand-assigned screen time, counting each minute once. See
  [project-timer](PROJECT-TIMER.md) and [projects](PROJECTS.md).
- **Screen time is the Mac's.** btd records the frontmost app and window on
  the Mac (in-process, while btd runs) and uploads whole days. The iPhone app
  shows the Mac's screen time; it does not record the phone. Raw recorder files
  are retained as captured. Local summaries and whole-day uploads use a shared
  projection clipped to the recording timezone's calendar day. Earlier-starting
  spans own overlapping time (source order breaks equal-start ties); later
  uncovered tails retain their own app/window/site metadata. Duplicate checkpoints
  therefore do not double-count elapsed time or block uploads. Invalid nonfinite
  timestamps fail upload encoding rather than being silently converted to time.
  Categories distinguish Utilities (Finder, system settings, file/disk tools,
  launchers and password managers) from genuinely unknown apps in Other; both
  are neutral, not focus or distraction time. Readest is Reading & research,
  ThinkRail is Code, and btd is Communication & planning. Shared rules generate
  the native classifier. Server day/overview reads refresh outdated derived
  summaries from unchanged source spans; offline remote snapshots retain their
  previous classification until a successful online refresh.
  Optional signals for project rules (page paths, the open Obsidian note, open
  documents and git remotes) each have their own switch, off by default. They keep only
  host and path, a file path or a remote, never a query, credentials or file contents.
  Idle stretches past the threshold are recorded apart from activity and never count
  toward screen-time totals; only project time reads them.
- Task analytics need history the task doesn't hold, so stage changes are
  recorded as task events. Native conflict history uploads complete task snapshots,
  including explicit nulls for absent nullable fields. Batches are bounded by
  encoded bytes and acknowledged only after success; stable event/history ids
  make retries safe. Whole-day/history JSON requests have a bounded 26 MiB budget
  across the HTTP application, Bun and proxy; ordinary JSON requests remain
  limited to 2,000,000 bytes.
- Browser capture retains uncertain request bodies and operation ids in memory
  after a lost reply or server failure. Retrying unchanged input replays that
  operation; successful captures and edited input start a new operation. This is
  not a durable browser offline queue.
- The AI features are the daily screen-time report, with its spending cap, and
  the morning brief, written by `claude -p` on the owner's subscription.
- Single-tenant. No multi-user provisioning, public signup or marketing site.
- Derived from Blinko under GPLv3; credit stays with upstream.

## Brand Commitments

- The name is **btd**, always lowercase.
- Voice: short and plain, written to one person. Labels over sentences:
  "Due today", "Doing", "Add a task". No greetings, no "What's on your mind?".
- It should feel like a **dashboard**: panels, numbers, status at a glance.
  Calm and dense, not decorative. Every panel answers a question and links to
  the place that acts on it.
- **Native, glass, calm.** The owner chose Apple's Liquid Glass over the
  earlier Linear-dark web look (2026-10-27): floating glass panels over a
  quiet, slowly drifting gradient, the stage rings and the two priority
  families unchanged. Native controls and SF Symbols; SN Pro for type.
- The icon is the three stage rings.

## Evidence on Hand

- The owner's real tasks and screen-time data live on their server; never copy
  them into mocks. Use the design lab's synthetic demo data
  (`out/macos/design-lab`) or local seed data. Never put a real-looking key or
  token in a mock: use `sk-demo-…` style placeholders.
- There are no testimonials, user counts or public metrics, and nothing like
  that should be invented.

## Product Principles

1. **Glanceable first.** The dashboard answers "what now?" without a click.
   Any new panel must earn its space with a number or a list that changes
   what the owner does next.
2. **Two things, done well.** Tasks and screen time. Supporting pieces
   (analytics, calendar, the timer) exist to serve those. Anything else is
   left out, not hidden behind a menu.
3. **One task, many views.** List, matrix, board, calendar, archive, project
   timer and analytics refer to the same tasks. A project is a promoted tag, not a
   second project manager: renaming it renames the tag everywhere.
4. **Server authority, cached views.** Reading cached data is instant and
   available offline. Intentional work sessions require server acknowledgement,
   so devices cannot independently create conflicting active timers.
5. **Nothing lost.** Offline edits and conflicts are kept and shown honestly,
   never dropped silently.

## Accessibility & Inclusion

No formal standard has been set. Existing commitments: the Mac app is
keyboard-driven (⌘N, ⌃W, ⌘F, ⌘K, Esc, `1`–`4` on a focused row). The board is
usable without drag: every card has a "Move to…" action. Glass falls back to
solid panels under Reduce Transparency, and the background holds still under
Reduce Motion.
