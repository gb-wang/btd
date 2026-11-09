<!-- Copied from the bkemo reference project. Paths describing shipping clients belong to bkemo until ported here. -->

---
name: btd
description: A calm native control panel for one person's tasks and screen time, on a flat Linear Dark canvas, with Liquid Glass kept for navigation and emphasis.
colors:
  ground-ink: "#111319"
  ground-floor: "#0c0d11"
  glass-shade: "rgba(255, 255, 255, 0.04)"
  glass-shade-airy: "rgba(255, 255, 255, 0.02)"
  glass-button-tint: "rgba(255, 255, 255, 0.10)"
  fallback-panel: "#191a1b"
  fallback-edge: "rgba(255, 255, 255, 0.12)"
  hairline-header: "rgba(255, 255, 255, 0.09)"
  hairline-row: "rgba(255, 255, 255, 0.06)"
  column-wash: "rgba(255, 255, 255, 0.02)"
  column-wash-target: "rgba(255, 255, 255, 0.06)"
  nav-active: "rgba(94, 106, 210, 0.22)"
  ink: "#f7f8f8"
  ink-silver: "#d0d6e0"
  ink-quiet: "#8a8f98"
  indigo: "#5e6ad2"
  violet-text: "#7170ff"
  status-doing: "#27a644"
  urgency-soon: "#f2c94c"
  urgency-today: "#f2994a"
  urgency-overdue: "#eb5757"
  importance-1: "#9aa1f5"
  importance-2: "#7170ff"
  importance-3: "#c084fc"
  tag-1: "#6474d4"
  tag-2: "#4f9d8f"
  tag-3: "#8d7ccc"
  tag-4: "#b8659a"
  tag-5: "#3f9fc4"
  tag-6: "#5aa36a"
  tag-7: "#a35fb8"
  category-code: "#3987e5"
  category-research: "#c98500"
  category-communication: "#d55181"
  category-browsing: "#1f9a3f"
  category-leisure: "#9085e9"
  category-utilities: "#829aab"
typography:
  dial:
    fontFamily: "SN Pro, system-ui, sans-serif"
    fontSize: "32px"
    fontWeight: 510
    lineHeight: 1
    fontFeature: "\"tnum\""
  figure:
    fontFamily: "SN Pro, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 590
    lineHeight: 1
    fontFeature: "\"tnum\""
  wordmark:
    fontFamily: "SN Pro, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 590
    lineHeight: 1.2
  title:
    fontFamily: "SN Pro, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 590
    lineHeight: 1.3
  card-title:
    fontFamily: "SN Pro, system-ui, sans-serif"
    fontSize: "13.5px"
    fontWeight: 510
    lineHeight: 1.3
  body:
    fontFamily: "SN Pro, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: "SN Pro, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 510
    lineHeight: 1.3
  chip:
    fontFamily: "SN Pro, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 510
    lineHeight: 1.2
  meta:
    fontFamily: "SN Pro, system-ui, sans-serif"
    fontSize: "11.5px"
    fontWeight: 400
    lineHeight: 1.3
  caption:
    fontFamily: "SN Pro, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1.3
rounded:
  bar: "2px"
  nav-item: "8px"
  control: "8px"
  day-cell: "8px"
  card: "12px"
  header: "16px"
  note-card: "16px"
  panel: "16px"
  pill: "9999px"
spacing:
  chip-gap: "4px"
  sm: "8px"
  md: "12px"
  board-gap: "12px"
  panel-inset: "16px"
  section: "16px"
  page: "24px"
components:
  button-primary:
    backgroundColor: "{colors.indigo}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
  button-glass:
    backgroundColor: "{colors.glass-button-tint}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
  chip-tag:
    textColor: "{colors.ink}"
    typography: "{typography.chip}"
    rounded: "{rounded.pill}"
    padding: "0 10px"
    height: "28px"
  chip-tag-selected:
    backgroundColor: "{colors.indigo}"
    textColor: "{colors.ink}"
  panel:
    backgroundColor: "{colors.glass-shade}"
    rounded: "{rounded.panel}"
  panel-header:
    textColor: "{colors.ink}"
    typography: "{typography.title}"
    padding: "0 16px"
    height: "42px"
  window-header:
    backgroundColor: "{colors.glass-shade}"
    textColor: "{colors.ink}"
    typography: "{typography.title}"
    rounded: "{rounded.header}"
    padding: "0 18px"
    height: "48px"
  capture:
    backgroundColor: "{colors.glass-shade}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.header}"
    padding: "12px"
  task-row:
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    padding: "0 14px 0 0"
    height: "40px"
  board-card:
    backgroundColor: "{colors.glass-shade}"
    textColor: "{colors.ink}"
    typography: "{typography.card-title}"
    rounded: "{rounded.card}"
    padding: "12px"
  board-column:
    backgroundColor: "{colors.column-wash}"
    rounded: "{rounded.panel}"
    padding: "10px"
  figure:
    backgroundColor: "{colors.glass-shade}"
    textColor: "{colors.ink}"
    typography: "{typography.figure}"
    rounded: "{rounded.panel}"
    padding: "16px"
  nav-item:
    textColor: "{colors.ink-silver}"
    typography: "{typography.body}"
    rounded: "{rounded.nav-item}"
    padding: "0 10px"
    height: "34px"
  nav-item-active:
    backgroundColor: "{colors.nav-active}"
    textColor: "{colors.ink}"
  day-cell:
    backgroundColor: "{colors.column-wash}"
    rounded: "{rounded.day-cell}"
    padding: "6px"
---

# Design System: btd

## Overview

**Creative North Star: "The Glass Control Panel"**

btd is a control panel that floats. The window runs edge to edge with a see-through title bar; behind everything lies the flat Linear Dark canvas (#08090A), so nothing behind the work moves or competes with it. Navigation and emphasis (sidebar card, project timer, capture box, notices) float as Liquid Glass; content (figures, panels, board cards) sits on flat panels with hairlines. It is still read in five seconds: the Mac Dashboard leads with a dense task table beside one glass inspector for the task in focus, and Screen time opens on its figures.

The world replaces the earlier Linear Dark system (bkemo, through 2026-10-26), which banned Liquid Glass outright. Approved by the owner on 2026-10-27. What carries over unchanged: SN Pro at 510 and 590, the stage ring, importance bars, the warm urgency and cool importance families, one indigo action colour, the seven tag roster colours and the five screen-time category colours. What it refuses on both sides: the flat near-black Linear slab, and decorative glassmorphism (frosted cards for their own sake, coloured glows, glass stacked on glass).

macOS and iOS share task controls, colors and screen styles through BtdUI. iOS uses native navigation stacks, grouped lists and the system glass tab bar.

**Key Characteristics:**
- One flat ground is the only ground: black on the Mac, the Linear Dark canvas on iOS. It never moves or carries colour.
- Glass is reserved for navigation and emphasis: the sidebar card, the project timer card, the capture box, notices, switches and buttons. The page header sits directly on the ground.
- Content (panels, figures, task cards, charts) sits on flat surfaces: an 18% black wash with a 7% hairline and no shadow.
- Inside a surface, structure is hairlines and washes, never glass.
- Colour carries meaning only: indigo for action and done, warm for urgency, cool for importance, green for doing, roster colours for tags.
- Reduce Transparency turns every glass and flat surface into a solid elevated panel with a 12% hairline.

## Colors

A dim blue-plum ground under neutral glass, with the same small, strictly separated meaning colours as before.

### Primary
- **Linear Indigo** (indigo): carried over. The one glass-prominent action per surface (the capture send arrow, project timer Start or Stop), the done ring, the timer running indicator, the selected tag chip tint (55%), and the active nav item at 22% (nav-active).
- **Interactive Violet** (violet-text): indigo as a stroke or text where it must read on glass; the selected calendar day's outline at 60%.

### Secondary
- **Doing Green** (status-doing): the half-filled doing ring. In progress, nothing else.

### Tertiary: priority, tags, categories
- **Urgency, warm, automatic** (urgency-soon, urgency-today, urgency-overdue): open rings, due dates, the Overdue figure, the 6px dot on a tag chip showing its most pressing task, and the List group headings. Never on done tasks.
- **Importance, cool, chosen** (importance-1, -2, -3): only as three rising bars.
- **Tag roster** (tag-1 to tag-7): a 3px capsule ribbon beside a tag name, and the tint of that tag's clear-glass chip (26%, 35% in the header filter chip).
- **Calendar colours** (from Google): a 6–8px dot before an event title, and the 24% fill with a 55% edge of a Week event block. Titles stay in ink; calendar colour never tints text or a whole cell.
- **Screen-time categories** (category-code, -research, -communication, -browsing, -leisure, -utilities): stacked hour bars, the category bar, category dots and timeline ribbons. Nowhere else. Utilities uses a muted blue-gray, distinct from Other's warm neutral; it is a neutral activity category, not focus or distraction. Existing category colors keep their meaning.

### Neutral
- **Ground** (ground-ink, ground-floor): Mac and iOS use the flat Linear Dark canvas. The browser uses one near-neutral ink tone shifting to ground-floor from top to bottom. No hue washes, no mesh, no motion.
- **Glass shade** (glass-shade on panels, glass-shade-airy on clear pieces): the only tint a surface glass gets. Glass buttons tint white instead (glass-button-tint).
- **Hairlines**: hairline-header under a panel header, hairline-row between task rows.
- **Washes**: column-wash for board columns and calendar day cells (8% when a day is selected), column-wash-target while a card is dragged over a column.
- **Ink**: ink for text and figures, ink-silver for labels, counts, details and dates without urgency, ink-quiet for done tasks and inactive marks.
- **Fallback** (fallback-panel, fallback-edge): the solid panel and edge that replace glass under Reduce Transparency.

### Named Rules
**The Two Families Rule.** Warm means urgent and is never chosen by hand; cool means important and is always chosen. Neither stands in for the other, and neither decorates.

**The One Prominent Rule.** Each surface has at most one glass-prominent indigo button; every other button is neutral glass tinted white 10%.

**The Quiet Ground Rule.** The ground is the flat Linear Dark canvas. No gradient, no motion, no hue. Content surfaces step up to the panel tone with an 8% hairline.

## Typography

**Display Font:** SN Pro (bundled Regular / Medium / Semibold; system-ui fallback)
**Body Font:** SN Pro

**Character:** Carried over unchanged: one family at a working size, 510 for labels and 590 for titles and figures, nothing bolder. Numbers are tabular wherever they change.

### Hierarchy
- **Dial** (510, 32px, tabular): the project timer's elapsed time, without a countdown ring. The only type above 24px.
- **Figure** (590, 24px, tabular): figure values and the screen-time total; the compact sidebar timer uses 24 at 510.
- **Wordmark** (590, 18px): the name at the top of the sidebar card.
- **Title** (590, 13px): window header, panel headers, board column names.
- **Card title** (510, 13.5px): board card titles, up to two lines.
- **Body** (400, 13px): task rows, nav items, the capture field, panel text.
- **Label** (510, 12px): figure labels, the Tags heading, header filter chip.
- **Chip** (510, 12.5px): tag chip names; the count beside them is 12/510 silver.
- **Meta** (400, 11.5px): figure details, tags and due dates on rows and cards.
- **Caption** (400, 11px): timer status, chart axes, side counts. 11px is the floor.

### Named Rules
**The Sentence Case Rule.** Labels, table headers and section names are sentence case with no added tracking. Decorative emoji never lead a label; emoji appear only as day-report content (badges, period marks).

**The Small Type Rule.** Working type tops out at 24px; the timer dial (32px) is the single exception. Hierarchy comes from weight, ink and hairlines, not size.

## Layout

An edge-to-edge window. A 218px sidebar column (12px side insets, 40px top to clear the traffic lights) holds three floating pieces stacked with 16px gaps: the nav card, the free-floating tag chips (6px gaps, wrapping), and the compact timer pinned to the bottom. Beside it, a floating 48px header (24px side inset, 40px from the top) sits over a scrolling page with a 24px gutter and a soft top scroll edge.

Rhythm sits on a 4px grid: 16px between sections and side-by-side panels, 12px between figures, in figure grids and between board columns, 16px inside panels. Rows are 40px, panel headers 44px, nav items 32px, chips and search 28px. The Dashboard is a figure row, the capture box, then a grouped ranked task feed beside a side column (project timer, screen time). The feed has Overdue, Doing, Due today, Next 7 days, Important, Older overdue and Worth a look headers ordered by their highest task score, compact 40px rows, hidden priority ranking and a feed explanation control. Urgent groups are never truncated; recommendations expand inline. The figure row is not a row of equal cards: Overdue and Due today share one wide lead card (two columns, 24px figures, split by a hairline), followed by three compact cards (20px figures). Below 900px the lead spans the full width above the three compact cards.

## Elevation & Depth

Depth is material, not tone. Glass pieces sit on the canvas, separated by refraction and one ambient shadow; content panels are flat; everything inside a piece is flat. Nearby pieces share a glass container (8px spacing) so they blend when they move close. The sidebar, header and each navigation destination own separate sampling containers, so offscreen pages cannot contribute glass to Settings. Under Reduce Transparency, depth falls back to the old tonal step: a solid elevated panel with a 12% hairline and no shadow.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 12px 24px rgba(0,0,0,0.22)`): every floating glass surface, panels to timer. The only shadow in the system.

### Named Rules
**The One Layer Rule.** Glass surfaces never nest. A panel's contents (rows, columns, day cells) use hairlines and white washes; only controls (glass buttons, the search field, a filter chip) may be glass inside glass. Board cards are glass because their column is a wash, not glass.

**The Fallback Rule.** Every glass surface must read correctly as fallback-panel with fallback-edge. If it depends on the ground showing through, it is decoration.

## Shapes

Continuous corners that step down with size, with nested corners equal to the outer corner minus the padding between them: panels, figures and the capture box 16px, board cards and the toast 12px, calendar day cells, nav items, fields and browser buttons 8px. Native glass buttons and the native switch bar keep the system capsule; in the browser, buttons, fields, tag chips and the segmented control are 8px, not capsules. Status stays round: rings are circles, importance bars are 1px-rounded in a square box, chart bars are 2px.

## Components

### Buttons
Native glass, quiet by default.
- **Primary:** system glass-prominent tinted indigo; one per surface (send arrow in capture, Start or Stop in the project timer).
- **Neutral:** system glass tinted white 10% (search, reset, play in the compact timer, Today in Calendar).
- **Motion:** state changes ease on (0.23, 1, 0.32, 1) over 0.18–0.22s, 0.15s under Reduce Motion. Pointer navigation and view switches fade the new content in with an 8pt rise while the old content only fades. A switcher animates its own indicator, never the content below it. Selecting a row crossfades the inspector over 0.12s. Flat controls scale to 0.97 when pressed. Keyboard shortcuts, data ranges and calendar paging stay instant.

### Mac task content
- **Task table:** one flat `#111111` surface, 12px radius, 0.5px 7% hairlines, 32px rows, 28px group headers and fixed Tag and Due columns. It uses the system font and the tokens in `docs/interfere/DESIGN.md`; btd's meaning colours stay. Row menus mount on hover, selection, keyboard focus or VoiceOver.
- **Glass inspector:** the Dashboard's one regular glass panel, holding the task in focus and the one prominent action, Start timer. Selecting a row fills it; Open goes to the editor. Calendar and screen time sit beneath it as flat widgets that link to their pages.
- **Sidebar timer:** idle, a quiet "No timer running" row. Running, the full elapsed timer.
- **Confirmation:** important decisions use a centered glass popup with a 32% black scrim. Delete and finishing a parent task use it; Cancel is neutral glass and the action is prominent.

### Chips
- **Tag chip:** a 28px capsule of clear, interactive glass tinted with the tag's roster colour at 26%; name in ink, open count in silver, an optional 6px urgency dot leading. Chips sit straight on the canvas with no card behind them.
- **Selected:** the tint becomes indigo at 55%.
- **Header filter chip:** 24px clear-glass capsule at 35% roster tint with `#tag` and a clear button.

### Cards / Containers
- **Panel:** regular glass, 20px, Float shadow; a 42px header (title, silver count, trailing control) over a 9% hairline.
- **Figure:** a glass panel holding label, 24px value and one detail line, 16px inset; clickable figures filter the panel below.
- **Board column:** 2% wash at 20px, 6% while targeted; holds 14px glass cards with 12px inset. An empty column shows a dashed 10% outline.

### Inputs / Fields
- **Capture box:** 16px glass bar with a compact editable line ("Add a task to Backlog"), prominent send action and a quiet stage indicator. Completed date and importance expressions become highlighted inline blocks, each deleted as one unit with Backspace/Delete. Dates use warm urgency ink; importance uses its cool family. Only newly recognized blocks receive brief 180–220ms feedback; reduced motion removes travel. Syntax examples live in on-demand help rather than the empty composer. See [task-capture](CAPTURE.md).
- **Search:** a 220px, 28px clear-glass capsule that slides into the header.

### Navigation
- **Sidebar card:** a 20px glass card with the wordmark and date, then 34px items (18px SF Symbol, title); active gets the 22% indigo wash and full ink, inactive is silver.
- **Switchers:** one shared `GlassSwitchBar` for task views, filters, date ranges,
  Words and Settings. The project timer has no focus/break mode switcher. A native regular Liquid Glass selection
  lens moves between the segments using one stable effect identity. The track
  is a recessed wash with a quiet edge, never a second layer of glass. Labels
  belong to the glass view itself so the system keeps them above the material.
  Reduce Motion changes selection without travel; Reduce Transparency and
  Increased Contrast use a solid selection with a defined edge. Buttons expose
  selected state, keyboard focus and an adjustable accessibility group.
- **Settings:** a destination inside the main window, sharing its sidebar,
  floating header and scrolling ground. Sidebar Settings, Command comma, the
  app menu and menu bar action all use the same destination. Done or Escape
  returns to the previous page, retaining its view and filters. A category
  sidebar groups Account, General, Project timer, Screen time, Sync, Security & API
  and About beside a full width detail pane. Account uses the verified username
  and an explicit session status; numeric database account ids are not labels.
- **Toast:** a 40px capsule of regular glass at 20% black with Undo, bottom centre, gone after 5s.
- **iOS:** the system glass tab bar.

### Stage Ring
Carried over: a 14px ring with a 1.5px edge. Backlog dashed (2/2), To do open (urgency colour when urgent), Doing green with the right half filled, Done a filled indigo disc with a white check. One click advances it; the context menu "Move to…" sets any stage.

### Importance Bars
Carried over: three rising bars (31%, 53%, 75% of the box), `level` lit in its violet, the rest at 22%.

### Task Row
The shared line: a 40×40 hit area around the ring, title (strikethrough and quiet when done), importance bars, tag ribbon and name, due date in its urgency colour right-aligned. 40px, separated by 6% hairlines.

### Project timer
An elapsed `HH:MM:SS` dial with the current task title and explicit server state.
The task is the project; tags retain their existing grouping meaning. There is no
countdown ring, focus/break switcher, session target or reset action. The dashboard
and compact glass sidebar card open one shared timer flow for selecting/creating
a task, Pause/Resume, Stop, completion and work-session history. The menu bar opens
the same flow and displays the same elapsed time. Offline/recovery views freeze at
confirmed time and explain end correction rather than silently continuing.
Session editing preserves pauses as separate work intervals and distinguishes
intentional task time from screen activity. See [project-timer](PROJECT-TIMER.md)
for the authoritative behavior.

### Browser settings
A 200px category rail (sentence-case group labels at 11/590 quiet, 32px items, the active one on the 22% indigo wash) beside one page: an 18/590 title with a one-line description, then grouped flat surfaces of rows. A row is the label (13/510) and help (12 quiet, 60ch) on the left and its control on the right, 56px minimum, split by 6% hairlines. Below 560px of row width the control drops to its own full-width line. Toggles are 36×20 switches (indigo when on) on native checkboxes; values from the server environment carry a small "from server.env" badge; secrets show only "Set · ends abcd".

### Calendar
Month cells are 122px washes (8px corners): the date (today on an indigo disc), the brief's weather glyph and high in silver (forecasts at 70%), up to four 15px rows (event dot, title, start time when the cell is at least 132px wide; stage ring and title for tasks; finished tasks quiet and struck through), "+N more", and for past days a footer over a 5% hairline with screen time and the score dot. Week is a 44px-per-hour grid with a 3px category strip on each day's left edge and an indigo now line. The 340px inspector switches Day and Brief with the shared switch bar; sections are 16px inset with 12/590 titles and hairlines between them. The brief keeps btd's own tokens: the daily accent palette was dropped.

## Do's and Don'ts

### Do:
- **Do** float only navigation and emphasis pieces as glass, with the Float shadow and its size's corner (16 / 12 / 8); content goes on flat panels.
- **Do** keep the ground a flat Linear Dark canvas.
- **Do** give every glass surface a solid fallback (fallback-panel, 12% edge) under Reduce Transparency.
- **Do** use neutral glass buttons tinted white 10% everywhere except the one primary action.
- **Do** colour urgency only from the due date and importance only from `!` marks, as before.
- **Do** open overview screens with a row of glass figures.

### Don't:
- **Don't** nest glass surfaces; inside a panel use hairlines and washes.
- **Don't** tint panel glass with colour; only chips take roster or indigo tints.
- **Don't** add glows, coloured shadows, or a second shadow; Float is the only one.
- **Don't** put more than one glass-prominent indigo button on a surface.
- **Don't** set working type above 24px except the timer dial, or heavier than 590.
- **Don't** return to the flat Linear slab: no opaque near-black canvas with hairline panels as the primary look.
