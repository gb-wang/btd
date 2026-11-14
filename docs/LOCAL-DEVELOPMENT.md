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
local test server. The client is React on Plane's design system (`@makeplane/propel`,
pinned) with Tailwind 4 through `bun-plugin-tailwind`; every page is in `web/src/ui/`.
`web/src/store.ts` keeps the session, health and projects; work items, the calendar,
screen time and the timer keep their own stores beside their pages. Propel replaces
Tailwind's type scale: use `text-body-sm-regular`, `text-caption-sm-regular`,
`text-h4-semibold` and so on, not `text-sm`.
The [design system](DESIGN.md) follows Geist; [WEB-DESIGN.md](WEB-DESIGN.md) records
how `web/src/foundations.css` maps Propel's tokens and type roles onto it.

Builds add a manifest and a service worker (`web/public/`), so the page installs on
the iPhone and stays readable offline. Every GET goes to the network first and falls
back to the last answer; writes are never queued, and signing out deletes the kept
answers. The dev server does not register the worker.

For a visual preview, run the real server with `BTD_LOCAL_DEMO=1` on a throwaway
database (see the top of this page) and add synthetic projects and work items through
the browser or the API. The earlier mock server was removed: it served btd's first
task model, which no longer exists.

The web project timer runs in the tab: the tab is a device with its own id
(`btd.timer.device` in local storage) and confirms a running session every ten
seconds while it owns it. Closing the tab lets the lease lapse, and the server pauses
the session as away at the last heartbeat.

## Agents and a synthetic Hermes

Without `RAKAZO_URL` (next section), the Agents tab is the Hermes page, which needs a
Hermes to talk to. For development, serve the synthetic one and point the local server at
it (the keys below exist only there):

```sh
bun scripts/synthetic-hermes.ts
HERMES_API_URL=http://127.0.0.1:18642 HERMES_DASHBOARD_URL=http://127.0.0.1:19119 \
HERMES_API_KEY=synthetic-default-key-0001 HERMES_API_KEY_REDAR=synthetic-redar-key-0002 \
HERMES_DASHBOARD_SESSION_TOKEN=synthetic-dashboard-token-0003 HERMES_MEDIA_ROOTS=/home/synthetic/.hermes \
BTD_LOCAL_DEMO=1 BTD_LOCAL_DATABASE=.btd-local/server.sqlite PORT=3000 bun run server/src/index.ts
```

Against a real Hermes, tunnel its loopback ports (`ssh -N -L 8642:127.0.0.1:8642
-L 9119:127.0.0.1:9119 <host>`) and enter the addresses and keys in Settings › Agents
instead of the environment; never put real keys in a checked-in file. Mermaid and KaTeX's
stylesheet load lazily from `/vendor`, served from `node_modules` by the dev server and
copied into `web/dist/vendor` by the build. See [HERMES.md](HERMES.md).

## Agents and rakazo

With `RAKAZO_URL` set, the Agents tab frames a rakazo instance through btd's rakazo front
(`server/src/rakazo`). Locally the front listens beside btd on `RAKAZO_PORT`; keep both on
`127.0.0.1` so they are same-site:

```sh
RAKAZO_URL=https://a.hax429.me RAKAZO_PORT=3001 \
BTD_LOCAL_DEMO=1 BTD_LOCAL_DATABASE=.btd-local/server.sqlite PORT=3000 bun run server/src/index.ts
```

The tests use a synthetic instance only. After the instance updates, run
`bun scripts/rakazo-skin-check.ts`. See [RAKAZO.md](RAKAZO.md).

## Native build

`app/BtdKit/` is the shared Swift 6 package targeting macOS 26 and iOS 26. `app/Mac/`
contains the active SwiftUI app with the AppKit menu bar and Carbon shortcut registration.
Control Q shows or hides the main window globally; the add shortcut (Control W by
default) is separate and configurable. Within the app, Control 1, 2 and 3 open Calendar,
Screen time and Settings. Settings returns through Done or Escape.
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

## Recorder and Mac shell

The Mac is two apps ([ADR 0004](adr/0004-stable-recorder.md)): btd Recorder holds the
macOS grants and rarely changes; the Tauri shell shows the web UI from the server.

```sh
bun run build:recorder:local      # app/Recorder/build/me.gbwang.btd.recorder.local/…/btd Recorder.app, uploads to 127.0.0.1:3000
bun run build:recorder            # production, bundle id btd.gbwang.me; needs committed source
BTD_SHELL_URL=http://localhost:5173 BTD_RECORDER_ID=me.gbwang.btd.recorder.local bun run shell:dev
bun run shell:build               # shell/src-tauri/target/release/bundle/macos/btd.app, loads btd.gbwang.me
```

`bun run install:mac-apps` (and `./scripts/deploy.sh`) installs both at
`/Applications/btd Recorder.app` and `/Applications/btd.app`, moving the earlier
all-in-one app to the Trash. The shell needs Rust (`~/.cargo/bin`, installed with rustup). Launching the local recorder
(`me.gbwang.btd.recorder.local`) records this Mac, so open it only when you mean to;
only the production recorder registers itself to open at login. Connect it with a recorder token from Settings › Projects & time › Mac
recorder. `bun run test:local` checks the recorder token's whole contract over HTTP.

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

Open OS checks are listed in [the roadmap](BTD.md#still-open).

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

## Work items in development

Work items live in the local server's database; see `server/src/workItems.test.ts` and
[work items](WORK-ITEMS.md). Add a project in Settings › Projects & rules and it gets
Plane's default states. Mac `--demo` shows synthetic work items, changes nothing, and has
no server.

## Project timer

The Mac sidebar, menu bar and iOS use an elapsed timer on a project, optionally for one
Plane work item or with a note. The server enforces one running or paused session per
account. Building this change does not deploy that server or update an installed app.

A lapsed heartbeat lease pauses the session at its last confirmed contact. Mac
wake/unlock and iOS return resume an away pause under 30 minutes old; older pauses
ask. A pause of 8 hours stops the session. Starting the same project and work item again
the same day continues its session. Stopped sessions are corrected on the Mac's timeline editor or the iOS form.
In the preview build, Screen time › Color by Project shows synthetic projects and rules
(`ProjectsPreview`) over the synthetic day, and Settings › Screen time edits them in memory.
`--page=screen-time -screen.colorBy project` opens straight into that view.
After an intended change to project attribution, regenerate the shared seeded cases with
`bun scripts/generate-project-fixtures.ts`; the TypeScript and Swift tests both read them.

Session history has keyset pagination and account-scoped single-record lookup;
older records are not limited by the latest-200 polling window. Work intervals
can be corrected, moved to another project, split or deleted without changing raw
recordings. All timer changes require both `tasks:read` and `tasks:write` and server
acknowledgement; cached sessions are read-only offline.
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

## iPhone and iPad development

`test:ios` and the iOS UI tests still describe the old task UI and will fail until they
are rewritten (see [the roadmap](BTD.md#plane-and-calendar-november-10-superseded)). `bun run
build:ios` works.

The iOS destination supports iOS 26 and later and uses `app/project.yml`
and the same `btd` scheme as macOS.
The app shares `PlaneModel` and the calendar with the Mac and keeps Keychain sessions. Native controls and charts adapt to iPhone and iPad.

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
its own temporary synthetic Bun server/database.
It never uses the production service or another simulator's data.
Debug `--demo` launches synthetic previews with synthetic work items.

The app starts signed out. The displayed production address is only a form
default; it makes no request before explicit sign in. Screen time reads the
Mac's uploaded recordings and cached results; iOS does not record phone usage.
