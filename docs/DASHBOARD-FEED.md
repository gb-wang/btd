# Dashboard task feed

The native Dashboard defaults to Feed instead of showing only tasks due now.
It ranks the filtered local task collection without fetching. The background
store persists derived scores and queues changed priority metadata for sync. Search and tag filters also apply to the figure counts.

## Inclusion and grouping

Open tasks are active tasks outside Done. Archived and deleted tasks never
enter the feed. Each task appears in exactly one group. Groups are ordered by
their highest task score, so older unattended overdue work can fall below
current work:

1. Overdue: overdue tasks with less than a week since attention, including Doing.
2. Doing, regardless of whether they have a due date.
3. Due today, excluding the tasks already grouped above.
4. Next 7 days.
5. Important: remaining To do and Backlog tasks with importance 1, 2 or 3,
   including important tasks scheduled further out.
6. Older overdue: overdue tasks with at least a week since attention.
7. Worth a look: remaining undated To do and Backlog tasks.
8. Later: ordinary tasks due beyond the coming week, available in All.

Feed always includes every overdue, Older overdue, Doing and due today task.
They are never truncated by the recommendation budget or the former 20 row
cutoff. Older overdue tasks remain visible even when their scores have faded.

It adds 12 recommendations, reserving 6 places for the coming week, 4 for
important work and 2 for undated work. Empty reservations are filled from the
remaining ranked candidates. Show more recommendations reveals all candidates;
All includes ordinary later deadlines as well. A short feed contains every
eligible task rather than padding itself with duplicates.

## Priority score

Scores are internal derived values from 0 through 100, separate from owner
assigned importance. Neither task rows nor accessibility labels display the
numbers. The Feed info button explains the inclusion rules. Each canonical
task record has `priorityScore`, `priorityCalculatedAt` and `lastOpenedAt`
properties, persisted under the portable task id in local SQLite and the
server JSON snapshot. Bootstrap, changes and outbox writes carry all three.
Legacy records default to score zero until recalculated.

Let I be importance clamped to 0 through 3, T be 1 for To do and 0 otherwise,
A be the lesser of 2 and complete 14 day periods since capture, and D be whole
local calendar days until the deadline. Scores are:

| Group | Score |
| --- | --- |
| Overdue / Older overdue | Fresh score 90 + 2I + 1 if Doing, with attention decay below |
| Doing | 80 + 2I + 2 if due today + min(1, A) |
| Due today | 70 + 2I + T + min(1, A) |
| Next 7 days | 50 + (7 minus D) + 3I + T + min(1, A) |
| Important | 30 + 4I + 2T + A |
| Worth a look | 10 + 3T + min(5, complete weeks since capture) |
| Later | 5 |

Conditional bonuses in the table are additive. All scores are capped at 100.
Entries are ranked by score. Sections group them and follow the highest score
in each section; rows inside a section descend by score. Ties use the group,
earlier deadline, higher importance, older capture and stable task id. Undated
Worth a look ties first use a stable hash of the task id and local day, giving
equal priority items a daily rotation without reordering on each render.

### Attention decay and opening a task

For overdue work, attention starts at the latest of its deadline, original
capture, and explicit last opening of its editor. The first three local
calendar days have no penalty. After that, the score halves every seven days:

`score = max(floor, round(freshScore × 0.5 ^ (max(0, unattendedDays - 3) / 7)))`

The floor is 12 + 2I + 1 if Doing. An ordinary task scores 90 when fresh,
about 61 after one unattended week, 30 after two weeks, and 15 after three.
After a week without attention it joins Older overdue, whose section can move
below current work as the score falls. No task is hidden or completed by decay.

Opening the task editor resets the attention clock immediately, from any
native task route, even if the owner closes it with Cancel. Due date,
importance, stage and task history do not change. Restored priority fades again
if the task receives no further attention. Opening an unrelated task has no
effect. Ordinary sync timestamps and background refreshes do not count as
attention. Future opening timestamps are ignored when ranking.

Opening persists `lastOpenedAt`, the restored `priorityScore` and its calculation
time in the task snapshot, coalescing an outbox update. These survive relaunch
and reach other devices through the server. Legacy account-local attention
metadata is migrated on refresh. The newest explicit opening survives stale
client updates. Metadata updates preserve the content `updatedAt`, stage and
importance and do not add user edit history; they do advance the sync revision.
The task collection makes reranking immediate without per-row database reads.
A fresh capture with an old deadline also starts with fresh attention.

Dates use the local calendar, including daylight saving changes. The rendered
feed refreshes its date context once per minute and reacts immediately to local
task edits. Background score persistence runs once a minute while the client is active and after edits.
Only changed scores or explicit opening metadata queue writes, avoiding periodic
revision churn when nothing changed. Ranking needs no network or AI inference.

## Validation scope

Synthetic package tests cover 30 overdue tasks without truncation, overlapping
Doing/deadline groups, unique ids, recommendation reservations and backfill,
completed/deleted/archived exclusion, later deadlines, importance/age ordering,
input order stability and local midnight. Additional cases cover decay,
restoration, renewed decay, sync timestamp isolation, future opening timestamps,
local persistence, content/history isolation, legacy compatibility and metadata
outbox coalescing. HTTP tests verify that a second native store receives the
score and opening boost, and stale updates preserve newer attention. The preview fixture
includes Older overdue as well as important and older Backlog work.

Mac and iOS use the same DashboardFeed and task metadata contract. Browser feed parity and installed production
acceptance are separate work.
