# Calendar

The Calendar is btd's main page. It puts four things on one grid, as Fantastical does:
Plane work items, Google Calendar events, the morning brief and each day's screen time.
The Mac has Day, Week and Month; the iPhone has a compact month with the selected day
below it. Work items are edited where they appear; the Mac has no task page or window.

## What a day shows

- **Month cell:** the date, the brief's weather glyph and high, then rows: all-day
  events, open work items due that day (ring and title), timed events (calendar colour
  dot, title, start time when the cell is wide enough), and items finished that day
  (quiet, struck through). Work items come before timed events, so what is due is not
  the row hidden behind "+N more". Past days and today end with a footer: recorded
  screen time and the day report score (green 70+, yellow 45+, orange below).
- **Week and Day:** an hour grid with timed events as blocks (overlaps share the
  column), an all-day row for all-day events and items due, and a 3px strip on each
  day's left edge coloured by screen-time category, hour by hour, so the planned and
  the recorded day sit side by side. A line marks now.
- **A work item, anywhere it appears:** the ring marks it done in Plane or reopens it.
  The title opens a popover that edits title, due date, state and priority, each saved
  to Plane as it changes, with links to open it in Plane and start its timer. A change
  Plane refuses is shown there and the field goes back.

## The left column (Mac)

Beside the grid, always visible:

- **A small month** to move around in, with a dot for events and one for items due.
  Picking a day selects it in the grid, which turns to that day if needed.
- **An add row:** a title, and the Plane project it goes to. The item is due on the
  selected day. ⌘N and the global shortcut bring btd forward with the cursor here. A
  refused add keeps the draft.
- **The day list:** the selected day and the days after it that hold anything, for three
  weeks. Each has its weather, all-day events, work items and timed events. **Overdue
  items wait under Today**, showing the date they were due.
- **The selected day's extras:** the brief's weather and mood line, screen time (the
  total and score, a gapped category bar, and the three largest categories by name with
  the rest as Other, linking to Screen time), and links to the day's Daily Brief and report pages once redar has published them.

The search field in the header opens its results on a sheet over the lower half of the
grid, in three groups: exact matches from any date (those in view first), then loose
matches (typos, partial words, accents) in the days on screen, then loose matches on every
other date. Events come from the server's whole Google copy, not only the days loaded.
Picking a result turns the calendar to its day; a work item also opens, an event shows its
details. Esc or the close button clears the search.
Weather for the two days after the newest brief comes from its forecast and is drawn
quieter.

## On the web

The web app (`web/src/ui/calendar/`) is the same calendar in React on Plane's design
system, and it is the page btd opens on. Month, Week and Day share the grid rules above;
the left column holds the small month (a dot marks days with events or items due), the
add row with its project, the selected day's weather, screen time with the category bar
and score, and the day list. A work item's ring completes or reopens it; its title opens
the same detail panel as Work items, at `#calendar/<id>`. Keys, when not typing: T today,
← → move, M W D switch the view. A two-finger swipe left or right on the grid turns to
the next or previous day, week or month, one page per swipe. On a phone the left column is the whole page.

**Events in full.** Hovering an event shows its short card under it. Clicking it opens the
event in full in a panel on the right (`EventPanel.tsx`), drawn like the dashboard's day
column: sections under small headings, divided by rules. Right-click › Show Details does the
same. A work item opening takes the right side instead, so the page keeps three panels at
most. On a phone the panel covers the page.

## Editing

The owner asked on November 15, 2026 to write to Google Calendar from btd. When Google has
granted editing, the event panel edits in place: title, all day or times, calendar (which
moves the event), location and description, with Save (⌘Enter) and Cancel (Esc), and Delete.
Only the fields that changed go to Google, so an untouched description keeps Google's own
formatting even though btd holds it as plain text. A repeating event changes this occurrence
only. Deleting one asks in the panel, as Google Calendar does: **This event**, **This and
following events** (the series' rule ends the moment before it; from the first occurrence that
is the whole series) or **All events** (`DELETE …?scope=one|following|all`). **New event** in
the header, and New Event on a day's menu, open an empty panel: the next whole hour today,
otherwise 9:00, for an hour, on the primary calendar.

On the grid (asked November 15, 2026), a double-click on empty space starts an event there: an
hour from the half hour under the pointer in Week and Day, all day in Month and the all-day
row. Dragging down a day's column marks the span in quarter hours (5:00 to 7:00, say), and
dragging across Month's days marks an all-day event over them; the mark stays on the grid
while the panel is open, and Escape drops a drag. Turning the page slides the old and new
pages together. Changing view morphs (calendar/motion.ts): Month to Week grows the selected
week's row into the week, Month to Day grows its cell, Week to Day widens that day's header and
all-day cell, and back again; the rest crossfades. The pages either side load in the background
so their events are there when the grid turns.

**Previews.** Resting the pointer on an event or a work item, in the grid or the day list, shows
its short card after 350ms; moving straight on to a neighbour shows the next at once. The card
goes as soon as the pointer leaves, presses or the page scrolls, and the pointer passes through
it, so it never hides the entry below. A click still opens the event panel or the work item. Settings ›
Calendar › New calendar makes a calendar in the owner's Google account and shows it at once.

Calendars Google marks read-only (a subscribed holiday calendar, say) stay read-only in btd.
Each write goes to Google first, then into the server's copy, so the calendar shows it at
once without waiting for the next sync.

Not yet on the web: the hourly screen-time strip in Week and Day (the per-day answer
has no hours), Google calendar colours (a stable hue per calendar stands in), and the
brief beyond its weather and mood line.

## Menu bar panel (Mac)

btd has one plain menu bar icon with no numbers; it turns green while a project
timer runs. Clicking it opens a panel with today's recorded time and day score,
the top apps, the project timer, the month (dots for events and tasks due), then
the selected day and the next six days that hold anything. Opening it does not
bring btd's main window forward. Events open in Google Calendar, Join opens the
Meet link, a work item's ring marks it done and its title opens it in Plane. Add a
task (which brings btd forward at the add row), refresh, Settings, Open btd and Quit
are in the panel's footer.

| Key | |
| --- | --- |
| ← → or ⇧H ⇧L | Previous or next month |
| ↑ ↓ or ⇧K ⇧J | Previous or next year |
| ⇧← ⇧→ or H L | Previous or next day |
| ⇧↑ ⇧↓ or K J | Previous or next week |
| Space | Today |
| P | Pin open while using other apps |
| W | Week numbers |
| ⌘J | Join a meeting that is on or starts within ten minutes |
| ⌘O | Open the Calendar page |
| ⌥⌘R | Refresh |
| ⌘, | Settings |
| Esc | Close |

## Loading

Clients show the last copy of a range at once, then each server answer as it
arrives, so slow screen time never holds back events. A range fetched within
the last minute is not fetched again, except by an explicit refresh.

## Google Calendar

The server holds the OAuth client and the owner's refresh token, so the Mac
and the iPhone show the same events and no client stores Google credentials.

1. In Google Cloud Console create a project, enable the **Google Calendar API**,
   configure the OAuth consent screen (External, the owner as a test user is
   enough for one person) and add the scope
   `https://www.googleapis.com/auth/calendar` (read and edit; btd asked only for
   `calendar.readonly` before November 15, 2026).
2. Create an **OAuth client ID** of type **Web application** with the
   authorized redirect URI `https://btd.gbwang.me/api/google/callback`
   (locally `http://127.0.0.1:3000/api/google/callback`).
3. In btd on the web open Settings › Calendar, copy the redirect URI shown
   there into the client, and save the client ID and secret. No restart is
   needed. (`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in
   `config/server.env` still work as a fallback; `BTD_PUBLIC_URL` sets the
   redirect URI's origin and stays in the environment.)

4. On the Mac open Settings › Calendar › Connect Google Calendar, approve in the
   browser, and close the tab. Switch calendars on or off in the same place.

The server keeps one month back and three months ahead of events from the
enabled calendars and refreshes that window every 15 minutes, or when a client
opens the calendar and its copy is older. Recurring events are expanded by
Google. Disconnect revokes the grant and deletes the cached events. A revoked
grant shows "Connect again" in Settings. An account connected under the earlier read-only
scope keeps reading, and Settings › Calendar shows **Allow Editing**, which connects again
with the editing scope. Demo mode never contacts Google.

## Morning brief

btd no longer writes the brief. The owner's rakazo bot redar publishes the Daily Brief as a
page on p.hax429.me each morning and then posts that day's weather and a one-line summary to
btd, with the page's address ([REDAR.md](REDAR.md)). The calendar shows the weather beside
each day, and the selected day links to the brief and to the day's screen report page; in
btd's apps both open in the viewer. Briefs stored before November 16, 2026, written by
`claude -p` on this server or imported from the earlier daily service, keep their sections.

The only setting left is the time zone (Settings › Reports & brief › Daily Brief, or
`BRIEF_TZ`, default `America/New_York`), which decides which day is today.

`GET /api/brief/health` is public, for a status tracker: always HTTP 200, a rolled-up
`status` of `ok`, `degraded` or `down`, and two components. `today` is `ok` once today's
brief has arrived, `pending` before 11:00 in the brief's time zone and `down` after; `disk`
reports the data volume. It is cached for five minutes.

### Importing the old archive

Each archived page embeds its brief as JSON. On the server, with btd stopped or
running (SQLite WAL), import once:

```sh
bun scripts/brief-import.ts --database /home/ubuntu/services/btd/data/server.sqlite /home/ubuntu/services/daily/www/archive
```

Days already in btd are skipped unless `--replace` is given.

## API

All under `/api/v1`, with a bearer token from Settings › Security & API. The
calendar and brief have their own scopes; tokens created before they existed
were given `calendar:read` and `brief:read` where they held `tasks:read`, and
`brief:write` where they held `settings:write`, so nothing lost access.

| Route | Scope | |
| --- | --- | --- |
| `GET calendar/days?from&to[&timeZone]` | calendar:read | Up to 62 local days, each with the sections the token may see: `tasks` {due, starting, done} of Plane work items (tasks:read), `events` (calendar:read), `weather`, `mood` and `briefPage` (brief:read), `screenTime`, `score` and `reportPage` (screentime:read). `included` lists them. |
| `GET calendar/events?from&to` | calendar:read | Events from enabled calendars overlapping those days (UTC instants) |
| `POST calendar/events` | calendar:write | `{calendarId, title, allDay, start, end, location?, description?}`: create an event. All day: `start` and `end` are days, `end` the day after the last; else ISO instants |
| `PATCH calendar/events/{calendarId}/{eventId}` | calendar:write | Change only the fields sent; `allDay`, `start` and `end` go together; a new `calendarId` moves the event |
| `DELETE calendar/events/{calendarId}/{eventId}` | calendar:write | Delete the event in Google |
| `POST calendar/calendars` | calendar:write | `{name, timeZone?, color?}`: a new calendar the owner owns, shown at once |
| `GET brief?date` | brief:read | One brief, or null, with `page` (its published page) and `latest` (the newest day that has one) |
| `GET brief/days?from&to` | brief:read | Weather and mood line per day, forecasts marked |
| `POST brief` | brief:write | Save a brief for `date`, replacing that day's: `mood_line` and `weather.today` are required, `page` links the published brief ([REDAR.md](REDAR.md#api)) |
| `POST pages` | pages:write | `{date, kind, url}`: link a day to its `brief` or `screen-report` page |
| `GET google/status` | settings:read | Connected, account, `canWrite`, calendars (each `writable` or not); never the token |
| `POST google/connect` | settings:write | A consent URL to open in a browser |
| `POST google/calendars` | settings:write | `{id, enabled?, color?}`: show or hide a calendar, or set the colour btd shows it in (`null` goes back to Google's; btd's colour is not written to Google) |
| `POST google/sync` · `POST google/disconnect` | settings:write | |

```sh
curl -H "Authorization: Bearer $BTD_TOKEN" \
  "https://btd.gbwang.me/api/v1/calendar/days?from=2026-11-02&to=2026-11-08&timeZone=America/New_York"
```

The full contract, with every field, is in the web client's API docs
(`/api/openapi.json`).
