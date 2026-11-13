---
id: project-timer
type: module-design
status: draft
title: Server-authoritative project timer
tags: [timer, projects, plane, server-authority]
---

## Responsibility

Intentional work time belongs to a project. A timer names a project and optionally one
Plane work item or a one-line note. A project stands for a Plane project or was added by
hand (see [projects](PROJECTS.md)). A session shows its work item's current title while
the item is in the mirror, and keeps the last title it had when it is not.

Timers never change Plane: starting moves nothing to In Progress and stopping finishes
nothing. When a stopped session named a work item that is still open, the Mac asks
whether it is done, and only Done changes Plane. Starting chooses from the projects and
their most pressing open work items, narrowed by search; typed text that matches nothing
becomes a note on the chosen project.

**One session per project and work item per day.** Starting the same project and item
again on the same local day (the client sends its IANA time zone) continues that day's
stopped session as a new interval. A different work item, a start without a time zone or
another local day starts a new session.

## Authority, away time and recovery

The authenticated server owns the account's one active session, including paused sessions. Clients cache for offline viewing. They never start, pause, resume, stop or edit locally, and they never queue a timer command for later. An uncertain online request retains its immutable operation id and body solely for an explicit retry. The one exception is an away pause left uncertain by sleep, which is replayed on return. A successful replay returns current affected records, never a stale running snapshot.

The owning device confirms a running or paused session every 10 seconds. At 35
seconds without confirmation the lease lapses. The server then **pauses** the
session at its last confirmed heartbeat, not at detection time, and marks the pause
`away`. Server restart does the same for running sessions. Paused sessions do not
lease-expire. A session paused for 8 hours stops at the start of that pause
(`disconnected`). Detection is bounded rather than instantaneous.

Sleep, lid close, screen lock and user switching are away time and never counted.
On Mac, lock and user switching send a pause marked away. Sleep sends nothing, because the
lapsed lease pauses at the last heartbeat. On wake or unlock, the controller resumes
an away pause less than 30 minutes old by itself, retrying for two minutes while the
network returns. An older away pause stays paused and the timer sheet asks
whether to resume or stop. A manual pause is never resumed automatically.

Idle time (awake, no input) is kept while the timer runs. After 15 minutes idle,
the Mac's return offers to keep or exclude that stretch. Exclusion choices are cached
per account and subtracted from saved work segments when Stop is acknowledged. Screen
activity is untouched. On iOS, backgrounding pauses as away and returning resumes the same way.
A Lock Screen and Dynamic Island Live Activity shows the session's title and its running or paused total.
Its Resume and Stop buttons open btd, which performs the action (Stop then asks Done or Not yet).
A link cancels the automatic resume on return, which waits one second for it.

Another device may stop a session, but cannot heartbeat, pause or resume it as its owner. A restarted client does not adopt heartbeat ownership automatically; resuming grants it. A work item finishing or disappearing in Plane does not stop a timer. The `taskChanged` stop reason survives only on sessions from before tasks moved to Plane.

## Editing

On Mac, a stopped session is edited on a timeline of its intervals, with the recorded screen
activity drawn behind. Drag an interval's edges to adjust it, drag its body to move it,
drag across empty time to add one, and click to select. The selected interval can be
fine-tuned with hour and minute fields, removed, or used as a split point ("Split before this interval").
Other sessions' intervals (any project) and the present are walls. They are drawn
in the lane, intervals stop against them while dragging or typing times, and Save stays
disabled for any overlap. The server enforces the same rule. Saving needs a connection.
iOS keeps its form editor.

## Boundary

Bun/SQLite owns session identity, account isolation, active uniqueness, accepted timestamps, work segments, revisions, operation deduplication, lease pauses and the pause limit. BtdKit owns observable account-scoped read caches, clock alignment, explicit online requests, lifecycle recovery and the away-return resume. Native surfaces share their platform's one controller.

Project time combines timer, rule-matched and hand-assigned screen time, counting each
overlapping minute once ([projects](PROJECTS.md)). Session edits, moves to another
project, splitting and deletion never edit raw activity. Corrections affect stopped
sessions only, require the expected revision, and use finite ordered positive
nonoverlapping work intervals no later than server time. An account's work intervals
cannot overlap each other, including an active session.

**Sessions from before Plane.** Once, each earlier session takes the project of its old
task (its chosen project, else its first project tag) and keeps that task's title. One
whose task had no project keeps its time with no project.

## Wire contract

`/api/v1/btd/timer/state` returns serverNow, heartbeatSeconds, leaseSeconds, active and the latest 200 sessions. Sessions carry `project`, `itemId` (the Plane work item, or null), `title`, device identity, start/end, lastHeartbeatAt, status, stopReason, pauseReason (`manual` or `away`, paused sessions only), ordered work segments and revision. A null segment end denotes running work; paused sessions contain closed segments.

POST `start`, `heartbeat`, `pause`, `resume`, `stop`, `edit`, `split` and `delete` require both tasks:read and tasks:write because their responses contain the readable ledger. `start` takes `project`, optional `itemId` and `title`, and an optional `timeZone` for same-day continuation, and `pause` accepts an optional `reason: "away"`. Other GETs require tasks:read. All writes except heartbeat use stable operation ids. Edits/splits/deletes use expectedRevision. Mutation replies additionally return current `affectedSessions`, even when their records fall outside the recent window. Deleted records are omitted and never resurrected on replay.

`history?cursor=…` provides keyset pagination, 200 sessions per page ordered by descending start and id, with an opaque validated nextCursor. `session?id=UUID` resolves an account-owned record independently of pagination. History is not snapshot-isolated: changing a start time may change page membership. Polling and cache limits must not make older sessions uneditable or lose a completion acknowledgement.

## Verification boundary

Synthetic server tests cover authorization, owner/device isolation, uniqueness, lease pauses, the pause limit, restart, same-day continuation, moves between projects, the migration from task sessions, idempotency, corrections and old-history replay. Native controller tests cover request encoding, the away pause and wake resume, recovery, immutable retry and correction flows. Native builds and the synthetic preview do not establish real sleep, lid, lock or network behavior, timeline dragging on a real desktop, or installed production acceptance.
