---
id: projects
type: module-design
status: planned
title: Projects, screen-time attribution and timer revision
tags: [projects, tags, screen-time, timer, rules]
---

Decided with the owner on November 3, 2026. The timer revision below is
implemented on the server and Mac (see [project-timer](PROJECT-TIMER.md)).
Projects, rules and attribution exist only in the synthetic Mac demo so far
(see [Demo](#demo)). Where this design and
[project-timer](PROJECT-TIMER.md) or [product](PRODUCT.md) disagree, this
document describes the intended behavior and those documents describe what
ships today.

## Responsibility

Time tracking should need as little effort as possible. The owner groups work into
projects, gives tasks to projects, and btd sends screen time to the right
project or task semi-automatically, using rules that the owner can switch on and off.

## Projects

A project is a **promoted tag**. Promoting a tag gives it a color, rules and
an archived state. Other tags (`#Daily`, `#lights`) stay plain labels with no
time attribution. Renaming a project renames the tag on every task. There is
no project entity apart from the tag: the project record is keyed by
the tag name and only holds that metadata.

A task carrying several project tags gives its time to one primary project,
its first project tag by default, changeable per task. Archiving a project at
term end gives every one of its rules an end date. Its history stays
attributed and it leaves the pickers. "Copy rules" lets a new project (for example
next term's course) reuse the same matchers.

## Attribution

Each second of screen time belongs to **at most one** project, so project
totals add up to recorded time. Precedence, first match wins:

1. **Manual period.** A timeline range or list row assigned by hand. It can
   target a project or a task. Assigning to a task creates a stopped work
   session on that task, subject to the timer's no-overlap rule.
2. **Running timer.** Time during a timer session goes to that session's task
   and project, overriding project rules. Social & entertainment time is
   left out and flagged, so the owner can add it if it really was work.
3. **Most specific enabled rule.** Specificity is file path, then git repo, then
   site (host or host + path), then title contains, then app. Equal rules go to the
   newest.
4. **Unassigned.** There is no inference from neighboring spans and no automatic
   AI assignment. Unassigned time is still shown by category.

Project and task time is the **union** of timer intervals, manual periods
and rule-matched screen spans, counted once on the clock. Leisure during a
timer is excluded. This replaces the rule that timer time and screen time are
never combined.

Category stays a separate dimension. Every span still has a category, and
project attribution never changes it.

## Rules

A rule maps one matcher to one project: app, title contains, site (host
suffix, or host + path prefix such as `github.com/org/`), git repo prefix, or
file path prefix (including an Obsidian note folder). Patterns are plain
prefixes or substrings, case-insensitive, with no regex.

Rules have date ranges. A new rule starts today or backfills a chosen number
of past days. Turning a rule off sets its end date instead of deleting it, so
past attribution survives; reusing a matcher next term means a second rule
with a later start. A rule may be marked **counts while idle** (for example a
homework site the owner reads while working on an iPad).

Rules are stored per account on the server, which attributes when reading,
from raw spans. Matching lives in `shared/lib` with a Swift port checked
against the same fixture, like the screen report, so offline Mac views agree.
Rules are edited in **Settings › Screen time** on the Mac and in the browser.
iOS shows them read-only.

**Suggestions.** Repeated manual assignments of the same matcher propose a
rule ("You put 3 'Problem set' PDFs into #calc by hand. Make it a
rule?"). One click creates it prefilled. Suggestions never apply themselves.

## Recorder

Each new signal has its own privacy switch in Settings › Screen time, off by
default like titles and sites today:

- **Page paths.** Host and path, never the query or fragment.
- **Obsidian note.** The active note's vault-relative path, read from
  `<vault>/.obsidian/workspace.json` when the window title changes. Local
  only, no plugin.
- **Open documents.** Apps that report only a title (UPDF reports no
  `AXDocument`) are resolved to a file path from the process's open files or
  Spotlight.
- **Git repo.** For editors and terminals, the open file or folder is mapped
  to its git remote, so one `github.com/org/` rule covers the browser and the
  editor.

The idle threshold default moves from 5 to 15 minutes.

## Idle, sleep and away

Sleep, screen lock and lid close are **away**: they pause the timer and are
never counted. Idle time (awake, no input) is **kept** while a timer runs, or when
the active window matches a "counts while idle" rule. It is recorded as
passive. Other idle time past the threshold is not counted. On return from
idle with a timer running, the existing keep/exclude question remains.

## Timer revision

- **Sleep pauses, wake resumes.** Lid close or sleep pauses the same session.
  Waking within 30 minutes resumes it silently, and the gap becomes a break.
  After longer, it stays paused and the menu bar offers Resume. A session
  paused for 8 hours stops. The server's 35-second lease expiry pauses at the last
  heartbeat instead of stopping.
- **One session per task per day.** Starting a task again on the same day
  continues that day's session as a new interval.
- **Edit on the timeline.** Work intervals are bars in the project lane of the
  day timeline. Drag edges to adjust, drag across empty time to add, and click to
  delete or reassign. This replaces the start/end/interval form.
- **iOS.** Backgrounding behaves like Mac sleep, with a Lock Screen Live Activity
  to resume or pause.

Server authority, online-only commands, revisions and operation dedupe from
[project-timer](PROJECT-TIMER.md) are unchanged.

## Mac presentation

Chosen from the demo: **two-lane timeline** and **tabbed lists**.

- A **Color by Category | Project** switch recolors the summary, chart and lists.
  In Project mode, unassigned time is split by category and drawn hatched.
- **Timeline:** a narrow project lane (what the time was for) beside the
  activity lane (what was recorded, colored by category). Timer and manual work
  are drawn in the project lane, which is where the owner edits. Dragging across the day assigns a range.
  Clicking a block opens Activity details. Hovering shows the reason for that moment.
- **Lists:** Projects (or Categories) · Apps · Windows · Sites tabs. Picking a
  project filters the other tabs, the chart and the timeline. Each row shows
  its project split and an Assign menu: this period, add to a task, or always
  (a new rule prefilled with the most specific matcher).
- **Activity details** groups rows by project. Each row shows its reason
  ("Site webwork… → #calc", "Timer · Problem set 7", "Leisure during a timer") and an Assign menu.
- **Provenance:** solid fill for timer or manual, a lighter tint for a rule, hatched for
  unassigned, a dashed outline for idle time that is not counted, and marks for idle-kept
  time and for leisure during a timer.

Project time also appears on Tasks tag chips (this week's time), in Analytics
(per project and task) and in the AI daily report.

## Demo

`app/Mac/Sources/ProjectsDemo.swift` (debug builds only) prototypes this design
on a synthetic day, with an in-memory attribution engine following the precedence above.
In the preview build, open Screen time › Projects demo, or launch with
`--page=screen-time --projects-demo`. The rule list and the planned recorder switches are
in Settings › Screen time in demo mode. Nothing is saved, and no recordings,
caches or vault files are read.

## Verification boundary

The demo shows layout and interaction only. Each implementation step needs synthetic
server tests (attribution precedence, date ranges, union totals, account
isolation), shared TypeScript/Swift fixture parity, recorder signal tests with
generated files, and native timer lifecycle checks. Real sleep, lid and
backgrounding behavior needs device acceptance apart from builds.
