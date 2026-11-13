# Tasks live in self-hosted Plane

Date: November 10, 2026. Status: superseded by [ADR 0003](0003-plane-shaped-tasks.md) before it was deployed or connected to a
real Plane. Supersedes the task parts of [ADR 0001](0001-local-task-server.md).

The owner moved their tasks to a self-hosted Plane and wants btd to work like
Fantastical: one calendar holding events and tasks, with screen time beside them.

**Decision.** Plane is the only task store. btd removes its own task database, sync
outbox, capture grammar, Dashboard feed, task analytics and Words. The server mirrors
Plane and writes through it. On the Mac, work items appear among the calendar's events
and are edited in place; there is no task page or task window.

Chosen by the owner on November 9 and 10:

- **Read and write.** btd can add, reschedule, complete and change the state of work
  items, not only show them.
- **The timer and projects stay.** A timer runs on a project, optionally for one work
  item. Screen-time rules and attribution keep working. Each Plane project gets a btd
  project.
- **URLs and Accessibility, no pixels.** The recorder keeps whole page addresses and the
  focused control. It takes no screenshots or video and does not need Screen Recording.
- **Upload everything.** Whole addresses, queries included, sync to the owner's server.

**Consequences.**

- Writes need a connection. btd's earlier goal of offline task editing is dropped; the
  calendar stays readable offline from a cached copy.
- Repeats, subtasks, notes, attachments and tags belong to Plane.
- Whole addresses can hold search terms and links with tokens in them. The server stores
  them with the rest of the recorded day, so its database and backups now hold them.
  Credentials in an address are always removed. A switch turns this off.
- The old task tables stay untouched in an existing database and are no longer created
  or read, apart from one migration that keeps earlier timer sessions on their projects.
  Tasks are not imported into Plane by btd.
- Server and clients must be released together: the old task routes are gone.
