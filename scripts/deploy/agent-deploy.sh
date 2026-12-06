#!/bin/sh
# Forced command for Chief's deploy key on gbwang (see docs/PRODUCTION.md, Agent deploy).
# Accepts only "status" or "deploy <40 hex sha>" with a git bundle on stdin.
set -eu
# BTD_AGENT_BASE is for tests only. sshd still passes env names listed in AcceptEnv
# (Ubuntu default: LANG, LC_*) even under "restrict"; this is safe only while AcceptEnv
# does not list BTD_AGENT_BASE.
base=${BTD_AGENT_BASE:-/home/ubuntu/services/btd}
PATH=$base/bin:/usr/local/bin:/usr/bin:/bin
export PATH
umask 077
cmd=${SSH_ORIGINAL_COMMAND:-}
mkdir -p "$base/logs" "$base/incoming"

client=${SSH_CLIENT:-local}
client=${client%% *}
log() {
  safe=$(printf '%s' "$cmd" | tr -c 'a-zA-Z0-9 ._-' '?' | cut -c1-200)
  printf '%s %s %s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$client" "$safe" "$1" "$2" >> "$base/logs/agent-deploy.log"
}
# Log before writing to stderr: a gone client turns that write into SIGPIPE.
refuse() { log refused 2; echo "agent-deploy: refused${1:+: $1}" >&2; exit 2; }

sha=
case "$cmd" in
  status) ;;
  "deploy "*)
    sha=${cmd#deploy }
    [ "${#sha}" -eq 40 ] || refuse
    case "$sha" in *[!0-9a-f]*) refuse ;; esac ;;
  *) refuse ;;
esac

if [ "$cmd" = status ]; then
  cur=$(readlink "$base/current" || true)
  echo "current $(basename "$(dirname "$cur")")"
  echo "healthz $(curl -fsS http://127.0.0.1:3030/healthz 2>/dev/null || echo unreachable)"
  log ok 0
  exit 0
fi

release=$base/releases/$sha
bundle=
trap 'rm -f "$bundle"' EXIT
# dash skips the EXIT trap when a signal kills it; turn signals into a normal exit.
trap 'exit 141' HUP INT TERM PIPE
bundle=$(mktemp "$base/incoming/upload.XXXXXX")
max=314572800
head -c $((max + 1)) > "$bundle"
[ "$(wc -c < "$bundle")" -le "$max" ] || { echo 'agent-deploy: bundle above 300 MB' >&2; refuse; }
# bundle verify needs a repository, and sshd starts us in the home directory.
[ -d "$base/verify.git" ] || git init -q --bare "$base/verify.git"
git -C "$base/verify.git" bundle verify -q "$bundle" >/dev/null 2>&1 || refuse
[ "$(git bundle list-heads "$bundle" refs/heads/main 2>/dev/null)" = "$sha refs/heads/main" ] || refuse

exec 9> "$base/deploy.lock"
if ! flock -n 9; then echo 'agent-deploy: busy, another deploy holds deploy.lock' >&2; log failed 3; exit 3; fi

healthy() {
  curl -fsS http://127.0.0.1:3030/healthz 2>/dev/null | bun -e 'try { const r=await Bun.stdin.json(); if(!r.ok || r.build.revision !== process.argv[1] || r.build.dirty) process.exit(1); } catch { process.exit(1); }' "$sha"
}
build() {
  mkdir -p "$base/releases"
  mkdir -p -m 700 "$release"
  chmod 700 "$release"
  created=
  if [ ! -d "$release/app/.git" ]; then git clone --quiet "$bundle" "$release/app"; created=1; fi
  cd "$release/app"
  git checkout --quiet --detach "$sha"
  # Guard: only code that builds on the revision served today (see PRODUCTION.md).
  live=$(git -C "$(readlink "$base/current" || echo /nonexistent)" rev-parse HEAD 2>/dev/null || true)
  if [ -z "$live" ] || ! git merge-base --is-ancestor "$live" "$sha" 2>/dev/null; then
    cd "$base"; if [ -n "$created" ]; then rm -rf "$release"; fi
    # Inside the build subshell: exit 4, which the parent maps to 2 (tsc itself exits 2).
    log refused 2; echo 'agent-deploy: refused: not a descendant of the live revision' >&2; exit 4
  fi
  if git remote get-url origin >/dev/null 2>&1; then git remote remove origin; fi
  test -z "$(git status --porcelain)"
  if [ "$(readlink "$base/current" || true)" = "$release/app" ] && healthy; then
    echo "Production already serves Git revision $sha"; return 0
  fi
  bun install --frozen-lockfile
  bun run test
  bun run typecheck
  NODE_ENV=production bun run web:build
  test "$(git rev-parse HEAD)" = "$sha"
  test -z "$(git status --porcelain)"
  previous=$(readlink "$base/current" || true)
  if ! sh scripts/deploy/activate.sh "$base" "$release/app" "$sha"; then
    if [ "$(readlink "$base/current" || true)" = "$previous" ]; then log 'rolled back' 1; else log failed 1; fi
    exit 1
  fi
}
# Not under "if": that would switch off set -e inside build.
set +e
( set -e; build )
code=$?
set -e
if [ "$code" -eq 0 ]; then log ok 0; exit 0; fi
if [ "$code" -eq 4 ]; then exit 2; fi
# activate.sh failures are logged inside build; log anything earlier as failed.
tail -n 1 "$base/logs/agent-deploy.log" 2>/dev/null | grep -q " deploy $sha \(rolled back\|failed\) " || log failed "$code"
exit "$code"
