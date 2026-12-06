# Production

The dedicated service runs at https://btd.gbwang.me on gbwang, with its root at
`/home/ubuntu/services/btd`. Nginx terminates HTTPS with the certificate in
`/etc/letsencrypt/live/btd.gbwang.me`. Bun binds to `127.0.0.1:3030` only.
Certbot's existing timer renews certificates and its existing deploy hook reloads
Nginx. The btd login routes have a separate rate limit.

Verified live: public and origin HTTPS return the same clean Git build; HTML and
metadata are uncached, unauthenticated task access returns 401, HTTP redirects
to HTTPS, the service survives a deployment restart, and the systemd backup
finishes successfully. The certificate expires January 26, 2027; renewal is
managed by the enabled Certbot timer. Use `/etc/ssl/certs/ca-certificates.crt`
explicitly for curl checks on this host if its default trust lookup is stale.

## Runtime and data

`btd.service` uses `NODE_ENV=production`, `PORT=3030`,
`BTD_DATABASE=/home/ubuntu/services/btd/data/server.sqlite` and the imported owner
name, from `config/server.env` (mode 600). No plaintext owner password is needed
after import. Production refuses demo mode, an absent database path and a build
without a clean Git revision. Existing bkemo password hashes are verified and
upgraded to Argon2 on the first successful sign in. Legacy access tokens and
recorder credentials are not enabled; new clients sign in separately.

`current` points to a release's `app` folder. Runtime data, configuration, backups
and encrypted recovery files are outside release folders and outside Git.
The daily backup timer runs around 04:30 UTC, makes a consistent SQLite snapshot,
checks its integrity and retains fourteen days. Encrypted original recovery
archives are retained separately under `data/recovery` without automatic expiry.

## Agents (rakazo)

btd also runs the rakazo front on `127.0.0.1:3031`. nginx serves it on
`https://agents.gbwang.me` over 443 with the server block in
`scripts/deploy/rakazo-front.conf`, using btd's certificate expanded to that name. The rakazo address is entered in Settings › Agents. It is not set
up on the server yet. Setup and limits: [RAKAZO.md](RAKAZO.md#production).

The Hermes connection was removed on November 14. Its saved settings and bot keys (`meta`
row `config:agents`), the `agent_files` table and `data/agent-files` remain in production
untouched; nothing reads them. Remove them by hand after a backup when you no longer want
them. btd's installed nginx site may still hold the `/api/v1/agents/upload` location, and the
Hermes host's nginx the `/hermes-api/` location if it was ever added; both can go.

## Deployment

Run `./scripts/deploy.sh` on the Mac for a complete production update. It uses the
`gb-wang` GitHub CLI account, confirms the private repository and main branch,
runs synthetic TypeScript/Swift/recorder/permission checks, and compiles Release
before committing. It commits current source changes, builds the clean revision,
pushes through gh authentication, deploys that same revision with SSH, and
installs and launches `/Applications/btd.app`. Use `--message "..."` for the
commit message and `--no-launch` to install without launching. It stops on any
failed step; an unpushed or failed server release is never installed as success.
A local lock prevents overlapping runs, and the server activation has a host lock.
Re-running a completed revision is safe and skips an already healthy server.

The Mac application uses Release configuration, bundle identifier
`btd.gbwang.me`, bundle name `btd`, and the production server `https://btd.gbwang.me`.
Its version, build number and Git revision are embedded before signing and
match the server's Git revision. `btd --print-build` and `btd --print-server`
report only build configuration, without signing in or starting the recorder.
Production rejects demo launch switches and development server addresses.

`bun run build:macos` and `bun run install:macos` now default to production.
The installer verifies the signature, clean revision and embedded environment
before replacing the installed app. `--candidate` installs the same production
identity from uncommitted source for the owner to check before deployment; the
deploy pipeline replaces it with the committed build. Privacy grants persist
across updates because the identifier and signing certificate never change;
see [app identity and privacy grants](LOCAL-DEVELOPMENT.md#app-identity-and-privacy-grants). The tracker, menu bar and screen time are
included in Release; the existing recorder storage and stable device preference
suite stay in place. A one time preference handoff copies the timer and shortcut
and retains an existing session only when it already names the production host.
No development account or database is copied into the production account.
Changing the bundle identity requires fresh macOS Accessibility and browser
Automation grants where those features are enabled. Recording stays under the
owner's existing settings; installation does not enable title/site recording.

Signing prefers Developer ID Application, then an available Apple Development
certificate for installation on this Mac. The latter does not constitute a
notarized distribution release. Public distribution still requires Developer ID
and notarization. Set `BTD_SIGNING_IDENTITY` to choose a certificate explicitly.

Run `sh scripts/deploy-server.sh` after committing source changes. It transfers a
Git bundle through SSH, creates a new release, installs the locked dependencies,
runs synthetic tests and typecheck, and builds from the clean revision. It takes
a backup before changing `current`, restarts systemd, and checks the actual Git
revision returned by health. Failed startup restores the previous release link.
The first deployment requires the service units and environment file to exist.

Deployment configuration lives in `scripts/deploy/`. An installation using the
former `deploy/backup.ts` path needs a one time backup unit update with its first
rollout of this layout. Pause `btd-backup.timer` on the server before that rollout;
the deployment pipeline still takes its backup from the previous release before
switching `current`. After the new release is healthy, run on the server:

```sh
cd /home/ubuntu/services/btd/current
sudo install -m 644 scripts/deploy/btd-backup.service /etc/systemd/system/btd-backup.service
sudo systemctl daemon-reload
sudo systemctl start btd-backup.service
sudo systemctl start btd-backup.timer
```

If rollout fails before switching, resume the timer with the original unit. A
later rollback to the old layout must also restore that release's backup unit
and reload systemd before resuming its timer. Moving source files locally does
not update an already installed server unit.

The remote host needs no GitHub token. `BTD_DEPLOY_HOST` and `BTD_DEPLOY_KEY` can
override the default gbwang SSH alias and `~/.ssh/gbwang` key. This script deploys
only when the owner explicitly asks; its presence does not authorize future runs.

`/api/version` and `/healthz` publish version, build number, full Git revision,
artifact identity and build time. The build number defaults to the Git commit
count. The browser checks both Git revision and artifact identity every minute,
on focus and after reconnecting. HTML, metadata and browser assets use no store.
A new version refreshes only while visible and idle, without a draft or pending
write. A per target guard prevents stale proxies from causing a reload loop.
The browser retains its session. This mechanism does not install Mac binaries.

## Agent deploy (Chief)

Chief deploys the server, never the Mac apps, and only when the owner says "deploy" in the
btd chat. Chief's key can run one command on gbwang: `scripts/deploy/agent-deploy.sh`,
installed as `/home/ubuntu/services/btd/bin/agent-deploy`. It accepts only `status` and
`deploy <40 hex sha>` with a git bundle on stdin whose `main` is that sha, builds and tests
the release as `deploy-server.sh` does, activates it with `activate.sh` under `deploy.lock`
(rollback on a failed health check), keeps older releases, and logs every call to
`logs/agent-deploy.log`. Anything else is refused with exit 2.

Install once on gbwang, from a checkout of the reviewed commit:

```sh
install -m 755 scripts/deploy/agent-deploy.sh /home/ubuntu/services/btd/bin/agent-deploy
install -d -m 700 /home/ubuntu/services/btd/logs /home/ubuntu/services/btd/incoming
command -v flock
```

The line in `/home/ubuntu/.ssh/authorized_keys` has this shape (public key shortened):

```
from="<openbot server address>",restrict,command="/home/ubuntu/services/btd/bin/agent-deploy" ssh-ed25519 AAAA... openbot-chief-btd-deploy
```

Limits to know. The key can deploy only code that builds on the revision served today:
the script refuses a bundle whose `main` does not descend from `current`'s commit, and it
refuses when `current` is missing. gbwang has no GitHub access, so it cannot check that the
commit is on GitHub `main`; only Chief's runner checks that. Whoever holds the key can still
deploy their own commit on top of the live one. The stronger fix, a read only GitHub deploy
key on gbwang to check `origin/main`, is the owner's choice. Chief cannot roll back to an older commit through this key; rollback
stays with the owner (`scripts/deploy.sh`) or with `activate.sh`'s automatic rollback after a
failed health check. The script ignores
`BTD_AGENT_BASE` safely only while sshd's `AcceptEnv` does not list it (Ubuntu passes
`LANG` and `LC_*` only).

To revoke, delete that line. Chief deploys from a btd checkout on the OpenBot server with
`sh scripts/agent-deploy-remote.sh <sha>` (sha must be `origin/main`); it then checks that
`/api/version` reports that revision, not dirty. `sh scripts/agent-deploy-remote.sh status`
shows the current release.

## Plane cutover

Not done yet; deploying needs the owner's go-ahead. The server and clients must move
together, because the old task routes are gone: installed Mac and iPhone apps lose their
tasks and timer the moment this server is live, until they are updated.

Before it can run, `test:macos-window` must compile: `scripts/deploy.sh` stops at it.

1. Deploy. `deploy-server.sh` takes a backup first, which matters because the first start
   rewrites timer sessions once, in place, onto projects. It also adds columns to
   `projects` and creates the work item tables. The old task tables are left as they are
   and are no longer read.
2. Each project gets Plane's default states the first time work items are read. No tasks
   are imported ([work items](WORK-ITEMS.md#not-yet)).
3. Install the Mac and iPhone apps.

After the first upload from the new Mac app, the server's recorded days and its backups
hold whole page addresses. Turn off Settings › Screen time › Record whole page addresses
to keep them off.
