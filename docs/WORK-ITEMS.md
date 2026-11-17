---
id: work-items
type: module-design
status: built
title: Work items, shaped like Plane
tags: [tasks, work-items, plane, server]
---

btd's tasks are work items kept on btd's own server. Their model, rules and field names
are copied from Plane, but no Plane instance is involved. Decision:
[ADR 0003](adr/0003-plane-shaped-tasks.md). Plan: [CONVERSION-PLAN.md](../CONVERSION-PLAN.md).
Code: `server/src/workItems.ts`, `shared/lib/workItems.ts`.

## Where the rules come from

The rules are rewritten from Plane's Django models: `apps/api/plane/db/models/issue.py`,
`state.py` and `label.py` in [makeplane/plane](https://github.com/makeplane/plane) at
commit `618d0eb` (November 3, 2026). Plane is AGPL-3.0-only. Field names follow Plane's
web type `TBaseIssue` in `packages/types/src/issues/issue.ts`.

## Model

| Table | Holds |
| --- | --- |
| `projects` | The existing btd projects, plus a stable `id` and the last sequence number used |
| `workStates` | Name, colour, group, sequence and default, per project |
| `workLabels` | Name, colour, sort order and optional parent label, per project |
| `workItems` | Sequence id, name, plain-text description, state, priority, parent, start and target dates, sort order, completed, archived and deleted times |
| `workItemLabels` | Which labels an item has |
| `workActivity` | Each change to an item: field, old value, new value, time |

A project's tag is its identifier: it prefixes item keys (`BTD-12`) and is what
screen-time rules, periods and timer sessions name. Renaming the tag keeps the project's
id, so its items move with it and their keys follow.

## Rules

From Plane:

- A new project gets Backlog (default), Todo, In Progress, Done and Cancelled. Plane's
  Triage group is left out.
- A new item without a state gets the project's default state, else its first state.
- Sequence ids count up per project and are never reused, even after a delete.
- A new item's sort order is the largest in its state plus 10,000, else 65,535.
- Entering a completed state sets `completed_at`. Moving to any other state clears it.
  Changing anything else, or regrouping a state, leaves it alone.
- Priority is `urgent`, `high`, `medium`, `low` or `none`.
- The start date may not be after the target date.
- Only completed or cancelled items can be archived. Archived items are read only until
  restored.
- The default state, and a state that still holds items, cannot be deleted.

btd's own choices:

- A sub-item is in its parent's project, and no item can be its own ancestor.
- Deleting is soft. Deleted items disappear from every read, and their sub-items lose
  their parent.
- Labels and state names are unique in a project, ignoring case. Deleting a label
  removes it from every item and moves its child labels up.
- An archived project refuses new or changed work items.
- A project that still holds work items cannot be removed (`projects/demote` answers 409).
- A create may carry its own `id`; repeating it returns the same item.

## API

All under `/api/v1`, with a bearer token. Reads need `tasks:read`, writes `tasks:write`.

| Route | |
| --- | --- |
| `GET work-items` | Items not archived, with projects, states and labels, and a `cursor`. `project_id`, `archived=1`, `from` and `to` narrow it. `since=<cursor>` answers with only the items changed after it and `removed`, the ids archived or deleted since (`full: false`); a cursor it cannot use gets the whole feed (`full: true`) |
| `GET work-items/item?id` | One item, its sub-items and its history |
| `POST work-items/create` · `update` | `project_id` and `name` to create; any field to update; null clears a date or the parent |
| `POST work-items/archive` · `restore` · `delete` | `{id}` |
| `POST work-items/states/create` · `update` · `delete` | Per project |
| `POST work-items/labels/create` · `update` · `delete` | Per project |
| `GET events` | Server-sent `dirty` when anything changes |

`POST /api/mcp` serves the same work items as MCP tools for Claude and other clients; see
[MCP.md](MCP.md).

`GET plane/items` and `POST plane/item/create` · `update` still answer in the older
shape the SwiftUI apps and the current web client use. They read and write the same
store and go when those clients are retired.

## Due reminders

btd's Mac and iOS apps notify about open work items close to their due date (November 17, 2026).
Due dates are whole days, so the notification comes at a chosen hour: 9:00 on the due day until
the owner chooses otherwise in Settings › General › Notifications (off, on the due day, the day
before, or both). The server keeps the choice (`GET` and `POST /api/v1/settings/notifications`,
`settings:` scopes); the page works out the reminders from its feed and hands them to the shell
together with event reminders, in one schedule the system holds
(`web/src/ui/calendar/reminders.ts`, `shell/src-tauri/src/notify.rs`). Done, cancelled and
archived items get none. A click opens the item. The schedule is redone when the items change, so
a new due date or a finished item takes effect at once on the device that changed it, and on the
others when they next sync or come back to the front.

iOS holds at most 64 pending notifications, so btd hands over the soonest 60 of the event and due
reminders together. An iPhone that does not open btd for days keeps only what it was last given.

## Not yet

- Importing old btd tasks or tasks already in Plane.
- Rich-text descriptions.
- Cycles, modules, relations, assignees, estimates and intake.
- A UI for states and labels: step 2 of the plan, the React UI on Plane's design system.
