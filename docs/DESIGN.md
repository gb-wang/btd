---
name: btd
description: A quiet, dense calendar for one person's events, Plane work items, project time and screen time. Every surface follows Vercel's Geist design system in its dark theme.
source: https://vercel.com/geist/introduction
captured: 2026-11-11
theme: dark
fonts:
  sans: "Geist, ui-sans-serif, system-ui, sans-serif"
  mono: "Geist Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
colors:
  background-100: "#0a0a0a"
  background-200: "#000000"
  gray-100: "#1a1a1a"
  gray-200: "#1f1f1f"
  gray-300: "#292929"
  gray-400: "#2e2e2e"
  gray-500: "#454545"
  gray-600: "#878787"
  gray-700: "#8f8f8f"
  gray-800: "#7d7d7d"
  gray-900: "#a1a1a1"
  gray-1000: "#ededed"
  gray-alpha-100: "#ffffff0f"
  gray-alpha-200: "#ffffff17"
  gray-alpha-400: "#ffffff24"
  blue-100: "#0f1c2e"
  blue-400: "#0d3868"
  blue-700: "#0072f5"
  blue-900: "#52a8ff"
  red-100: "#2a1314"
  red-400: "#671e21"
  red-700: "#e5484d"
  red-800: "#d93036"
  red-900: "#ff6166"
  amber-100: "#291800"
  amber-400: "#573300"
  amber-700: "#ffb224"
  amber-800: "#ff990a"
  amber-900: "#f2a20d"
  green-100: "#0b2212"
  green-400: "#0c451b"
  green-700: "#45a557"
  green-900: "#62c073"
  teal-700: "#12a594"
  teal-900: "#0ac7b4"
  purple-700: "#8e4ec6"
  purple-900: "#bf7af0"
  pink-700: "#ea3e83"
  pink-900: "#f75f8f"
typography:
  heading-24: { size: 24px, line: 32px, weight: 600, tracking: -0.96px }
  heading-20: { size: 20px, line: 26px, weight: 600, tracking: -0.4px }
  heading-16: { size: 16px, line: 24px, weight: 600, tracking: -0.32px }
  heading-14: { size: 14px, line: 20px, weight: 600, tracking: -0.28px }
  label-14: { size: 14px, line: 20px, weight: 400 }
  label-13: { size: 13px, line: 16px, weight: 400 }
  label-12: { size: 12px, line: 16px, weight: 400 }
  copy-14: { size: 14px, line: 20px, weight: 400 }
  copy-13: { size: 13px, line: 18px, weight: 400 }
  button-14: { size: 14px, line: 20px, weight: 500 }
  button-12: { size: 12px, line: 16px, weight: 500 }
  label-13-mono: { size: 13px, line: 20px, weight: 400, family: mono }
materials:
  base: { radius: 6px, use: "on the page, everyday" }
  small: { radius: 6px, use: "slightly raised" }
  medium: { radius: 12px, use: "further raised" }
  tooltip: { radius: 6px, shadow: tooltip }
  menu: { radius: 12px, shadow: menu }
  modal: { radius: 12px, shadow: modal }
  fullscreen: { radius: 16px, shadow: fullscreen }
spacing: [4, 8, 12, 16, 24, 32, 48]
---

# Design system: btd

btd follows [Geist](https://vercel.com/geist/introduction), Vercel's design system,
on every surface: the browser, the Mac app and the iPhone app. Geist supplies the
colours, typography, materials and grid; this document records those values and
the few product decisions Geist leaves open (what colour means in a calendar, how
dense a month cell is, how the timer reads). When this document and Geist disagree,
fix this document.

btd is not a Vercel product. It uses Geist's system, not Vercel's brand: no Vercel
logo, wordmark or triangle appears anywhere, and btd keeps its own app icon from
`app/Brand/`.

[WEB-DESIGN.md](WEB-DESIGN.md) records how the browser implements this with Propel
and Tailwind. Native implementation lives in BtdUI and `app/Mac/Sources/Theme.swift`.

## Principles

- **Monochrome first.** Hierarchy comes from the gray scale, type and spacing.
  Colour appears only when it carries meaning, and never alone: a label, icon or
  shape always says the same thing.
- **One flat page.** The page is Background 1. A surface or border is earned by
  grouping, selection or interaction, not added for decoration.
- **Draw each border once.** Adjacent boxes share an edge; a panel owns its outer
  border and its children own internal dividers.
- **Dense, but readable.** btd is a working calendar. Rows stay compact, and 12px
  is the smallest text anywhere.
- **Still by default.** Motion explains a change of state or nothing at all.

Rejected outright: glass and blur materials, gradients (except a labelled data
scale), glows, coloured shadows, textures, decorative icons in tinted tiles,
all-caps or tracked labels, and nested cards.

## Colour

btd ships the dark theme only. Values are Geist's dark theme, copied from Vercel's
published stylesheet on 2026-11-11.

### Gray scale by step

Geist gives every step a job. btd uses them exactly so:

| Step | Value | Job in btd |
| --- | --- | --- |
| Background 1 | `#0a0a0a` | The page, calendar grid, dialogs |
| Background 2 | `#000000` | Used sparingly: the sidebar, a recessed field |
| Gray 100 | `#1a1a1a` | Default component fill (secondary button, segmented track) |
| Gray 200 | `#1f1f1f` | Hover fill; selected calendar day |
| Gray 300 | `#292929` | Active or pressed fill; selected segment |
| Gray 400 | `#2e2e2e` | Default border and divider |
| Gray 500 | `#454545` | Hover border; unlit importance bars |
| Gray 600 | `#878787` | Active border; focused field edge |
| Gray 700 | `#8f8f8f` | Placeholder text; disabled text |
| Gray 900 | `#a1a1a1` | Secondary text and icons: labels, dates, keys, axes |
| Gray 1000 | `#ededed` | Primary text and icons; the primary button fill |

Geist has two text colours, and so does btd: Gray 1000 and Gray 900. There is no
third "tertiary" gray; quieter content uses Gray 900 with a smaller type role.

Use solid gray for fills, borders and text. Use gray-alpha only when the surface
behind must show through: overlays, the dialog scrim and shadows.

### Colour scales

Geist's colour scales follow the same steps as gray. btd uses:

- **700** for solid marks: rings, bars, dots, chart series, a filled badge.
- **900** for coloured text and icons on the dark page.
- **100** for a tinted background and **400** for its border, when a state needs a
  surface (an error banner, a selected tag filter).

| Scale | 700 | 900 | Meaning in btd |
| --- | --- | --- | --- |
| Blue | `#0072f5` | `#52a8ff` | Information, links, keyboard focus, the now line, today in Week |
| Green | `#45a557` | `#62c073` | Success; a running timer; done work items |
| Amber | `#ffb224` | `#f2a20d` | Warning; due soon; in progress |
| Red | `#e5484d` | `#ff6166` | Errors, destructive actions, overdue |
| Purple | `#8e4ec6` | `#bf7af0` | Importance (Plane priority) |
| Teal | `#12a594` | `#0ac7b4` | Data series only |
| Pink | `#ea3e83` | `#f75f8f` | Data series only |

Due-today uses Amber 800 (`#ff990a`), one step hotter than due-soon.

### What colour means

- **Actions are not coloured.** The one primary action per surface is a Gray 1000
  button with Background 1 text. Every other button is gray. Links use Blue 900.
- **Urgency is warm and automatic:** amber when due soon, Amber 800 when due
  today, red when overdue. It colours the ring, the due date and the Overdue
  figure. Never on a finished item.
- **Importance is purple and chosen:** only as the three rising importance bars.
- **Work item state** reads from the Plane state group: backlog and unstarted
  Gray 900, started Amber 700, completed Green 700, cancelled Gray 700. A project
  that sets its own state colours in Plane keeps them; they are data.
- **Data colours stay with their data:** a calendar's colour (Google's, or the one the owner picks in Settings › Calendar) on event marks,
  a project's chosen colour on its marks. They never tint text or a whole cell.
- **Screen-time categories** use the 700 step of one scale each: code blue,
  writing red, design teal, research amber, communication pink, browsing green,
  leisure purple, utilities Gray 900, other Gray 500. They appear in charts,
  category dots and timeline ribbons only.
- **Project colour choices** offered in Settings are the 700 steps of blue, amber,
  green, pink, teal, purple and red, plus Gray 700.
- **Tags** cycle blue, teal, purple, pink, green, then Blue 900 and Purple 900.

### Focus

Keyboard focus is Geist's ring: a 2px Background 1 gap, then 2px of Blue 900
(`#52a8ff`). It shows on every focusable element and is never removed.
Forced-colours mode uses the system highlight.

## Typography

**Geist Sans** for everything a person reads: prose, headings, labels, controls,
tables, figures, dates and durations. **Geist Mono** only for code, API tokens,
work item keys (`BTD-42`) and raw identifiers, and only for the identifier
itself. Both are bundled (SIL Open Font License); nothing loads from a font CDN.

Use the Geist roles as a whole (size, line height, weight and tracking together).
Never set a size or weight by hand.

| Role | Size / line | Weight | Use in btd |
| --- | --- | --- | --- |
| heading-24 | 24 / 32, −0.96 | 600 | Figure values; the timer elapsed time |
| heading-20 | 20 / 26, −0.4 | 600 | Dialog title |
| heading-16 | 16 / 24, −0.32 | 600 | Page title in the toolbar; section heading; panel title |
| heading-14 | 14 / 20, −0.28 | 600 | Group heading inside a panel |
| label-14 | 14 / 20 | 400, 500 strong | Item titles, menu items, settings row labels |
| copy-14 | 14 / 20 | 400 | Paragraphs, help text that wraps |
| label-13 | 13 / 16 | 400 | Secondary line beside a label; row metadata |
| copy-13 | 13 / 18 | 400 | Dense wrapped text: descriptions in popovers |
| label-12 | 12 / 16 | 400, 500 strong | Calendar weekday heads, chart axes, captions, counts |
| button-14 | 14 / 20 | 500 | Buttons |
| button-12 | 12 / 16 | 500 | Segmented control; buttons inside fields |
| label-13-mono | 13 / 20 | 400 | Work item keys, token suffixes |

Rules:

- Numbers that change or align use tabular figures.
- Labels, headings and table heads are sentence case, with no added tracking.
- 12px is the floor. Rewrite or reflow rather than shrink.
- Weights are 400, 500 and 600 only.
- The timer's elapsed time is the one place heading-32 (32 / 40) is allowed.

## Reading density

Dense in the way Linear is (owner's decision, 2026-11-12, after a design critique):

- Calendar task and event entries are 24px tall with 13px / 18px titles. A month cell
  shows every entry that fits under its date row, and keeps a "+N more" line only when
  some do not; the day's screen time and score sit in the date row, beside the weather.
- Agenda work items have a 28px minimum row and 13px / 18px titles, at most two lines;
  events use the same title with 12px / 16px time and location.
- Work item list rows are 38px. A row shows only the properties that are set: an
  unset priority, labels or dates fade out and return while the row is hovered or has
  keyboard focus, and always show on touch screens.

## Surface consistency

The calendar reference supplies the interaction model: a small month and continuous
agenda beside a large grid, with event details opened in place. Keep that hierarchy
in Geist, using opaque neutral surfaces and the bundled Geist fonts.

- Controls, property buttons, event blocks and interactive rows use **6px** corners.
  Workspace panels, menus and inspectors use **12px** corners. Circles are reserved
  for dates and status marks. Internal grid cells have no individual rounding.
- Every page sits in one workspace frame (`.btd-workspace`): an 8px inset from the
  window on Background 200, a Gray 300 edge and 12px corners. Pages draw no outer
  border of their own inside it, and lists run edge to edge.
- A workspace owns one outer edge in **Gray 300**. Internal calendar rules, task
  row dividers and toolbar separators use **Gray 100**; they guide scanning without
  boxing each row. Fields keep their Gray 400 boundary. Increased contrast raises
  structural rules to Gray 600.
- Calendar selection is a Gray 100 fill with a pressed date button, without an
  extra cell outline. Work item properties are quiet controls; their boundary
  appears on hover or keyboard focus.
- The agenda shows an event's time range, wrapping title and location as a single
  entry. Week and Day blocks show time, then title, then location where it fits.
  Details open beside the entry with a title, location, time, duration and description.

These structural rules take precedence over earlier Gray 400 divider references
below. Do not introduce one-off border colours or radii for individual pages.

## Materials

Geist's materials, used exactly:

| Material | Radius | Shadow | btd use |
| --- | --- | --- | --- |
| base | 6px | none | Buttons, fields, segmented control, calendar day cells, rows |
| small | 6px | none | Badges, chips, event blocks in Week |
| medium | 12px | none | Panels, figures, chart panels, the work item table, the sidebar timer card |
| tooltip | 6px | tooltip | Tooltips |
| menu | 12px | menu | Menus, popovers, the work item popover, date pickers |
| modal | 12px | modal | Dialogs, the create item dialog, confirmations |
| fullscreen | 16px | fullscreen | The inspector drawer on phones |

Surfaces on the page have no shadow: a Gray 400 border on Background 1 or Gray 100
is enough. Floating material (tooltip, menu, modal, fullscreen) uses Geist's dark
shadows, which are a 1px light hairline plus translucent black falloff:

- **menu:** `0 0 0 1px #ffffff25, 0 1px 1px #00000005, 0 4px 8px -4px #0000000a, 0 16px 24px -8px #0000000f`
- **modal:** `0 0 0 1px #ffffff25, 0 1px 1px #00000005, 0 8px 16px -4px #0000000a, 0 24px 32px -8px #0000000f`

The dialog scrim is black at 60%.

## Layout

A 4px grid. Spacing steps are 4, 8, 12, 16, 24, 32 and 48.

- 4–8px between related controls; 12–16px within a group; 24px between groups and
  as the desktop page gutter; 16px gutter on phones.
- Controls are 32px tall (40px on sign-in and on touch). Rows are 32px in dense
  tables and 40px in lists. Icon buttons are 32px square with a 16px glyph.
- The toolbar (`.btd-toolbar`) is 48px on every page: a heading-16 title or a
  breadcrumb (Work items / project, Settings / category), then 32px controls. It wraps on narrow
  screens with primary actions kept reachable.
- Prose and help text hold about 60–70 characters per line.

### The calendar shell

- **Side columns** share two widths (`--btd-list-column`, `--btd-side-column` in foundations.css),
  rakazo's own defaults so Agents lines up: the list column on the left (Calendar's days,
  Settings' categories) is 316px, the panel on the right (Dashboard's day, Calendar's event)
  384px; below 1280px they are 272px and 320px. Both are Background 1 with a Gray 400 edge.
- **Sidebar**, 272px on desktop (Mac 296px including the traffic-light inset):
  the small month, the add row, the selected day's running list of events and
  work items, the project timer card and the destinations. Background 2, with a
  Gray 400 edge toward the grid.
- **Grid** on Background 1. Month cells are separated by single Gray 400 lines.
  Week and Day share a 44px-per-hour grid with Gray 400 hour lines.
- Phones replace the sidebar with a full-width agenda and the system tab bar.

### Three panels at most

A screen holds at most three panels side by side ([PRODUCT.md](PRODUCT.md), principle 7):
navigation, a list, and the thing being worked on. Calendar is the sidebar, the agenda column
and the grid; Work items is the sidebar, the list and the inspector; Settings is the sidebar,
the category rail and the section; Agents is the sidebar, rakazo's chat list and the chat; Dashboard is the sidebar,
the feed and the day column, which gives way to the inspector when a work item opens. Popovers, menus and
dialogs float and do not count.

### One frame

Every page has the same frame, and no page changes it:

- **The sidebar** keeps the shape the owner gives it (`web/src/ui/sidebar.ts`). Its right edge
  drags between 180px and 360px; a double click goes back to 220px. Dragging past 140px, the
  fold button beside the wordmark, or ⌘\ folds it to the 56px icon rail phones use: the icon,
  one 32px icon link per page and per project with its name as a tooltip and accessible
  name, and the compact timer. It starts folded to the rail, the same on every page, until the
  owner opens it; the shape is then kept in the browser (`btd.sidebar.v2`).
- **The header** (`web/src/ui/PageHeader.tsx`) is the workspace's first row on every page: the
  page's name in heading-16, a Gray 500 slash, then what is open in Gray 900 (the date, the
  range, the project, the settings category and section, the open chat), then the page's
  actions on the right. No page has a second title, and nothing sits above the header.
- **Sections** of a settings category are Geist Tabs above its content, on every width; the
  category list holds categories only (the owner's choice, November 15, 2026). Other pages do
  not use a row of tabs for navigation.
- **Phones** (below 768px) trade the sidebar for a tab bar at the bottom, with More for the
  rest ([WEB-DESIGN.md](WEB-DESIGN.md#phones)).

## Components

### Buttons

- **Primary:** Gray 1000 fill, Background 1 text, button-14. At most one per
  surface (Start timer, Connect, Create).
- **Secondary:** Background 1 fill, Gray 400 border; hover Gray 100 with Gray 500
  border; active Gray 200.
- **Tertiary:** no fill or border, Gray 900 text; hover Gray 100 fill and Gray 1000
  text.
- **Error:** Red 800 (`#d93036`) fill, white text, for a confirmed destructive
  action. Red 700 is too light for white text.
- **Disabled:** Gray 100 fill, Gray 700 text, Gray 400 border, `not-allowed`
  cursor, and `disabled`/`aria-disabled` set. Not opacity alone.
- Busy buttons keep their width and label, add Loading Dots and announce their state.

### Fields

32px, 6px radius, Background 1 fill, Gray 400 border; hover Gray 500; focus Gray
600 border plus the focus ring. Placeholder Gray 700. Invalid: Red 900 border and a
message beside the field. Labels are persistent and sit above or beside the field.

### Clearable input

Geist's [Clearable Input](https://vercel.com/geist/clearable-input). A free-text
field shows a 22px clear button once it holds text; Escape clears it first, before
the key reaches anything else, and focus stays in the field. While empty it may show
the Kbd for the shortcut that focuses it. Disabled fields drop the clear button.

### Search input

Geist's [Search Input](https://vercel.com/geist/search-input): a Clearable Input with
a 14px magnifier prefix that becomes Loading Dots while results load. Every page's
search answers the Search shortcut (⌘K by default) and shows it as a hint while empty.
Search filters what is on the page; with no results, the empty state says so and
offers Clear search and filters.

### Task input

The one-line way to add a work item, in the calendar's left column and on the
Dashboard. It is a Clearable Input that reads a small syntax as you type. The same
syntax works in the work item list's and board's inline add row and in the Create
dialog's title, where tokens win over the group's or the dialog's own state, priority,
labels and dates:

| Token | Word form | Sets | Examples |
| --- | --- | --- | --- |
| `#word`, `+word` | `project:` `proj:` | Project, by identifier or name | `#calc`, `#BTD`, `+home`, `project:writing` |
| `~word` | `state:` `status:` | State, by name (spaces as hyphens) or group | `~doing`, `status:todo`, `~in-review` |
| `!word`, `!!`, `!!!` | `priority:` `p:` | Priority | `!urgent`, `p:high`, `!1`–`!4`, `!!` high, `!!!` urgent |
| `#word` | `label:` `tag:` | Label of that project, by name, when no project has that name | `#design`, `tag:bug-fix` |
| `@word` | `due:` | Due date | `@today`, `due:tmr`, `@fri`, `@next-week`, `due:+3d`, `@nov20`, `due:2026-11-20` |
| `^word` | `start:` | Start date, same forms as `@` | `^mon`, `start:mon` |

A `#` names a project when a project's identifier or name matches it exactly, and a
label otherwise; `label:` always means a label. Word forms ignore case.

**Repeats.** `every tue and thu until dec 8` (or `every:tue,thu until:dec8`) makes one
work item per date, each due that day. `every` takes days (`mon`…`sun`, joined by
commas, `and`, `&` or `+`), `day`, `weekday`, `week` or `month`; `until` takes the same
dates as `due:`. The series starts at the line's due date, else the calendar's selected
day, else today, and runs four weeks without `until`, at most 100 items. The preview chip
says how many it will make before Enter.

- A token starts at a word boundary, so `ana@example.com`, `C#` and a trailing `!`
  stay plain text.
- Recognised tokens get a Blue 100 highlight with a Blue 400 edge in the field and
  leave the title. A token that does not resolve (an unknown label, an archived
  project, `@someday`) gets an Amber 100 highlight and stays in the title.
- Beneath the field, a preview shows the title that will be saved and one chip per
  token: kind in Gray 900, value in Gray 1000, and a remove button that deletes the
  token from the line. Unresolved chips are amber and say why.
- The project picker beside the field sets the default project; the calendar's
  selected day is the default due date.
- Enter adds and clears the line; a refused add keeps it. While saving, the prefix
  becomes Loading Dots. The Capture shortcut (C) focuses it. Focused and empty, a
  one-line hint lists the syntax.

### Filter params

Geist's [Filter Params](https://vercel.com/geist/filter-params): a row of pills under
the Work items toolbar, backed by the URL (`?state=started&priority=urgent,high&label=design&due=overdue`)
so a filtered view survives a refresh and can be linked.

- A pill reads `Name  Value` (Gray 900 name, Gray 1000 value at 500 weight) on Gray 100
  with a Gray 400 border; its menu changes the value and × removes it. Two values
  read "A, B"; more read "A and 2 more".
- **Filter** opens a menu-material popover: search the filters, choose one, then
  search and pick its values. Multi-select values toggle with a check; arrows move
  and Enter picks.
- A suggestion is a dashed pill (Due: Overdue) that applies in one click and is not
  active until chosen. **Clear filters** removes every removable pill.
- Work item filters: State (by state group), Priority, Label (by name across
  projects) and Due (Overdue, Due today, Next 7 days, Later, No due date). They
  combine with the project picker, search and the Display options.

### Segmented control and switches

The track is Gray 100 with a Gray 400 border; segments are button-12 in Gray 900.
The selected segment is Gray 300 with Gray 1000 text and no shadow. Arrow keys,
Home and End move selection. Switches are 32×18: Gray 500 off, Gray 1000 on with a
Background 1 knob.

### Keyboard input

Geist's [Kbd](https://vercel.com/geist/keyboard-input): a 20px key cap (16px small) on
Gray 100 with a Gray 400 border, label-12 at 500 weight in Gray 900. One element per
shortcut; modifiers come from flags and show as ⌘ ⇧ ⌥ ⌃ on Apple devices and Ctrl,
Shift, Alt elsewhere. Punctuation and "or" stay outside the element.

**Shortcuts** live in one registry with defaults, and Settings › Keyboard shortcuts
lists them by group with their Kbd, a Change button that records the next key
(Escape cancels, a key already in use is refused and named), Reset per shortcut and
Reset all. Choices are kept in the browser. Keys without ⌘ or Ctrl never fire while
typing in a field.

| Action | Default |
| --- | --- |
| Search this page | ⌘K |
| Focus the task input | C |
| Open Create work item | N |
| Go to today | T |
| Previous / next day, week or month | ← / → |
| Month, week, day view | M, W, D |

### Loading dots

Geist's [Loading Dots](https://vercel.com/geist/loading-dots): three 4px dots that
pulse after a specific label ("Loading events and activity", "Adding", "Checking"),
in a polite live region. Use them for short indeterminate waits: page and panel
loads, a busy button, a search in flight. Never after a finished verb, never beside
a second animation. Under reduced motion the dots hold still at 60%.

### Pie gauge

Geist's [Pie Gauge](https://vercel.com/geist/pie-gauge): a percentage as a pie in a
ring, 16px (13px in dense rows), inheriting the text colour unless a scale's 900
step is set. It is btd's status mark:

- **Health parts:** full Green 900 when working, half Amber 900 when it needs
  attention, an empty Red 900 ring when down, an empty Gray 700 ring when unknown.
  The health header shows the share of working parts.
- **Projects in the sidebar:** the share of top-level work items closed.
- **Focus figure:** the share of screen time in focus categories.

A gauge always has its value in text or an accessible name.

### Banner

Geist's [Project Banner](https://vercel.com/geist/project-banner), full width at the
top of the page: a 16px icon, one sentence in sentence case naming the impact, and a
Title Case Verb + Noun action that resolves it. It is not dismissible, and only one
shows at a time.

- **Error** (Red 100, Red 400 rule, Red 800 action): an operation failed and needs
  doing again. "A change was not saved: …" with Reload Work Items; "Events and
  activity did not load" with Retry Calendar; "Screen time did not load" with Retry
  Screen Time.
- **Confirmation** of a destructive action replaces the browser's confirm dialog: a
  warning (Amber) or error (Red) banner with the question, Cancel and the action
  (Delete Work Item, Revoke Token, Remove Key, Disconnect Calendar, Remove Project,
  Delete Rule). A confirmation shows ahead of an error.
- **Gray:** a state that needs a step, such as a new version that needs Reload Tab.

### Badges

Small material, label-12 strong. Neutral badges are Gray 200 with Gray 1000 text;
state badges use a scale's 100 fill and 900 text. Use a badge for a state
("from server.env", "Offline"), never for ordinary metadata.

### Stage ring

The work item's state mark, read from its Plane state group: a 14px ring with a
1.5px stroke (9px in a month cell).

- Backlog and triage: dashed (2/2), Gray 900.
- Unstarted: open, Gray 900, or the urgency colour when urgent.
- Started: Amber 700, right half filled.
- Completed: a Green 700 disc with a Background 1 check.
- Cancelled: a Gray 700 disc with a Background 1 cross.

One click marks the item done or reopens it. The ring always has an accessible
name stating the state.

### Importance bars

Three rising bars (31%, 53% and 75% of a 12px box, 1px radius). Lit bars are
Purple 900; unlit are Gray 500. Plane's urgent lights three, high two, medium one;
low and none draw nothing. The level is in the accessible name.

### Work items

- **In a month cell:** a 9px ring and one line of label-12 title in Gray 1000,
  struck through and Gray 900 when finished.
- **In the day list:** a 13px ring; the title in label-14, up to three lines; the
  key in label-13-mono and the project in label-13, both Gray 900; the due date in
  its urgency colour when it differs from the listed day; importance bars.
- Events and work items share the list and differ by their mark: a calendar-colour
  dot or bar for an event, a ring for a work item.
- **Table:** one medium-material panel, 32px rows, sticky 28px group headers in
  label-12 strong on Gray 100, fixed Tag and Due columns. Numbers and durations
  right-align with their headers.
- **Board:** cards on Gray 100 with a Gray 400 border, base radius, 12px inset.
- **Popover and inspector:** menu material, 340px on the Mac. The key and an
  editable title lead, then one Properties list (State, Priority, Labels, Start
  date, Due date, Parent: icon and name on the left, the value on the right), the
  description, sub-work items, a History block for created and updated, and
  Activity. Each property saves as it changes. A refused change shows in Red 900 above
  the footer and the field returns to its value.

### Calendar

- **Month:** cells on Background 1 split by single Gray 400 lines, 8px inset.
  Days outside the month have Gray 900 dates. Today is a 24px Gray 1000 disc with
  Background 1 text. The selected day is Gray 100 without an extra outline.
  Cell rows (event dot, title, time when the cell is wide enough; ring and title
  for work items) fill to the cell's capacity, then "+N more". Past days end with a
  footer over a Gray 400 line: screen time and the day score.
- **Week and Day:** event blocks are small material, filled with the calendar
  colour at 24% over Background 1, with a 2px left bar of the full colour and
  Gray 1000 titles. The now line is Blue 700. A 3px category strip runs down each
  day's left edge.
- **Small month:** label-12 dates in 32px cells; a 3px Gray 900 dot under days that
  hold events or due items; today and selection as in Month.

### Project timer

The elapsed time is `HH:MM:SS` in tabular heading-24 (heading-32 in the full timer
view), with the session's title beneath in label-13. Running shows a Green 700 dot
labelled "Running"; paused shows Amber 700 labelled "Paused". Pause, Resume and Stop
are 32px icon buttons; Start is the surface's primary button. Offline and recovery
views freeze at confirmed time and say so. See [PROJECT-TIMER.md](PROJECT-TIMER.md)
for behaviour.

### Screen time

The day view answers "where did the time go" in one panel: a tree of activities
beside a vertical timeline of the day.

- **Header:** "All activities: 2h 24m" in heading-16, a Range chip when part of the
  day is selected, and a segmented control: **Unified** (app › site, page or
  document › window title), **By category** (category above that) and
  **Chronological** (the day's blocks in order, each with its apps beneath).
- **Tree:** 32px rows; the duration right-aligned in a 56px tabular column, then a
  chevron, a 16px icon (app icon, category swatch, link or document glyph) and the
  label. Details (sites, documents, titles) are copy-13 Gray 900. Each level indents
  16px and shows eight children before "Show N more". The first three top-level rows
  start open.
- **Timeline:** on Background 2, 56px per hour from the hour before the first
  activity, with Gray 400 hour rules and label-12 hours. Lanes, left to right: an
  8px category strip, app icons for runs of two minutes or more, activity blocks
  (the block's category at 18% with a 2px bar of the full colour and its summary in
  label-12), and projects when attribution exists (the project's colour at 22%). The
  now line is Blue 700.
- **Selecting:** choosing a block or an hour label narrows the tree to that range
  and outlines the block in Gray 1000; choosing it again, or the chip's ×, shows
  the whole day. The panel is 680px tall with both columns scrolling; below 1024px
  the timeline drops under the tree.
- Week and Month keep the day-by-day chart and the busiest apps, windows and sites.

### Figures and charts

- **Figures** sit in one row as peers with no box of their own: label-12 Gray 900
  label, heading-24 tabular value, label-12 detail. One medium panel may hold the
  row when it needs a boundary; individual figures are never separate cards.
  A clickable figure has a hover fill and a selected state.
- **Charts** use Geist's colour scales at step 700, direct labels instead of
  legends where they fit, label-12 axes in Gray 900, Gray 400 gridlines, and a
  heading-16 title that says what to notice. Bars start at zero and share one
  scale. Each chart has a table or text alternative.
- **Tables** use a semantic `<table>`: label-12 strong Gray 900 heads with a Gray
  400 rule beneath, label-14 cells, 40px rows. Text columns left-align; numeric
  columns right-align, headers included. The first column is a row header.

### Settings

Seven destinations, grouped by what the person wants to do:

| Destination | Sections |
| --- | --- |
| General | Account; Downloads; Keyboard shortcuts |
| Projects & time | Projects; Time attribution; Mac recorder |
| Calendar | Google connection, OAuth client and visible calendars |
| Reports & brief | Day reports (yesterday's page, redar's token); Daily Brief (today's status, time zone) |
| Agents | Rakazo's own settings sections, as rakazo lists them; Instance |
| Access & API | Access tokens; API reference |
| About | Version, updates and health |

Settings shares the calendar's 12px workspace with a quiet category rail.
Category navigation shows names only, without descriptions. Sibling
sections use Geist Tabs, with arrow, Home and End keys and a labelled panel.
Category and section are URL parameters; earlier saved categories map to their
new destinations. Find a setting searches category names, descriptions and keywords.
Phones use a labelled Select for categories instead of a horizontal strip; the section tabs
stay above the content and scroll sideways when they do not fit.

Related controls use Geist Fieldset panels: a 16px heading, generous 20px row insets,
14px labels and 13px / 20px help. Controls move below the label when the fieldset is
narrow; this follows its own width, not the viewport. Boolean settings use Toggle;
state metadata uses Badge; results use Note; copying uses Copy Button with explicit
success or refusal feedback. Project summaries keep identity and color together, with secondary actions in a
menu. Names and identifiers edit in a full-width section below the summary with
Save and Cancel. Secrets remain write-only and are shown once after creation.

Task list group headers are inset 8px and rounded 6px, rather than square bands
meeting the outer panel edge. Row hover surfaces have the same inset and radius.
Main navigation uses spacing between sections instead of divider lines.

### Agents

The Agents tab is rakazo's own UI in btd's skin, not a btd component. The skin changes only
rakazo's theme tokens, fonts and radius ([RAKAZO.md](RAKAZO.md)): Geist type, Geist dark
surfaces and text, Blue for links and focus, Green for the working dot, Red for
destructive actions. Your messages keep each bot's own colour, which rakazo darkens until
white text reads clearly; bot replies stay on the neutral surface. Rakazo's sidebar takes Background 2 (`--sidebar`), so it continues btd's rail
as one sidebar (see Three panels at most). Do not restyle rakazo's components from btd. Their
layout follows rakazo, which keeps the skin intact across rakazo's updates. The one exception
is rakazo's settings inside Settings › Agents, where `embed.css` hides rakazo's own nav and
close button through the hooks listed in RAKAZO.md. When a Geist value changes in
`web/src/foundations.css`, change it in the skin too.

### Dashboard

The dashboard is the add row, the figures and the Focus feed, with the shared right column (`--btd-side-column`) on its right
from 1024px (`web/src/ui/dashboard/Aside.tsx`). The column is drawn as Calendar's day column and
rakazo's chat list: Background 1 with a Gray 400 edge, sections divided by single lines, each with a
Gray 900 heading and a link to its page. It holds today's events (past ones dimmed, Join for a
meeting still to come), today's screen time with Day report, this week's time by project, and the
tags on open work items: projects first as the add row's `#tag` names them (`#ip`), then labels,
each opening Work items on that project or filtered to that label. The header spans the feed and the
column. When a work item opens, the inspector takes the column's place.

### Tooltips

Every `title` in btd shows as Geist's tooltip (`web/src/ui/Tooltips.tsx`), never the browser's.
It appears 450ms after the pointer settles and at once for the next one within 600ms, and at once
on keyboard focus. In the folded sidebar it sits to the right of the icon; elsewhere below the
element, or above it when there is no room. Text cut off by `truncate` or a line clamp shows in
full, so a truncated title needs no `title` of its own. In the open sidebar the page names are
visible, so their links carry no tooltip.

### Context menus

A right-click never shows the browser's menu (`web/src/ui/menu/`). It shows btd's menu for what
was clicked, in Propel's menu material, or nothing when nothing applies. Shift+F10 and the menu
key open it at the focused element. Rows are title case, with keys at the end; a destructive row
is red and asks first, as its button does. Submenus hold a property's choices, with the current
value at the end of the parent row.

| What is right-clicked | Menu |
| --- | --- |
| A work item: dashboard row, list row, board card, calendar entry, agenda line | Open · Mark Done or Reopen, Move to Today (overdue), Start or Stop Timer · State ›, Priority ›, Due Date › (Today, Tomorrow, Next Week, No Due Date), Labels › (ticks stay open) · Copy Link, Copy Key, Copy Title · Archive (when done), Delete |
| A calendar event | Join Meeting, Open in Google Calendar · Add as Work Item (due that day, then opened) · Copy Title, Copy Time, Copy Location, Copy Link |
| A calendar day: month cell, week column, all-day cell, agenda day | Add Work Item on that day · Show Day, Show Week, Show Month · Go to Today |
| A work item group header | Add to the group · Collapse or Expand Group, Collapse Other Groups, Expand All Groups |
| A dashboard figure | Show those items or Back to Focus · Open in Work Items |
| A screen-time activity block | Show This Range or the Whole Day · Count App Toward › project · Copy Summary, Copy Time |
| A screen-time hour | Show This Hour, or the Whole Day |
| An activity row: app, site, folder, title | Count it Toward › project (a rule from the shown day) · Copy Name, Address or Path, Copy Time |
| A day in the week or month chart | Show This Day · Day Report |
| A sidebar page | Open, Open in New Tab, Copy Link · Collapse or Expand Sidebar |
| A sidebar project | Open · Start Timer · Copy Key, Project Settings · the sidebar |
| The running timer | Pause or Resume, Stop · Open Work Item |
| A text field | Undo, Redo · Cut, Copy, Paste · Select All, each enabled only when it can act |
| A link to another site | Open Link · Copy Link Address |
| Selected text | Copy · Add as Work Item (in the dashboard's add project) · then the page's menu |
| Blank space | The page's own: Dashboard adds, picks what the feed shows and refreshes; Work items adds and holds the Display choices; Calendar goes to today, pages and switches view; Screen time goes to today, pages, switches period and colouring, opens the report and refreshes. Every page ends with Collapse or Expand Sidebar, Reset Sidebar Width and Reload btd |
| Inside Agents | Rakazo's own menus for chats and bots. Elsewhere btd's skin adds a small menu: Copy Message, Copy for selected text, Open and Copy for links and images, the edit commands in fields, else Back and Reload ([RAKAZO.md](RAKAZO.md#right-click-in-the-frame)) |

### Feedback

- **Banner** for anything that needs resolving: failed operations, confirmations,
  a required reload (see Banner).
- **Toast:** menu material, label-14, bottom corner, for transient notices that need
  nothing (an update that will apply itself when idle).
- **Notes in place:** a settings row's result in label-12: Green 900 when saved,
  Red 900 when refused.
- **Empty, loading and offline states** say what is happening and offer the next
  action. Loading uses Loading Dots with a specific label, never a blank panel.

## Motion

Default to stillness. Motion only explains a change of state, and only `opacity`
and transforms move, so it stays on the compositor:

- Curves are tokens in `foundations.css`: `--btd-ease-out`
  `cubic-bezier(0.23, 1, 0.32, 1)` for entering and leaving, `--btd-ease-in-out`
  `cubic-bezier(0.77, 0, 0.175, 1)` for movement on screen, `--btd-ease-drawer`
  `cubic-bezier(0.32, 0.72, 0, 1)` for panels. No overshoot.
- 150ms for hover and colour changes. Buttons and filter pills press to 0.97 over
  160ms.
- Menus and popovers fade and scale from 0.96 out of their trigger over 150–200ms;
  dialogs fade and rise 4px over 200ms. The work item inspector slides in 24px over
  300ms; the update toast rises from below over 300ms; banners fade in and drop 6px
  over 200ms, and a warning's or an error's icon scales in from 0.5 once as it lands.
- Exits leave the way they came, faster: the day report dialog and a banner over 150ms, the
  work item inspector and the calendar's event panel over 180ms (`usePresence` keeps them
  that long). Menus, popovers and Create work item still close at once.
- Selection indicators (segmented control, switch, the sidebar's current-page
  highlight, the settings tab underline) slide 200ms (`--btd-ease-in-out`).
  Sidebar links press to 0.97 like buttons.
- Choosing a page in the sidebar fades the new page in over 240ms and moves it 12px the way
  the highlight travelled: up from below for a page further down, down from above for one
  further up. The move leaves no transform behind, so the fixed inspector keeps its anchor.
  A settings category or tab fades and rises 4px over 200ms. The view shown on load never
  animates. A work item's state
  icon settles from 0.6 over 200ms when its state changes, never on load.
- A work item whose change moves it to another group glides there over 300ms
  (`--btd-ease-in-out`), as a View Transition scoped to the list or board; the rest
  of the list snaps. A work item created in this tab rises 8px into place over 200ms
  and fades a Gray 200 highlight over 600ms. The inline draft row fades in from 4px
  above over 150ms. A timer started in this tab scales in from 0.96 over 200ms.
- The calendar pushes to the next or previous page: a still copy of the old page leaves by one
  side while the new one follows it in from the other, 360ms (`--btd-ease-drawer`). A two-finger
  swipe drags the page with the fingers until it turns at 60px, and the push carries on from
  there; a swipe that stops short settles back over 200ms. Turning again within 180ms (held
  arrow keys) is instant. A change of calendar view morphs (calendar/motion.ts).
- A date in the page header (Calendar, Screen time) slides in 10px from the side it came from
  over 240ms. Screen time's body does the same over 16px when its period turns.
- Content that takes the place of a loading note rises 4px and fades in over 260ms: the page
  after "Loading your workspace" (12px, as a page switch), the dashboard's events and screen
  time, a screen time period, and calendar events that load after their page is showing.
  Content already here when its page opens does not animate.
- Screen time's charts draw themselves when a period is first shown: the category bar and
  each list bar from their start over 600ms (list rows 22ms apart), each day's column up from
  its baseline over 500ms (14ms apart). The minute's refresh does not redraw them, and the
  figures are there at once.
- A loading note still waiting after five seconds adds a hairline with a light passing along
  it and a line saying the wait is long, or that the device is offline.
- Layout view switches, filtering, group collapse and rows already on the page are instant.
- No scroll reveals, no pulsing indicators.
- Reduced motion turns every transition into a 100ms opacity change.

## Accessibility

- Text meets WCAG AA: Gray 900 on Background 1 is 7.7:1 (6.7:1 on Gray 100); the
  Gray 700 placeholder is 6.1:1.
- Colour is never the only signal; every ring, bar, dot and badge has a text
  equivalent.
- Landmarks, one `h1` per page, ordered headings, native controls, semantic
  tables and labelled icon buttons.
- `prefers-contrast: more` raises borders to Gray 600 and secondary text to Gray
  1000. Forced colours use system colours throughout.
- Touch targets are 40px on phones.

## Platforms

### Web

Propel supplies components and Tailwind utilities; btd maps Propel's semantic
variables and type roles onto the Geist values above. See
[WEB-DESIGN.md](WEB-DESIGN.md).

### Mac and iPhone

SwiftUI draws the same system: flat Background 1 and Background 2 surfaces, Gray
400 borders, Geist Sans and Geist Mono bundled in BtdUI, the same type roles in
points and the same meaning colours. btd draws no glass, blur or vibrancy of its
own. Chrome the operating system draws (the iOS tab bar, Mac menus, sheets, the
menu bar extra's window frame) stays native. Reduce Motion and Increase Contrast
map to the rules above.

## Implementation status

- **Web:** follows this document (tokens, type roles, Geist fonts, materials).
- **Mac and iPhone:** not yet converted. `Theme.swift` still holds the earlier
  Linear Dark and interfere tokens with SN Pro, and `Glass.swift` the Liquid
  Glass surfaces. Converting them to the tokens above is outstanding work; until
  then this document is the target, not a description of the native apps.
