# Local development

The active server is a fresh Bun/SQLite implementation. It binds to 127.0.0.1.
Do not import the archived bkemo server or run its Prisma migrations here.

## Start your own local instance

From the btd root:

```sh
bun install
bun run web:build
BTD_LOCAL_DEMO=1 BTD_LOCAL_DATABASE=.btd-local/server.sqlite PORT=3000 bun run server/src/index.ts
```

Synthetic web login: `synthetic-owner` / `synthetic-password`. Passwords only
sign in from the browser; the Mac and iPhone apps sign in with an access token.
Locally use the fixture bearer `sk-demo-phase2`, which exists only with
`BTD_LOCAL_DEMO=1`, or create one in the browser under Settings → Security & API.
The browser bundle is served from `web/dist`; rebuild it after browser changes.

For a local instance without fixture credentials, leave out BTD_LOCAL_DEMO. With
no account yet, the first browser visit registers the owner and registration
then closes. BTD_OWNER_NAME and BTD_OWNER_PASSWORD still provision the owner at
startup instead; changing them does not reset an existing account password.
The database and local runtime files are ignored by Git. Never copy production
credentials or real databases into a test environment.

## Browser development

With the synthetic server running on port 3000, start the browser dev server:

```sh
bun run web:dev
```

The browser dev server uses port 5173 and proxies `/api/` requests, including
method and body, to `http://localhost:3000`. Set `BTD_SERVER` to select another
local test server. Views consume the Store's state; rendering does not fetch
screen time. The browser has no durable offline queue.

For an isolated visual preview without the active server:

```sh
bun run --cwd web mock
```

The mock uses port 3000 by default and accepts any name and password. It lacks
real authorization, idempotency, restore, changes replay, cycle checks and
lifecycle behavior; unknown API routes return 501. Actual functionality tests
use `server/src`, not this mock.

## Native build

`app/BtdKit/` is the shared Swift 6 package targeting macOS 26 and iOS 26. `app/Mac/`
contains the active SwiftUI app with AppKit capture, menu bar and Carbon shortcut
registration. Control Q shows or hides the main window globally; the capture
shortcut remains separate and configurable. Within the app, Control 1 through 6
open Dashboard, Tasks, Calendar, Screen time, Analytics and Settings in sidebar
order. The Go menu lists these shortcuts, which also work while search is focused.
The whole sidebar row, including its icon and empty space, is clickable.
Settings returns through Done or Escape without a window toolbar back button.
XcodeGen generates `app/btd.xcodeproj` from `app/project.yml`; its layered
icon lives in `app/Brand/AppIcon.icon`. `app/iOS/` contains the native iPhone/iPad app,
sharing BtdKit and BtdUI with the Mac.

Open `app/btd.xcodeproj` and select the **btd** scheme. Choose **My Mac** or an iOS
device/simulator in the run-destination menu, then Run. This is one native
multiplatform app target, not Mac Catalyst. Destination filters keep the existing
Mac and iOS sources/resources separate; SDK-specific settings retain each
platform's bundle identifier, Info.plist and signing mode. The shared
`btdUITests` target similarly selects the platform's UI tests.

Regenerate after changing project membership or build settings:

```sh
xcodegen generate --spec app/project.yml
```

Keep `app/project.yml` as the source of truth rather than editing the generated
project directly. Physical iOS devices need the owner's signing team selected
in Xcode; macOS retains the existing script-controlled signing workflow.

```sh
bun run build:macos:local
```

This creates an ad hoc signed local app with bundle id me.gbwang.btd.local.
Sign in to your localhost URL with the synthetic credentials above.
Recording, titles and websites are off by default. The owner must choose to
start recording and grant any required macOS permissions.

The output is app/Mac/build/me.gbwang.btd.local/Build/Products/Debug/btd.app.
The preview build uses a different bundle id and stays in demo mode:

```sh
bun run build:macos:preview
```

`bun run build:macos` and `bun run build:macos:release` build production Release
and require a clean Git revision and an installed signing identity. Set
`BTD_SIGNING_IDENTITY` to choose one explicitly. Developer ID signing and
notarization for public distribution remain separate acceptance gates. See
[production operations](PRODUCTION.md) for the authorized release workflow.

## Installed app and the server address

```sh
bun run install:macos                       # production Release, btd.gbwang.me
bun run install:macos -- --candidate         # production identity from uncommitted source
bun run install:macos -- --local --url 127.0.0.1:3000
bun run install:macos -- --no-launch         # production, without launching
```

### App identity and privacy grants

There is exactly one real app: `/Applications/btd.app`, bundle identifier
`btd.gbwang.me`, talking to https://btd.gbwang.me. It is the only build that
records screen time or asks for Accessibility and browser Automation.

macOS stores each privacy grant against the bundle identifier and the code
signing requirement (`certificate leaf[subject.CN]`, currently
`Apple Development: GUANBO WANG (RNM36JKGV7)`, team `GZP9CK39AY`; November 2026 moved
from Yuan Lin's certificate, so Accessibility and browser Automation were granted
again once). As long as both stay the same, a
grant survives every update and is not asked for again. A grant is lost when:

- the bundle identifier changes (each identifier is its own row in
  Privacy & Security, which is why an old `me.gbwang.btd.local` build shows up
  as a second "btd"),
- the app is ad hoc signed (`--adhoc`), whose requirement is a per build hash,
- the signing certificate's common name changes (a new Developer ID, say).

To check a change before shipping it, use `--candidate`: the same production
identifier, certificate and server built from uncommitted source, with
`BTDSourceDirty=YES` embedded. `./scripts/deploy.sh` later replaces it with the
committed build of the same identity, so no grant is asked for again.

`--local` builds `me.gbwang.btd.local` and installs it to
`~/Applications/btd Local.app`, never over the production app. Use it only for
the loopback development server. If a stale "btd" row from a local build
remains in System Settings > Privacy & Security, select it and remove it with
the minus button.

Production builds keep the bundle identifier btd.gbwang.me, display the app name
btd, and accept only https://btd.gbwang.me. Use ./scripts/deploy.sh for the complete commit,
push, server deployment and Mac installation sequence. The following server
override rules also support explicit development builds:

    1. `--url` on the command line, which wins over anything else:
       `/Applications/btd.app/Contents/MacOS/btd --url=127.0.0.1:3000`
    2. A default baked into the bundle at install time, used when the app is
       opened without arguments, for example from Finder.

A bare address gets its scheme inferred. Loopback uses HTTP and every other
host uses HTTPS. Plain HTTP to a remote host is refused, and so is an address
with a user name, a query or a fragment. `--url` only chooses the server: it
does not sign in, and it does not delete the saved session or its token.

To see which server the app resolves, without opening a window:

```sh
/Applications/btd.app/Contents/MacOS/btd --print-server
```

The recorder's existing files, settings and device id stay in place. The
production identifier is btd.gbwang.me. Its first install requires fresh macOS
privacy grants for title/browser features; earlier me.gbwang.btd.local grants
do not establish permission for the new identity. Later production reinstalls
keep this identity and signing certificate stable. The
install script quits a running app with a signal, which closes the recorder's
open span; recorded days are never copied or deleted. Ad hoc signing is
available only with `--local --adhoc`, but it changes the app's identity on every build, so
the Accessibility grant then has to be given again each time.

## Functional verification

```sh
bun run test
bun run typecheck
bun run web:build
BTD_TEST_KEYCHAIN=1 bun run test:local
bun run test:macos-permissions
bun run test:macos-window
bun run test:macos-responsiveness
bun run test:macos-recorder-safety
```

test:local starts a loopback server on an OS assigned port with a fresh temporary
SQLite database, runs the native HTTP tests and stops/removes its own fixture
server/database afterward. It does not touch the already running development server.
HTTP test targets refuse non-loopback URLs. The optional Keychain test creates a
uniquely named synthetic entry and removes it afterward. Without its flag, that
one test is intentionally skipped.

test:macos-recorder-safety checks that naming a server with --url leaves the
recorded activity, the recording settings, the device id and the account folder
alone. It runs against a temporary folder with synthetic spans and reads no real
recording, settings or permission.

A plain bun run test:swift checks the Swift package; without BTD_TEST_SERVER its
HTTP cases are skipped. A passing plain package run is not HTTP integration evidence.

Historical receipts, observed UI results and open OS checks live in
[Mac validation](MACOS-VALIDATION.md).

## Refreshing recorder permissions

Settings now shows this process's Accessibility result, the time it was checked
and a Refresh permissions button. The result also refreshes when Settings opens
and when btd becomes active after returning from System Settings. The regular
recorder loop rechecks it without prompting. Refresh clears cached browser denials
so the next enabled website sample can retry an existing Automation grant.
It never changes grants, edits TCC or starts recording.

The owner's enabled System Settings grant and a particular local binary's runtime
check are distinct observations. Do not ask the owner to keep re-enabling an
already enabled grant solely because an old banner remains visible.

`bun run test:macos-permissions` compiles the actual observable permission state
with a synthetic OS probe. It verifies grant/revocation, observer invalidation and
clearing stale denial state. It does not claim to grant real OS access.

## Generated output and cleanup

```sh
bun run clean
```

The cleanup command removes only these generated paths:

| Path | Generated by |
| --- | --- |
| `app/Mac/build/` | Xcode builds, derived data and fetched package checkouts |
| `app/iOS/build/` | iOS simulator/device builds and test receipts |
| `app/BtdKit/.build/` | SwiftPM builds and fetched package checkouts |
| `web/dist/` | Browser bundle |
| `build-info.json` | Browser build metadata |
| `shared/build-info.json` | Legacy build metadata, when present |

The next native build may need to fetch Swift packages again. Run
`bun run web:build` before using the server's bundled browser after cleanup.
`node_modules/`, lockfiles, the tracked Xcode project, `.btd-local/`, private
`.btd-evidence/`, recordings, databases and installed apps are retained.

## Capture recognition checks

Pinned-time capture grammar regressions run with `bun run test` and
`swift test --package-path app/BtdKit --filter CaptureRegressionTests`.
The standalone browser DOM fixture uses an existing Playwright installation:

```sh
PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs bun web/src/captureEditor.browser.ts
```

It starts its own ephemeral loopback fixture, uses synthetic tasks and closes its
browser/server afterward. It exercises actual contenteditable selection, atomic
block deletion, undo, clipboard, composition guards and failed-submit retries;
it does not use the owner's session or production service. Optional
`CAPTURE_SCREENSHOT=/tmp/btd-capture.png` saves a synthetic fixture screenshot.
Run `./scripts/test-macos-capture-editor.sh` for the actual AppKit editor's
synthetic editing checks; it rebuilds the isolated preview, needs no server or
Accessibility automation, and installs nothing. Native XCTest capture cases use
the preview's `--demo` mode. Full native keyboard,
VoiceOver and physical IME acceptance are separate from grammar and build checks.
See [task-capture](CAPTURE.md) for the editing contract.

## Project timer

Native Dashboard, sidebar/menu bar and iOS use a task-linked elapsed timer rather
than Pomodoro. The server version must support `/api/v1/btd/timer/*` before these
controls can run; an older server produces an explicit connection/API error.
Building this change does not deploy that server or update an installed app.

Start requires a selected task or an explicit new task through the shared capture
grammar. The server moves it to Doing and enforces one running/paused session per
account. Native controls wait for pending task writes before starting a selected
task, and recheck its stage after a parent completion may have finished it.
A lapsed heartbeat lease pauses the session at its last confirmed contact. Mac
wake/unlock and iOS return resume an away pause under 30 minutes old; older pauses
ask. A pause of 8 hours stops the session. Starting a task again the same day continues
its session. Stopped sessions are corrected on the Mac's timeline editor or the iOS form.
In the preview build, Screen time › Color by Project shows synthetic projects and rules
(`ProjectsPreview`) over the synthetic day, and Settings › Screen time edits them in memory.
`--page=screen-time -screen.colorBy project` opens straight into that view.
After an intended change to project attribution, regenerate the shared seeded cases with
`bun scripts/generate-project-fixtures.ts`; the TypeScript and Swift tests both read them.

Session history has keyset pagination and account-scoped single-record lookup;
older records are not limited by the latest-200 polling window. Work intervals
can be corrected, reassigned, split or deleted without changing raw recordings.
All timer changes require both task read/write scopes and server acknowledgement;
cached sessions are read-only offline. Existing general task editing still has
its durable compatibility outbox and is not globally converted by this change.
The authoritative contract is [project-timer](PROJECT-TIMER.md).

`bun run test:local` runs native timer HTTP tests against its own temporary
loopback server, including lost replies, long history and corrections. Server
expiry/restart and account/device scope tests are synthetic. Mac and iOS builds
are compilation evidence, not real-device sleep/lock/network acceptance. The
new targeted `ProjectTimerInteractionTests` currently fails because the host
exposes no application window for the synthetic preview; it is not a passing UI
acceptance check.

## Native screen time inspection

The native page renders category totals and stacked hour/day bars using Swift
Charts. Hover shows a compact category card beside the bar; click opens the
full breakdown inline under Inspect an interval, which keyboard users can open
directly. Category selection
highlights the corresponding marks and shows that day's matching apps. App rows
open recorded window details; timeline blocks open category, app, window and
website totals clipped to the block's time interval. Week and Month aggregate
the full range and label the separate timeline with its selected date.

Preview mode uses generated synthetic activity, including cross-hour windows,
category changes and idle gaps. It never reads account recordings or caches.

`bun run test:macos-window` creates only its own synthetic AppKit window and
checks hiding, reopening, closing and repeated toggling. Physical global shortcut
routing and full installed-app acceptance remain separate from these checks.

## Responsiveness regression checks

`bun run test:macos-responsiveness` compiles the real screen time model with
5,000 synthetic spans, a delayed URLProtocol adapter and isolated preferences.
It verifies a cheap main actor timer tick, local data before HTTP completes,
and preservation of local activity after a stale server response. It never
starts recording or reads real recorder preferences, credentials or activity.
The Swift suite also runs a 1,500 task sync with a main actor heartbeat and
checks that the sync publishes one completion notification.

## iPhone and iPad development

The iOS destination supports iOS 26 and later and uses `app/project.yml`
and the same `btd` scheme as macOS.
The app uses a full account scoped SQLite store, shared outbox/merge logic and
Keychain sessions. Native controls and charts adapt to iPhone and iPad.

```sh
bun run build:ios
bun run build:ios:device
bun run test:ios
```

Simulator output is `app/iOS/build/Build/Products/Debug-iphonesimulator/btd.app`.
The device command checks compilation without a signing team and writes under
`app/iOS/build/device/`; it does not produce an installable signed phone release.
Use Xcode with the owner's development team for physical device signing.
No physical device installation or production acceptance is implied by a build.

`test:ios` creates and deletes its own iPhone 15 Pro simulator on iOS 26.5 and
its own temporary synthetic Bun server/database. It tests native capture and
editing, tabs, login, server outage, offline capture, relaunch and reconnection.
It verifies the final task records and hidden scores independently over HTTP.
It never uses the production service or another simulator's data.
Debug `--demo` launches synthetic previews with an in memory task store.

Deploy the server version supporting the `priorityScores` bootstrap capability
before installing these native clients. Login rejects an older incompatible
server rather than silently dropping task priority fields. Scores and last
opening times live in each task's canonical JSON snapshot in SQLite, travel
through REST/bootstrap/changes, and never appear as numbers in task rows.
The app starts signed out. The displayed production address is only a form
default; it makes no request before explicit sign in. Screen time reads the
Mac's uploaded recordings and cached results; iOS does not record phone usage.
