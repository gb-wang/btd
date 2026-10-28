# Local development

The active server is a fresh Bun/SQLite implementation. It binds to 127.0.0.1.
Do not import the archived bkemo server or run its Prisma migrations here.

## Running server for this session

URL: http://127.0.0.1:43983
Username: synthetic-owner
Password: synthetic-password
Database: /tmp/btd-live-integration/server.sqlite

These credentials and records are synthetic. The fixture token sk-demo-phase2
exists only when BTD_LOCAL_DEMO=1. Normal mode never provisions that fixture token.
The browser bundle is served from web/dist. Rebuild it after browser changes.
An already open demo Mac app cannot connect to any server; use a local build.

## Start your own local instance

From the btd root:

```sh
bun install
bun run web:build
BTD_LOCAL_DEMO=1 BTD_LOCAL_DATABASE=.btd-local/server.sqlite PORT=3000 bun run server/src/index.ts
```

For a local instance without fixture credentials, set BTD_OWNER_NAME and
BTD_OWNER_PASSWORD instead of BTD_LOCAL_DEMO. They provision the first owner;
changing the environment does not reset an existing account password.
The database and local runtime files are ignored by Git. Never copy production
credentials or real databases into a test environment.

## Native build

```sh
bun run build:macos:local
```

This creates an ad hoc signed local app with bundle id me.gbwang.btd.local.
Sign in to the chosen localhost URL with the synthetic credentials above.
Recording, titles and websites are off by default. The owner must choose to
start recording and grant any required macOS permissions.

The output is Mac/build/me.gbwang.btd.local/Build/Products/Debug/btd.app.
The preview build uses a different bundle id and stays in demo mode:

```sh
bun run build:macos:preview
```

A release script exists but is not a verified distribution workflow. It requires
BTD_SIGNING_IDENTITY and explicit release authorization before use. Nothing here
notarizes, uploads or deploys an app.

## Installed app and the server address

```sh
bun run install:macos                       # production Release, btd.gbwang.me
bun run install:macos -- --local --url 127.0.0.1:3000
bun run install:macos -- --no-launch         # production, without launching
```

Production builds use the bundle identifier and bundle name btd.gbwang.me and
accept only https://btd.gbwang.me. Use ./deploy.sh for the complete commit,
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

Current evidence:

1. /tmp/btd-local-all-tests.log
2. /tmp/btd-local-integration-final.log
3. /tmp/btd-local-mac-build.log
4. /tmp/btd-local-mac-self-test.log
5. /tmp/btd-web-live-check.log
6. /tmp/btd-round-test/mac-build.log
7. /tmp/btd-round-test/native-integration.log
8. /tmp/btd-round-test/http-verification.log
9. /tmp/btd-round-test/mac-self-test.log

The earlier UI runner failures are historical. The owner later authorized native
UI testing and permissions. Read [the Mac test round](MACOS-TEST-ROUND.md) for
observed passes, four fixes and remaining checks. Task/file fixtures are synthetic;
the authorized recorder round also captured actual Mac activity. Recording and
title/site options are now off. Raw activity stays in local runtime storage.

The exact final local app was selected in Device Control and Data Access after
owner authentication and restarted. System Settings shows btd allowed, but the
running app still reports Accessibility unavailable when title recording is
temporarily enabled. This check remains open; it was not bypassed. A rebuilt ad
hoc binary also required sign in again, while unchanged build relaunch preserved
the session. Stable signing/permission identity needs separate verification.

No external AI request, Google Calendar connection or production migration was
performed during this test round.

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

Followup receipts: `/tmp/btd-permission-refresh-checks.log`,
`/tmp/btd-permission-refresh-build.log`, `/tmp/btd-permission-refresh-native.log`
and `/tmp/btd-permission-refresh-smoke.log`. A startup stack sample also found a
Keychain authentication wait after rebuilding. Automatic token reads now skip
items requiring authentication UI; explicit sign in remains available.
