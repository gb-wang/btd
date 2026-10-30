---
id: project-timer
type: module-design
status: draft
title: Server-authoritative project timer
tags: [timer, tasks, server-authority]
---

## Responsibility

Intentional work time belongs to a task: the task is the project, not a second project entity. Tags group/filter tasks and their sessions; tag totals may overlap. Renaming or retagging a task changes its reporting labels. A retained session keeps a fallback title when its task no longer exists.

The elapsed project timer replaces active Pomodoro controls on native Dashboard, sidebar, menu bar and iOS. Starting chooses an existing task or explicitly creates one using shared capture grammar. Matching titles are suggestions, never automatic identity. Start moves the task to Doing; a Done task requires explicit reopening, including archived Done work. Pauses exclude breaks without a completion question. Manual Stop saves time first, then offers Done or Not yet; dismissal is Not yet. Completion uses existing task repeat/subtask rules. A switch stops and resolves the old task before starting the next. Pending task writes must be acknowledged before resolving the next task again: parent completion can itself finish that selected task.

## Authority and disconnection

The authenticated server owns the account's one active session, including paused sessions. Clients cache for offline viewing; they never start, pause, resume, stop or edit locally and queue a timer command for later. An uncertain online request retains its immutable operation id and body solely for explicit retry. A successful replay returns current affected records, never a stale running snapshot.

The owning device confirms a running or paused session every 10 seconds. At 35 seconds without confirmation the lease expires; the server closes work at the last confirmed heartbeat, not at detection time. Detection is bounded rather than instantaneous. Server restart also closes persisted active sessions at last contact. A client with an interrupted/restarted session does not resume heartbeat ownership automatically. On return the owner can review a stopped session and correct its end; continuing an unexpired own-device session is explicit. Another device may stop a session, but cannot heartbeat/pause/resume as its owner. Task Done/deletion/purge stops the session at server observation time without trusting an offline editedAt. Clients that saw it active report that stop (any device) as a task-changed notice, not a disconnect recovery: Done is acknowledged; a deleted task keeps its time under the fallback title and offers reassignment through the session editor. iOS dismissal acknowledges only a notice it showed; the Mac keeps it in the timer sheet until acknowledged.

The app records deliberate sessions, not 24/7 coverage: no automatic gap filling, inferred task creation or resumption. On Mac, idle/lock return offers to keep or exclude away time. Exclusion choices are cached per account and subtracted from saved work segments when Stop is acknowledged; screen activity is untouched. Sleep or mobile backgrounding may end the lease, in which case explicit end correction is the recovery path.

## Boundary

Bun/SQLite owns session identity, account isolation, active uniqueness, accepted timestamps, work segments, revisions, operation deduplication and expiry. BtdKit owns observable account-scoped read caches, clock alignment, explicit online requests and lifecycle recovery. Native surfaces share their platform's one controller. Task stage writes retain their existing transaction, audit, repeat and subtask semantics. The existing general-task outbox is compatibility behavior, not an offline-first product commitment; this timer does not rewrite task synchronization globally.

Task time and automatically captured screen activity are independent measures aligned by interval; overlapping minutes are never summed into a combined total. Session edits, reassignment, splitting and deletion never edit raw activity. Corrections affect stopped sessions only, require the expected revision, and use finite ordered positive nonoverlapping work intervals no later than server time. Account-local task-work intervals cannot overlap each other, including an active session.

## Wire contract

`/api/v1/btd/timer/state` returns serverNow, heartbeatSeconds, leaseSeconds, active and the latest 200 sessions. Sessions carry portable task identity, fallback title, device identity, start/end, lastHeartbeatAt, status, stopReason, ordered work segments and revision. A null segment end denotes running work; paused sessions contain closed segments.

POST `start`, `heartbeat`, `pause`, `resume`, `stop`, `edit`, `split` and `delete` require both tasks:read and tasks:write because their responses contain the readable ledger. Other GETs require tasks:read. All writes except heartbeat use stable operation ids. Edits/splits/deletes use expectedRevision. Mutation replies additionally return current `affectedSessions`, even when their records fall outside the recent window; deleted records are omitted and never resurrected on replay.

`history?cursor=…` provides keyset pagination, 200 sessions per page ordered by descending start and id, with an opaque validated nextCursor. `session?id=UUID` resolves an account-owned record independently of pagination. History is not snapshot-isolated: changing a start time may change page membership. Polling and cache limits must not make older sessions uneditable or lose a completion acknowledgement.

## Verification boundary

Synthetic server tests cover authorization, owner/device isolation, uniqueness, expiry/restart, transactional task changes, idempotency, corrections and old-history replay. Native transport/controller and isolated loopback tests cover actual request encoding, grammar creation, recovery, immutable retry and correction flows. Native builds and a targeted UI regression do not establish real-device sleep/lock/network reliability or installed production acceptance.
