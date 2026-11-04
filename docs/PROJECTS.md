---
id: projects
type: module-design
status: draft
title: Projects, screen-time attribution and timer revision
tags: [projects, tags, screen-time, timer, rules]
---

Decided with the owner on November 3, 2026. The timer revision below is
implemented on the server, Mac and iPhone (see [project-timer](PROJECT-TIMER.md)).
Projects, rules, manual periods and attribution are implemented on the server
with a shared engine and its Swift port (see [Server and engine](#server-and-engine)),
and on the Mac's Screen time page and Settings (see [Mac presentation](#mac-presentation)).
The recorder collects the optional signals and records idle stretches (see
[Recorder](#recorder)). The web, the iPhone, analytics, tag chips, the AI report,
renaming and rule suggestions are built too (see [Everywhere else](#everywhere-else)). Where this design and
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
`suggestRules` (shared) reads 60 days of hand-assigned periods. A matcher is proposed
for a project once three separate periods put at least a minute of it there. Idle time,
cleared periods and archived projects are skipped, and so is time a rule already sends
to that project. The matcher is the span's `proposedRule`. A file directly in Downloads,
Desktop or Documents proposes its title stem ("Problem Set 7.pdf" is "Problem Set")
rather than the whole folder. An accepted rule starts on the day of the earliest of
those periods. "Not now" is stored per account and never proposed again. BtdKit's
`ProjectsModel.proposedRule` and `titleStem` read the same cases
(`project-proposals.json`).

## Server and engine

`shared/lib/projects.ts` holds matching and attribution. `ProjectAttribution` in
BtdKit is its Swift port, and both read
`app/BtdKit/Tests/BtdKitTests/Fixtures/projects.json`. Within the site kind,
a host with a path ranks above a bare host, so the full order is file path ›
git repo › site with path › site › title › app. Ties go to the newest rule.
Patterns are case-insensitive. A scheme, `www.` and any query are ignored for sites
and repos. An app rule matches the bundle id or the app name exactly.

The server (`server/src/projects.ts`) stores projects by lowercased tag, rules with
date ranges, periods assigned by hand, and per-task project choices. All of them are
under `/api/v1/btd/projects`; the API docs list each route. Write routes return the
whole project list. A client may pass its own id when it creates a rule or a period,
so retries are not duplicated. Archiving takes the local day: rules end on that day,
and rules that would start later are deleted. Demoting deletes the project's rules,
but its tag stays on tasks as a plain label. Periods are at most two days long and
cannot end in the future.

`GET /api/v1/btd/projects/day` returns the day's spans, its periods, attributed
pieces and totals. Each piece points at a span by index, names its project, task,
session, rule or period and source, and carries a flag for leisure or idle time.
A day with no recording needs `timeZone`, so timer and manual time still count.
`/totals` adds up a range of up to 92 days. Both routes also need `screentime:read`.

`GET /api/v1/btd/projects/periods?from=&to=` lists the periods overlapping a range
of Unix seconds. A rule may end the day before it starts; that empty range is how
a rule created today is turned off.

Assigning a period to a task goes through `POST /api/v1/btd/timer/log`, which records a
stopped session under the timer's no-overlap rule. Manual periods therefore target
projects only. A timer session's project is resolved when the day is read: the task's
choice, or else its first project tag.

Leisure during a timer counts as unassigned screen time and is also reported under
`leftOut.leisure`. Idle time that nothing keeps is in no total, and is reported under
`leftOut.idle`. Timer time on a task with no project counts in `total` and in that
task's total, but under no project or category.

`POST /projects/rename` renames a project and its tag on every task, rule, task choice
and period. Each task change is an ordinary update, so devices sync it; renaming onto an
existing plain tag merges the two. `GET /projects/suggestions?today=` and
`POST /projects/suggestions/dismiss` serve rule suggestions (see below).

### Contracts ready for the next parts

These are built and tested, so the recorder (part 3) and iOS and web (part 4) only fill them in.

- **Span fields.** `ActivitySpan`, `ScreenSpan` and the shared `ScreenTimeSpan` carry
  optional `page`, `repo` and `idle`, next to `path`. Stored JSON lines without them still
  decode. A span with a different page, repo or idle state is a new span.
- **Cleaning.** The server keeps host and path only. It drops the scheme, credentials,
  query, fragment and `.git`, and turns `git@host:org/repo` into `host/org/repo`. That is
  `location()` in `server/src/screenTime.ts`. `ScreenLocation.clean` is the Swift copy
  the recorder should use before storing anything.
- **Idle stretches** upload as a separate `idle` list beside `spans`. The two lists
  together must not overlap. When they do, `ScreenUpload` keeps the activity. Screen-time
  summaries, blocks, insights and reports never read `idle`, so totals are unchanged. Only
  attribution reads it: the server's attribution spans and `ScreenDay.attributableSpans`
  are both activity by start, then idle by start. A piece's `span` index therefore means
  the same span on the server and the Mac.
- **Shared day lens.** `ProjectDayLens` (BtdKit) holds keys, totals, reasons, the two
  lanes' runs, list grouping and project splits. `ProjectFreeTime` holds the gaps a task
  log may fill. The Mac draws from them, and iOS can reuse them as they are.
- **Parity.** Besides the hand-written fixture, `shared/lib/projectsFixture.ts` generates
  80 seeded cases into `projects-random.json`. Both engines must match all of them. After an
  intended engine change, run `bun scripts/generate-project-fixtures.ts`; the TypeScript
  test fails until the file is current. `ProjectsHTTPTests` (`bun run test:local`)
  checks the Mac's attribution against the real server, piece for piece.
- **Periods for a demoted project** are ignored rather than treated as clearing.

## Recorder

Each new signal has its own switch in Settings › Screen time, off by default like
titles and sites. `RecorderSignals` (BtdKit) resolves them off the main thread, with
caches, and `FocusTracker` stores the result on the span.

- **Page paths** (`recordPagePaths`, needs website hosts). The host and path of the
  front tab, from the same Apple Event that reads the host, cleaned by
  `ScreenLocation.page(fromURL:)`: http(s) only, no `www.`, credentials, query or
  fragment. The URL itself is never kept.
- **Obsidian note** (`recordObsidianNotes`, needs window titles). The open vaults come
  from `~/Library/Application Support/obsidian/obsidian.json`. The vault is the one
  named in the window title ("Note - Vault - Obsidian"), else the most recently used one.
  The note is that vault's `.obsidian/workspace.json` active leaf, else its last opened
  file, stored as an absolute `path` so file path rules match. The file is read again when
  it changes. Paths that leave the vault are refused. No plugin.
- **Open documents** (`findOpenDocuments`, needs window titles). An app that reports no
  `AXDocument` (UPDF) gets a path. It is the regular file the process has open whose name
  appears in the title, otherwise the most recently used file of that name in Spotlight.
  Caches, system and temporary files are never taken.
- **Git repo** (`matchGitRepos`, needs window titles). A path from any of the above, the
  folder of a VS Code family editor (from its `storage.json`, matched against the title),
  or a terminal's folder (a path in the title, otherwise the child shell's working
  directory) is walked up to its `.git`. Worktrees are followed, and `remote "origin"`
  (or the first remote) is cleaned to host and path. Only the remote is kept, never file
  contents.

The idle threshold default is 15 minutes, and it is editable as "Idle after".

## Idle, sleep and away

Sleep, screen lock and lid close are **away**: they pause the timer and are
never counted, and the recorder records nothing. Idle time (awake, no input) is
**kept** while a timer runs, or when the active window matches a "counts while idle"
rule. Other idle time past the threshold is not counted. On return from idle with a
timer running, the existing keep or exclude question remains.

`ActivitySpanner` (BtdKit) holds the recorder's span rules. A sample that continues the
open span extends it. Once the threshold passes, activity ends at the last input and the
same window continues as an idle span until input returns, the window changes, or the
Mac sleeps or locks. Idle spans are stored with `idle: true` and uploaded in the separate
`idle` list, so screen-time totals, summaries and reports never count them.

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

## Everywhere else

- **Tag chips** on the Mac sidebar and the web show a project's time this calendar week
  (`ProjectsModel.loadTotals`, refreshed every 10 minutes on the Mac, and on each
  refresh on the web).
- **Analytics.** The Mac's Projects panel and the iPhone's Projects section show this
  week or 30 days per project, split into timer, rules and by hand, with the top three
  tasks.
- **AI day report.** The report response carries `projects` (minutes per project and
  its top tasks). The writer's prompt includes them and the system prompt names them.
  The Mac shows them in a Projects block.
- **Web.** Settings › Projects & rules promotes, recolors, renames, archives and demotes
  projects. It adds, turns off and deletes rules, and accepts or dismisses suggestions.
  Screen time shows today by project.
- **iPhone.** Settings › Projects is a read-only list of projects, this week's time and
  each rule's state and dates. Analytics has the Projects section.
- **Mac.** Settings › Screen time shows suggested rules and a Rename sheet. Project mode
  shows the first suggestion under the lists.

### Built on the Mac

`ProjectsModel` (BtdKit) caches the account's projects, rules and periods to
`<account>/projects/projects.json`, and changes them only through the server.
Offline, it shows the cached state and refuses edits. The Mac attributes each day
itself, with the same engine, from the day's spans (all devices once the server day
is loaded), the timer's sessions and the task list. That way the view works offline
and follows the running timer minute by minute. Week and month totals come from
`/projects/totals`.

- **Screen time** has a Color by Category | Project switch (`screen.colorBy`). Project
  mode shows the summary with its Unassigned filter, the hour chart, the Projects / Apps /
  Windows / Sites tabs and the two-lane timeline. The separate Task time panel is
  replaced by the project lane.
- **Assign menu:** this period (one manual period per contiguous run) to a project or
  to none; add to a task, which records `timer/log` segments around time other sessions
  already hold; or always, which creates a rule with the most specific matcher, starting
  on the viewed day.
- **Timeline:** dragging selects a range and offers projects and their recent tasks.
  Clicking a stopped timer block opens its session editor, and clicking any other block
  opens Activity details.
- **Settings › Screen time** lists projects with a color, rule count, archive or unarchive,
  copy rules, and make plain tag. It also lists rules by project with an on/off switch,
  kind, pattern, idle badge, dates, edit and delete. The rule editor's start date can
  reach into the past to backfill. Path patterns expand `~`.

The debug-only projects demo is gone. The preview build uses `ProjectsPreview`:
synthetic projects and rules over the synthetic day, edited in memory.

## Verification boundary

The preview shows layout and interaction with synthetic data. Each implementation step needs synthetic
server tests (attribution precedence, date ranges, union totals, account
isolation), shared TypeScript/Swift fixture parity, recorder signal tests with
generated files, and native timer lifecycle checks. Real sleep, lid and
backgrounding behavior needs device acceptance apart from builds.
