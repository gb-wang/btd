---
id: project-timer
type: module-design
status: draft
title: Server-authoritative project timer
tags: [timer, tasks, projects, server-authority]
---

## Responsibility

Intentional work time belongs to a task. Tasks belong to projects, and a project is a
promoted tag rather than a separate entity (planned; see [projects](PROJECTS.md)).
Until projects ship, tags group and filter tasks and their sessions. Renaming or retagging a
task changes its reporting labels. A retained session keeps a fallback title when
its task no longer exists.

The elapsed project timer replaces active Pomodoro controls on native Dashboard, sidebar, menu bar and iOS. Starting chooses an existing task or explicitly creates one using shared capture grammar. Matching titles are suggestions, never automatic identity. Start moves the task to Doing. A Done task requires explicit reopening, including archived Done work. Pauses exclude breaks without a completion question. Manual Stop saves time first, then offers Done or Not yet; dismissal is Not yet. Completion uses existing task repeat/subtask rules. A switch stops and resolves the old task before starting the next. Pending task writes must be acknowledged before resolving the next task again: parent completion can itself finish that selected task.

**One session per task per day.** Starting an existing task again on the same local
day (the client sends its IANA time zone) continues that day's stopped session as a new
interval, rather than creating another session. A start without a time zone, a
newly created task or a different local day starts a new session.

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
A Lock Screen and Dynamic Island Live Activity shows the task and its running or paused total.
Its Resume and Stop buttons open btd, which performs the action (Stop then asks Done or Not yet).
A link cancels the automatic resume on return, which waits one second for it.

Another device may stop a session, but cannot heartbeat, pause or resume it as its owner. A restarted client does not adopt heartbeat ownership automatically; resuming grants it. Task Done/deletion/purge stops the session at server observation time without trusting an offline editedAt. When the session was paused as away, that stop ends where the pause began. Clients that saw it active report that stop (any device) as a task-changed notice, not a disconnect recovery. Done is acknowledged. A deleted task keeps its time under the fallback title and offers reassignment through the session editor. iOS dismissal acknowledges only a notice it showed; the Mac keeps it in the timer sheet until acknowledged.

## Editing

On Mac, a stopped session is edited on a timeline of its intervals, with the recorded screen
activity drawn behind. Drag an interval's edges to adjust it, drag its body to move it,
drag across empty time to add one, and click to select. The selected interval can be
fine-tuned with hour and minute fields, removed, or used as a split point ("Split before this interval").
Other sessions' intervals (any task or project) and the present are walls. They are drawn
in the lane, intervals stop against them while dragging or typing times, and Save stays
disabled for any overlap. The server enforces the same rule. Saving needs a connection.
iOS keeps its form editor.

## Boundary

Bun/SQLite owns session identity, account isolation, active uniqueness, accepted timestamps, work segments, revisions, operation deduplication, lease pauses and the pause limit. BtdKit owns observable account-scoped read caches, clock alignment, explicit online requests, lifecycle recovery and the away-return resume. Native surfaces share their platform's one controller. Task stage writes retain their existing transaction, audit, repeat and subtask semantics. The existing general-task outbox is compatibility behavior, not an offline-first product commitment. This timer does not rewrite task synchronization globally.

Today task time and automatically captured screen activity are separate measures,
aligned by interval. [Projects](PROJECTS.md) plans one combined project total that
counts each overlapping minute once. Session edits, reassignment, splitting and deletion
never edit raw activity. Corrections affect stopped sessions only, require the expected
revision, and use finite ordered positive nonoverlapping work intervals no later than
server time. Account-local task-work intervals cannot overlap each other, including an
active session.

## Wire contract

`/api/v1/btd/timer/state` returns serverNow, heartbeatSeconds, leaseSeconds, active and the latest 200 sessions. Sessions carry portable task identity, fallback title, device identity, start/end, lastHeartbeatAt, status, stopReason, pauseReason (`manual` or `away`, paused sessions only), ordered work segments and revision. A null segment end denotes running work; paused sessions contain closed segments.

POST `start`, `heartbeat`, `pause`, `resume`, `stop`, `edit`, `split` and `delete` require both tasks:read and tasks:write because their responses contain the readable ledger. `start` accepts an optional `timeZone` for same-day continuation, and `pause` accepts an optional `reason: "away"`. Other GETs require tasks:read. All writes except heartbeat use stable operation ids. Edits/splits/deletes use expectedRevision. Mutation replies additionally return current `affectedSessions`, even when their records fall outside the recent window. Deleted records are omitted and never resurrected on replay.

`history?cursor=…` provides keyset pagination, 200 sessions per page ordered by descending start and id, with an opaque validated nextCursor. `session?id=UUID` resolves an account-owned record independently of pagination. History is not snapshot-isolated: changing a start time may change page membership. Polling and cache limits must not make older sessions uneditable or lose a completion acknowledgement.

## Verification boundary

Synthetic server tests cover authorization, owner/device isolation, uniqueness, lease pauses, the pause limit, restart, same-day continuation, transactional task changes, idempotency, corrections and old-history replay. Native controller tests cover request encoding, the away pause and wake resume, recovery, immutable retry and correction flows. Native builds and the synthetic preview do not establish real sleep, lid, lock or network behavior, timeline dragging on a real desktop, or installed production acceptance.
