# Calendar

The Calendar is btd's main page. It puts four things on one grid, as Fantastical does:
Plane work items, Google Calendar events, the morning brief and each day's screen time.
The web calendar (also the Mac's) has Day, 5 Days (Monday to Friday), Week and Month; the
iPhone has a compact month with the selected day below it. Work items are edited where they appear; the Mac has no task page or window.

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

## Since November 20, 2026

The owner asked on November 20, 2026 for a more modern calendar, after hora Calendar's feature
list. On the web (and so in the Mac shell):

- **Views:** Day, 5 Days (Monday to Friday of the selected week, stepping a week), Week and
  Month. Keys D, X, W and M.
- **Natural language:** a new event's title reads a sentence: "Lunch with Sam tomorrow 1pm for
  90 min @ Café", "Treffen morgen um 15 Uhr", "明日の15時に会議". Dates and times are read by
  chrono (`calendar/nlp.ts`) in the browser's languages first, then English, German, French,
  Spanish, Italian, Portuguese, Dutch, Swedish, Finnish, Russian, Ukrainian, Japanese, Chinese,
  Vietnamese, Indonesian and Arabic. A place follows `@`, email addresses become guests, "on
  meet" adds a Meet link, "focus time" or "deep work" makes focus time and "OOO" out of office.
  What was read shows as chips under the title; times typed by hand win over the sentence.
  E opens a new event.
- **Time zones:** the globe in the header adds up to three zones, each an hour column beside the
  owner's own in Week, 5 Days and Day (kept in the browser). The event panel says when an event is
  in each, and a new event's times can be chosen in another zone (sent to Google as its zone).
- **Working location, focus time, out of office:** Google's own event types. Working location
  shows as a chip under the date (an icon in Month, a line in the day list); focus time is
  striped, out of office hatched. A new event picks its kind in the panel, or a day's menu
  starts one. Focus time and out of office choose which invitations Google declines and the
  message. Google offers these on a Workspace account's primary calendar; elsewhere its refusal
  is shown.
- **Online meetings:** Meet, Zoom, Teams and Webex links are found in the conference data,
  location or description. An event that is on or starts within ten minutes has Join on it,
  the header has a Join pill for the next one, and J joins it. A new event can add Google Meet.
- **Guests and Find a Time:** the panel invites guests by address (Google emails them unless
  switched off) and shows who answered. With guests, Find a Time draws everyone's busy times
  on the event's day from Google's free/busy and moves the event to the next span all are free,
  on a weekday between 9:00 and 18:00.
- **Rooms:** with the rooms permission (below) and a Workspace account, Find a room lists the
  organisation's rooms from Google's directory, free or busy at the event's time; picking one
  invites it.
- **Google Tasks:** tasks with a due day sit on the grid and in the day list with a square box
  that completes or reopens them; undated ones wait under Google Tasks in the left column. A
  task opens in the right panel (title, due day, list, notes, delete); a day's menu or Add starts
  one. They are Google's, kept beside btd's own work items, not merged with them.
- **Search:** the header's search also asks Google itself, two years either side of today, so it
  finds events btd does not keep, and matches guests' names and addresses and descriptions.
- **Offline:** the calendar's last copy shows without a connection (the service worker). New,
  changed and deleted events and tasks made offline, or while Google cannot be reached, wait in
  an outbox in the browser (`calendar/outbox.ts`), show at once with a dashed edge, and go to
  Google in order when the connection returns (and each minute). The header says how many wait.
  One Google refuses is dropped and named in a banner.

Later the same day the owner asked for hora's shared availability, Pomodoro and keyboard
shortcuts, "like cal.com or Calendly", and a menu bar panel like hora's. Pomodoro is the
project timer under another name, so btd has no second timer.

- **Booking links** (`server/src/booking.ts`, Settings › Calendar › Booking links): each link
  has a title, an address (`/book/<slug>`, random unless chosen), up to four lengths, weekly
  hours in a time zone, a buffer, notice, how many days ahead and a daily limit, the Google
  calendar it adds to and whether to add Meet. The page at the address needs no sign-in and
  shows only open times, in the visitor's zone; nothing says what fills the rest. A visitor
  picks a time and gives a name, an email and a note; btd syncs the calendar again, checks
  the time is still open (one booking at a time) and adds the event with the visitor as guest,
  so Google emails the invitation. Open times leave out timed events on enabled calendars
  (not working locations, not invitations the owner declined; all-day events only when out of
  office) and bookings already made. Visitors are limited to ten bookings an hour, a link to
  fifty a day. Bookings list under the links.
- **Share** (S) in the calendar's header copies a booking link, or the next five days' open
  times as text to paste ("Mon, Nov 23: 9:00 AM – 12:00 PM, 2:00 – 5:00 PM"), by a link's
  rules or weekdays nine to five (`calendar/sharing.ts`).
- **Keyboard:** ? lists every shortcut; 1 to 5 open Calendar, Work items, Dashboard, Screen
  time and Agents; P starts the timer on the last project, or pauses or resumes it; S shares.
  All can be changed in Settings › General › Keyboard shortcuts.

## Since November 21, 2026

After comparing btd with BusyCal, the owner asked for time blocking, booking approval with
rescheduling and cancelling, better reminders, calendar sets, suggestions while typing, and
four smaller touches.

- **Time blocks for work items** (`calendar/blocks.ts`): an open work item, in the day list, the
  all-day row or Month, drags onto the hours of Day, 5 Days or Week. It becomes a Google event at
  that time on the primary calendar, titled with the item, with its key in the notes and the item's
  id in Google's private extended property `btdItem` (`item` on events). The length is the one
  last used for that item, else an hour. A block shows a dashed edge and Start, which starts the
  project timer on the item; its panel names the item under "Time for". Items keep no estimate
  of their own: a block's length is its estimate. Native drag and drop is not available to
  automated tests, so the drop was checked by firing the drag events.
- **Changing an event's length:** where Google lets btd write, an ordinary timed event's bottom
  edge drags in quarter hours, with its times and length beside it as it moves; letting go saves
  through the outbox. A new event's drag shows its length too.
- **Booking requests and changes** (`server/src/booking.ts`): a link can **approve each request**.
  The request holds its time without an event; the calendar shows a banner, the main window
  notifies once, and Settings › Calendar › Booking links lists it under "Waiting for approval".
  Approve adds the event and Google invites the guest; Decline frees the time and sends nothing.
  Every booking now has a secret address, `/book/<slug>?booking=<token>`, on the confirmation
  and in the invitation's notes, where the guest moves it (to another open time of the same
  length; its own time counts as open) or cancels it. Google emails the change for a confirmed
  booking. Bookings made before have no address and cannot be changed by the guest.
- **Reminders** (`calendar/reminders.ts`, `snoozes.ts`, `RemindersMenu.tsx`): Settings › Calendar ›
  Reminders can use **each event's Google reminders**, as many as it has, its own or its
  calendar's default (`reminders`, `defaultReminders` on events). The event panel edits an event's
  reminders, up to Google's five. The clock in the calendar's header lists what went off in the
  last two hours, to snooze (5 to 30 minutes) or dismiss, and what is due in the next day, to skip.
  On the Mac and iPhone a reminder's notification offers Snooze 5 and 10 minutes; the shell
  schedules it again at once and tells the page (`btd:reminder-snoozed`), which keeps it. Snoozes
  and dismissals are kept in the browser for a day.
- **Calendar sets** (`calendar/sets.ts`, `CalendarsMenu.tsx`): the stack in the header hides or
  shows calendars and saves what is shown as a named set, shown again in one click. Only what the
  calendar shows changes; sync, reminders and booking links still use every calendar on in
  Settings. Kept in the browser.
- **Suggestions while typing** (`calendar/suggest.ts`): a new event's title offers past events of
  the last four months whose title starts with, or holds the words of, what is typed, the frequent
  and recent first. ↑ ↓ choose, Tab or Enter picks; picking fills in the place, length, guests and
  calendar. When the sentence reader takes the words as a date ("lun" is Monday in French), the
  words typed are matched instead and picking undoes the date.
- **Holidays and birthdays** from Google's holiday and contacts calendars show as quiet italic
  text, not a band.
- **Sunrise and sunset** (`calendar/sun.ts`): with the device's location allowed once in Settings ›
  Calendar › Sunrise and sunset (kept in the browser, to two decimals; the server never sees it),
  night is shaded on the hours and the selected day says when the sun rises and sets.
- **.ics files** (`calendar/ics.ts`, Settings › Calendar › Import and export): Save .ics writes the
  events btd keeps (about a month back to three months ahead, on the calendars shown). Import reads
  a file's events (title, times, place, notes; a repeating event once, at its first time; no
  guests) and adds them one at a time to a chosen Google calendar.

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

The shell's menu bar icon opens `?panel#menubar` (`web/src/ui/MenuBarPanel.tsx`), 320 by 640,
under the icon. From the top: a search over the next two weeks' events; **Up next**, the event
that is on or comes next, with its calendar's colour, times, a video mark, how long until it
starts or is left, and Join (filled once it is on or ten minutes away; J joins); the project
timer, started in one tap on the last project, or on another project's chip, or through its
picker for a work item or a note; then the month, the task input and the selected day and the
days after it. The footer opens btd's pages, btd Recorder and Settings. Esc closes the panel.

Beside the icon the menu bar says what is going on (`shell/src-tauri/src/status.rs`): the
project timer counting with its project (`BTD 25:13`, `⏸ 1:30` when paused), and the next
meeting from an hour before it (`Planning in 12m`, `Planning now`), or only from ten minutes
before while the timer runs. The main window sends the timer's start and the next day's timed
events, less declined ones, in a `btd-shell://status` link when they change
(`web/src/ui/menubar-status.tsx`); the shell counts the seconds itself, so the title keeps time
while the page sleeps. Older shells do not set `btdShell.menuBar` and get nothing.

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
   `calendar.readonly` before November 15, 2026). Enable the **Google Tasks API** and add
   `https://www.googleapis.com/auth/tasks` too (asked since November 20, 2026). For rooms,
   on a Workspace account, enable the **Admin SDK API** and add
   `https://www.googleapis.com/auth/admin.directory.resource.calendar.readonly`; btd asks
   for it only when the owner turns rooms on.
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
with the editing scope. An account connected before November 20, 2026 has no Google Tasks
until it connects again (`canTasks` in the status); `POST google/connect {rooms: true}` also
asks for the room directory (`canRooms`). Demo mode never contacts Google.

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
| `POST calendar/events` | calendar:write | `{calendarId, title, allDay, start, end, location?, description?}`: create an event. All day: `start` and `end` are days, `end` the day after the last; else ISO instants. Also `kind` (focusTime, outOfOffice, workingLocation), `autoDecline`, `workingLocation`, `attendees`, `addMeet`, `timeZone`, `notify` |
| `PATCH calendar/events/{calendarId}/{eventId}` | calendar:write | Change only the fields sent; `allDay`, `start` and `end` go together; a new `calendarId` moves the event |
| `DELETE calendar/events/{calendarId}/{eventId}` | calendar:write | Delete the event in Google |
| `POST calendar/calendars` | calendar:write | `{name, timeZone?, color?}`: a new calendar the owner owns, shown at once |
| `GET calendar/search?q` | calendar:read | Google's own search across enabled calendars, two years either side of today |
| `GET calendar/freebusy?from&to&emails` | calendar:read | Busy spans per address (up to 50, 62 days), from Google's free/busy |
| `GET calendar/rooms` | calendar:read | The Workspace's rooms; `available` false without the permission or Workspace |
| `GET calendar/tasks` | calendar:read | Google Tasks, open and done, with their lists |
| `POST calendar/tasks` · `PATCH`/`DELETE calendar/tasks/{listId}/{taskId}` | calendar:write | Add, change (`done` completes or reopens; a new `listId` moves) or delete a Google Task |
| `GET calendar/booking-links` | calendar:read | Booking links, and bookings from a week ago on |
| `POST calendar/booking-links` · `PATCH`/`DELETE calendar/booking-links/{id}` | calendar:write | Make, change or delete a booking link: `title`, `slug`, `durations`, `timeZone`, `hours` (seven lists of `["09:00","17:00"]`, Sunday first), `buffer`, `notice` (minutes), `horizon` (days), `dailyLimit`, `calendarId`, `addMeet`, `enabled`, `approve` |
| `POST calendar/bookings/{id}/approve` · `…/decline` | calendar:write | Answer a request on a link that asks for approval |
| `GET`/`POST /api/public/booking/{token}` | none | The guest's own booking: see it, or `{"action":"reschedule","start"}` / `{"action":"cancel"}` |
| `GET calendar/openings?link&minutes&from&to&timeZone` | calendar:read | Open start times by a link's rules, or weekdays nine to five |
| `GET /api/public/book/{slug}?minutes&from&to` · `POST` | none | A link's title, lengths and open times; POST `{start, minutes, name, email, note?}` books one |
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
