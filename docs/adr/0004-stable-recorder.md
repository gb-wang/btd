# A stable Mac recorder, and a Tauri shell for the UI

Date: November 12, 2026. Status: accepted; built and tested locally, not yet installed.
Steps 3 and 4 of [CONVERSION-PLAN.md](../../CONVERSION-PLAN.md).

> **Status note, December 8, 2026: Recorder app removed 2026-12-08, replaced by another app
> on the same RECORDER_ROUTES; the shell part stands.** `app/Recorder`, its target, scheme
> and scripts are gone. The shell no longer starts it, its menu has Show btd and Quit
> only, and it ignores `btd-shell://recorder` like any unknown action. The `recorder`
> token scope, the screen time settings and `RECORDER_ROUTES` stay stable for the
> replacement app. The text below is the original decision.

macOS keeps Accessibility and Automation grants per app, identified by bundle id and
signing certificate. The full Mac app held those grants and shipped with every UI
change, and local builds signed without a certificate lost them on every rebuild.

**Decision.** The Mac is two apps, and the UI ships with the server.

| App | Bundle id | Holds grants | Changes when |
| --- | --- | --- | --- |
| **btd Recorder** (`app/Recorder`, Swift) | `btd.gbwang.me` | Accessibility, Automation | Rarely |
| **btd** (`shell/`, Tauri) | `me.gbwang.btd` | None | Rarely |
| **btd UI** (`web/`, served by the server) | | | Every UI change |

- **The recorder** keeps the full app's bundle id, preferences (`session`,
  `me.gbwang.btd.recorder`), Keychain token and recording folder, so its grants and
  everything recorded so far should carry over. It is an agent app: no Dock icon and no
  menu bar item. It opens at login (`SMAppService.mainApp`) and shows one window when
  opened by hand or before it is connected. It uses `FocusTracker`, `ScreenTimeModel`
  and `RecorderPermissions` from `app/Mac/Sources` unchanged. It is signed with the
  `com.apple.security.automation.apple-events` entitlement, which the hardened runtime
  needs for website recording.
- **What it records is chosen on the web** (Settings › Projects & time › Mac recorder)
  and read from `GET /api/v1/screen-time/settings` every minute. Unknown fields are
  ignored and missing ones keep the recorder's own value, so a newer server never breaks
  an older recorder. `recording` stays `null` until set, so the recorder keeps its
  earlier on or off choice.
- **A `recorder` token scope** reaches only `RECORDER_ROUTES` in `server/src/app.ts`:
  upload days and icons, list known icons and read the settings. That list is the
  recorder's contract; keep those routes and shapes stable. The web makes a never
  expiring recorder token in one click.
- **The shell** loads `https://btd.gbwang.me` in a window, launches at login, starts the
  recorder and toggles the window with ⌃Q. Its menu bar icon is a template image; a
  click opens the menu bar panel (`?panel#menubar`: the timer and the calendar's side
  column) in a 320×640 window under it, and a right click shows Show btd, Open btd
  Recorder and Quit. While the main window is hidden btd leaves the Dock. Pages ask the
  shell for things with `btd-shell://open?hash=…`, `btd-shell://recorder`, `btd-shell://hide`,
  `btd-shell://status` (the timer and next meeting as the menu bar icon's title, `src/status.rs`) and
  `btd-shell://notify` (system notifications, `src/notify.rs`, on the Mac and iOS; reminders offer Snooze, which the shell schedules again and reports as `btd:reminder-snoozed`) links, which it
  intercepts; links to other sites open in the default browser, except the owner's own sites (today `p.hax429.me`, `src/browser.rs`), which open in btd's viewer: a window on the Mac and a sheet on iOS, whose user agent carries `BtdAgent/<version>` so those sites can tell they are shown in btd. The viewer shows Markdown files as pages (`src/markdown.js`), brings each page into focus from a blur as it loads (`src/reveal.js`), scales a page wider than the window to fit (`src/fit.js`) and opens `p.hax429.me` directly, so the gate's own login page shows. On the Mac it has no title bar, only a floating bar (`src/chrome.js`); the page's one bridge into Rust is moving and zooming the window from that bar, which `capabilities/viewer.json` allows for `p.hax429.me` and nothing else. Downloads save without asking to ~/Downloads or the
  folder chosen in Settings › General › Downloads (`btd-shell://downloads`, `src/downloads.rs`),
  and dropped files reach the page. It polls the login session every two
  seconds and dispatches `btd:away` on lock and `btd:back` (with `since`) on unlock or
  wake; the page pauses or resumes the timer it owns. The timer moved into the page, so
  the recorder no longer touches it.

**Consequences.**

- A UI change is a server deploy. Neither Mac app is rebuilt for it.
- The recorder must be signed with the same certificate every time. The only one on this
  Mac is an Apple Development certificate, which expires yearly; renewing it will likely
  ask for the grants once. A Developer ID certificate lasts five years.
- The recorder and the full native app share a bundle id and must not both be installed.
  Installing the recorder retires the full native app on the Mac.
- The native capture window and Liquid Glass are given up on the Mac, as planned.
- Still untested: grant carry-over on the installed production app, and the shell signed
  for distribution. The shell needs no grants, but it must be signed under its bundle id: Tauri signs it ad hoc as
  `btd_shell`, and macOS refuses notifications to such an app without asking (found November 17,
  2026). `scripts/sign-shell.sh` signs it again as `me.gbwang.btd` with the recorder's certificate
  after every `shell:build`, and `install-mac-apps.sh` refuses a shell signed otherwise.
