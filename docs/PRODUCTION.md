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

## Transfer receipt, October 28, 2026

The owner approved the exact classifier selection from the encrypted export:
34 tasks retained, including 15 converted Done tasks archived, and 130 other
notes omitted from the active task database. The original encrypted export and
recovery key retain all source notes. No legacy bkemo records were deleted.

The transactional import retained one attachment, 49 nonestimated canonical task
events, 33 historical revisions, 22 recorder days containing 22,476 spans,
117 app icons and 20 historical reports. Two legacy overlapping samples were
preserved, together with the source durations; fresh uploads retain stricter
validation. Existing reports are available through the authenticated
`/api/v1/screen-time/reports?from=YYYY-MM-DD&to=YYYY-MM-DD` route.
Daily AI reports start once the owner saves an Anthropic or OpenRouter key in web
Settings → Security & API (or `ANTHROPIC_API_KEY` / `OPENROUTER_API_KEY` is in `config/server.env`); see
docs/AI-REPORT.md. The production owner already exists, so web registration is
closed there. Mac and iPhone sign in with access tokens made on the web. Their
field shape was read from production, keys and types only, on November 2, 2026.

An independent verifier compared all task fields, attachment and icon hashes,
every recorder span and historical report against the encrypted source, checked
SQLite integrity and foreign keys, then repeated verification on a restored
backup. The local `export` folder was deleted only after these checks passed.
Private conversion evidence stays in ignored `.btd-evidence` storage; real
content, exports, keys and runtime data never enter the source repository.

This is a transfer from the supplied export snapshot. Legacy writers have not
been retired or frozen, and later edits to bkemo are not automatically imported.
Browser feature gaps, iPhone support, native distribution and long term daily
acceptance remain tracked in [the roadmap](BTD.md). A working deployment does not close them.

## Version 0.2.0 release

This release includes native window hiding and settings fixes, background sync
and screen time responsiveness work, the ranked Dashboard feed with hidden
synced priority metadata, and the shared native iOS source. The server advertises
`priorityScores`; activate it before installing the new Mac client. Native
priority fields live inside the existing per task JSON snapshots and need no
destructive database migration. Existing sessions and recorder storage remain
in place. iOS physical signing and installation are not part of the Mac release.

The authorized release uses the existing deploy pipeline: synthetic validation,
signed Release compilation, commit/push, locked server deployment with a backup
and startup rollback, then installation of the same clean revision on this Mac.
