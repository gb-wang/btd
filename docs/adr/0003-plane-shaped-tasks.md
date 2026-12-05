# Plane-shaped tasks in btd, beside screen time

Date: November 10, 2026. Status: accepted; built (see [implementation](../IMPLEMENTATION.md)). Supersedes
[ADR 0002](0002-tasks-in-plane.md). Plan: [CONVERSION-PLAN.md](../../CONVERSION-PLAN.md).

The owner wants Plane's work item UI and rules, but Plane does not record screen time,
and its hosted free plan has limits. Connecting btd to a Plane instance (ADR 0002) is
dropped before it was deployed.

**Decision.** btd keeps tasks on its own Bun/SQLite server and copies Plane's model,
rules and UI. The first version covers states, priority, labels and sub-items. Projects
are Plane-style projects whose identifier is btd's existing project tag, so screen-time
rules, periods and timer sessions keep working. The UI is React on Plane's design system,
`@makeplane/propel`, with Plane's work item layouts ported against btd's API. The
calendar stays and shows work items by target date.

**Consequences.**

- `server/src/plane.ts`, the Plane settings and the Plane webhook go. The calendar,
  timer and project changes made with ADR 0002 stay.
- Ported Plane code is AGPL-3.0-only and keeps its notice. Fine for private use;
  distributing or serving it to others means offering the source.
- Cycles, modules, relations, assignees, estimates and intake are left out for now.
- Whether old btd tasks or existing Plane tasks are imported is still open.
