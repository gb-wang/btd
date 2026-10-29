#!/bin/sh
# Deploy only a clean, committed source snapshot. Data stays outside releases.
set -eu
cd "$(dirname "$0")/.."
test -z "$(git status --porcelain)" || { echo 'Commit source changes before deploying.' >&2; exit 1; }
revision=$(git rev-parse HEAD)
case "$revision" in *[!0-9a-f]*|'') exit 1;; esac
test "${#revision}" -eq 40
host=${BTD_DEPLOY_HOST:-gbwang}
key=${BTD_DEPLOY_KEY:-$HOME/.ssh/gbwang}
release="/home/ubuntu/services/btd/releases/$revision"
ssh -o BatchMode=yes -o IdentityAgent=none -o IdentitiesOnly=yes -i "$key" "$host" "install -d -m 700 '$release'"
# A bundle preserves exact Git identity without storing GitHub credentials remotely.
bundle=$(mktemp /tmp/btd-release.XXXXXX)
trap 'rm -f "$bundle"' EXIT HUP INT TERM
git bundle create "$bundle" HEAD
ssh -o BatchMode=yes -o IdentityAgent=none -o IdentitiesOnly=yes -i "$key" "$host" "cat > '$release/source.bundle'" < "$bundle"
ssh -o BatchMode=yes -o IdentityAgent=none -o IdentitiesOnly=yes -i "$key" "$host" "flock /home/ubuntu/services/btd/deploy.lock sh -s -- '$release' '$revision'" <<'REMOTE'
set -eu
release=$1
revision=$2
export PATH=/home/ubuntu/services/btd/bin:$PATH
if [ ! -d "$release/app/.git" ]; then git clone --quiet "$release/source.bundle" "$release/app"; fi
rm "$release/source.bundle"
cd "$release/app"
git checkout --quiet --detach "$revision"
if git remote get-url origin >/dev/null 2>&1; then git remote remove origin; fi
test -z "$(git status --porcelain)"
base=/home/ubuntu/services/btd
if [ "$(readlink "$base/current" || true)" = "$release/app" ] && \
  curl -fsS http://127.0.0.1:3030/healthz 2>/dev/null | bun -e 'try { const r=await Bun.stdin.json(); if(!r.ok || r.build.revision !== process.argv[1] || r.build.dirty) process.exit(1); } catch { process.exit(1); }' "$revision"; then
  echo "Production already serves Git revision $revision"; exit 0
fi
bun install --frozen-lockfile
bun run test
bun run typecheck
NODE_ENV=production bun run web:build
test "$(git rev-parse HEAD)" = "$revision"
test -z "$(git status --porcelain)"
sh scripts/deploy/activate.sh "$base" "$release/app" "$revision"
REMOTE
