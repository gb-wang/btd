# Web design implementation

The design system is [DESIGN.md](DESIGN.md), which follows
[Geist](https://vercel.com/geist/introduction). This page records how the browser
implements it. The work item model and layouts remain governed by
[ADR 0003](adr/0003-plane-shaped-tasks.md).

The React UI uses Propel 0.9.9 for controls, icons and Tailwind utilities, and
ui-sdk (`@ui-sdk/react`) for the keyboard and ARIA behaviour of composite widgets
Propel doesn't cover: the segmented control, tabs, switch, the filter bar's
comboboxes, the timer's project radios and the activity tree. ui-sdk renders no
styles; components.css styles its `data-slot` parts. btd does
not use Geist's React components (`@vercel/geistcn`); it maps Propel's semantic
variables and type roles onto Geist's values instead, so Propel components and btd
components render the same system.

## Source of truth

| File | Owns |
| --- | --- |
| `web/src/foundations.css` | Geist fonts, the Geist dark scales as `--geist-*`, Propel's semantic variables mapped onto them, Propel's type roles mapped onto Geist roles, focus |
| `web/src/components.css` | Shared component geometry: buttons, fields, segmented control, panels, figures, tables, calendar marks |
| `web/src/ui/primitives.tsx` | `Button`, `IconButton`, fields, `SearchField`, `SegmentedControl`, `Metric`, empty states |
| `web/src/ui/geist.tsx` | Geist components rebuilt on these tokens: `Kbd`, `LoadingDots`, `PieGauge`, `Banner`, `ClearableInput`, `SearchInput`, `FilterBar`, `Fieldset`, `Tabs`, `Badge`, `GeistToggle`, `CopyButton` and `useSearchParams` |
| `web/src/ui/shortcuts.ts` | The shortcut registry, per-browser overrides and `useShortcut` |
| `web/src/ui/banners.ts` | The page's one banner: `showError` and `confirmAction` |
| `web/src/ui/items/capture.ts`, `TaskInput.tsx` | The task input's syntax parser (tested in `capture.test.ts`) and component |
| `web/src/ui/screen/Activities.tsx` | Screen time's activity tree and day lanes (`activityTree` in `screen/model.ts`) |
| `web/src/ui/screen/colors.ts` | Screen-time category colours |
| `web/src/agents.css` | The Agents tab: the rakazo frame |
| `web/src/ui/agents/RakazoTab.tsx` | The rakazo frame and its status states (see [RAKAZO.md](RAKAZO.md)) |
| `server/src/rakazo/skin/theme.css` | btd's skin for rakazo: Geist values on rakazo's theme tokens. Rakazo cannot read btd's variables, so this is the one stylesheet that writes Geist hex values directly; keep them equal to `foundations.css` |

Components use semantic utilities (`bg-surface-1`, `border-subtle`,
`text-secondary`) or the `--geist-*` variables. No component writes a hex value;
add a token to `foundations.css` instead. The document owns the theme so dialogs
and menus rendered in portals inherit it.

## Colour mapping

| Propel variable / utility | Geist step |
| --- | --- |
| `--bg-canvas` (`bg-canvas`) | Background 1 `#0a0a0a` |
| `--bg-surface-1` (`bg-surface-1`) | Background 2 `#000000` |
| `--bg-surface-2`, `--bg-layer-1` | Gray 100 |
| `--bg-layer-1-hover`, `--bg-layer-2` | Gray 200 |
| `--bg-layer-1-active`, `--bg-layer-1-selected`, `--bg-layer-3` | Gray 300 |
| `--border-subtle` | Gray 400 |
| `--border-subtle-1` | Gray 500 |
| `--border-strong` | Gray 600 |
| `--txt-primary` | Gray 1000 |
| `--txt-secondary`, `--txt-tertiary` | Gray 900 |
| `--txt-placeholder`, `--txt-disabled` | Gray 700 |
| `--txt-accent-primary` | Blue 900 |
| `--txt-danger-primary`, `--txt-success-primary`, `--txt-warning-primary` | Red 900, Green 900, Amber 900 |
| `--btd-focus` | Blue 900 |

`text-tertiary` remains as a utility name for existing markup but resolves to the
same Gray 900 as `text-secondary`, because Geist has two text colours.

## Type mapping

Propel's type utilities resolve to Geist roles, so markup keeps Propel's class names:

| Propel utility | Geist role |
| --- | --- |
| `text-h4-*` | heading-20 (20 / 26, −0.4) |
| `text-h5-*`, `text-h6-*` | heading-16 (16 / 24, −0.32) |
| `text-body-sm-*` | label-14 / copy-14 (14 / 20) |
| `text-body-xs-*` | copy-13 (13 / 18) |
| `text-caption-md-*`, `text-caption-sm-*` | label-12 (12 / 16) |

The weight suffix keeps its meaning (`regular` 400, `medium` 500, `semibold` 600).
`font-body` and `font-heading` are Geist Sans; `font-code` is Geist Mono. Both fonts
come from the `geist` package and are bundled with the app.

## Components

The rules are in [DESIGN.md](DESIGN.md#components). Web specifics:

- **Buttons:** `Button` tones map to Geist: `primary` is the Gray 1000 button,
  `secondary` the bordered one, `quiet` tertiary, `danger` error. `IconButton`
  requires a label.
- **Fields:** `.btd-field` and `.btd-clearable` share one geometry and focus style.
  Free-text inputs use `ClearableInput`; search uses `SearchField`, which wraps
  `SearchInput` with the Search shortcut.
- **Task input:** `TaskInput` takes the feed, a default project and day, and an
  `onCreate` that receives the parsed `Capture`. Use it wherever a line becomes a
  work item; do not hand-roll another add field.
- **Filters:** describe each filter as a `FilterParam`; `FilterBar` owns the pills,
  the popovers and the URL. Pages read values with `useSearchParams` and
  `readFilter`, and apply them in a pure model function with tests.
- **Shortcuts:** add actions to `SHORTCUTS` with a default, then call
  `useShortcut(id, action)`. Never add a raw `keydown` listener for an app action,
  so Settings can show and change every key.
- **Banners and confirmations:** `confirmAction` instead of `window.confirm`;
  `showError` with a resolving action for failed operations. Page-scoped load errors
  may render `Banner` at the top of that page.
- **Loading:** `LoadingDots` with a specific label; `Button busy` for actions.
- **Figures:** `Metric` renders a peer in a `.btd-metrics` row; the row, not each
  figure, may carry a panel.
- **Tables:** `.btd-table` with `th[scope]`; numeric cells and their headers take
  `.btd-num`.
- **Dialogs:** create-item uses Propel's modal so nested date pickers and menus
  share its portal and focus behaviour. Never put body-portalled controls in a
  native top-layer dialog. The report can use its native dialog because it has no
  nested popovers.
- **Calendar:** dates are real buttons; month cell capacity follows its available
  height. Date pickers use the neutral Gray 1000 selection.

## Shared surface geometry

`foundations.css` owns `--btd-radius-control` (6px), `--btd-radius-panel` (12px),
`--btd-divider` (Gray 100) and `--btd-panel-edge` (Gray 300). Increased contrast
raises the two structural border tokens to Gray 600. Inputs retain the original
Geist component boundary; structural grid rules are deliberately quieter.

`components.css` applies these to the rounded calendar workspace, task list,
board cards, panels and event details. A grid cell is part of the workspace,
not another card. Calendar event entries use one shared agenda layout for the
time range, wrapping title and location. `CalendarPage.tsx` owns that layout
and the in-place details; `items/properties.tsx` owns the quiet property controls.

## Calendar controls

`web/src/ui/Calendar.tsx` supplies the shared Geist Calendar presentation for the
sidebar and work item date pickers. It retains Propel's day-picker behavior, with
small and medium cell sizes, neutral rounded selection, locale week starts,
selected-month restoration and a polite selection announcement. Single-date
popovers offer Today, Tomorrow and In a week presets. Reference:
[Geist Calendar](https://vercel.com/geist/calendar).

## Settings implementation

`settings/SettingsPage.tsx` owns the six categories and sibling sections, the
`settings` and `section` query parameters, legacy category migration, settings
search and the mobile category Select. Category navigation uses names only. `settings/parts.tsx` maps shared groups to
Geist Fieldset, rows to a container-responsive description/control layout, boolean
settings to Toggle, metadata to Badge and feedback to Note. Project editing stays
inside its row. The token and Google Calendar pages reuse Copy Button. Token creation is a
collapsible form above the list; it focuses Name on open, keeps cancelled drafts,
and shows the one-time secret above the list after a successful create.

Geist component patterns follow Vercel's official documentation; these components
are implemented locally on the shared Geist tokens. The app does not import an
unrelated package named Geist UI or claim to import Vercel's component package.

## Phones

Below 768px the browser app follows iOS rather than shrinking the desktop (`web/src/mobile.css`):

- **Tab bar.** `ui/TabBar.tsx` replaces the sidebar with up to four pages, then More. The owner
  picks and orders the four with Edit in the More sheet; by default they are Dashboard, Calendar,
  Work items and Screen time. The choice belongs to the phone, so it is kept on the device
  (`ui/tabLayout.ts`), like the sidebar's shape. More opens a bottom sheet (a native `<dialog>`)
  with the other pages, the project timer and the projects. A running timer puts a green dot on
  More (amber when paused).
- **Icons only.** Tabs show no labels; each names its page to assistive technology.
- **In the iOS app** (`shell/`), UIKit draws the tab bar, in Liquid Glass, over the page
  (`shell/src-tauri/gen/apple/Sources/btd-shell/NativeTabs.swift`). The page posts its tabs,
  the current page and the timer's dot to the `btdTabs` message handler, which listens only to
  btd's own top-level page; a tap sets the route or opens More. The web bar and the install card
  are hidden there.
- **Calendar.** The month fills the phone's width, with 36pt days to tap, above the agenda.
- **Safe areas.** The status bar is translucent when installed, so the page starts below
  `safe-area-inset-top`; the tab bar, the sheet and full-screen panels keep clear of the Home
  indicator, and landscape keeps clear of the notch.
- **Header.** The page name keeps its row; actions that do not fit take a second row and
  scroll sideways instead of wrapping. Context that names something only wide screens show
  (the calendar grid's range) is left out.
- **Touch.** Fields are 16px on touch screens so Safari does not zoom on focus; keyboard hints
  are hidden; taps have no grey flash or double-tap delay. Installed, the page does not
  rubber-band.
- **Install.** Safari has no install prompt, so `ui/install.tsx` says how: Share, then Add to
  Home Screen. It shows once as a card above the tab bar (dismissed for good with ×) and stays
  in the More sheet until btd runs from the Home Screen. The manifest, Apple meta tags and
  service worker make the installed app open full screen and read offline.

## Review a change

Build and check against a throwaway synthetic server, following
[local development](LOCAL-DEVELOPMENT.md). Inspect the calendar, work item list and
board, detail dialog, screen time, report, settings and sign-in at desktop and phone
widths. Check keyboard focus, long text, empty data, disabled controls, increased
contrast, and dialog and menu portals. A successful build is compilation evidence;
record browser acceptance separately.
