#!/bin/sh
# Chief's runner: sh scripts/agent-deploy-remote.sh <sha>|status, from a btd checkout.
# Deploys only the commit that is origin/main, then checks /api/version.
set -eu
host=${BTD_AGENT_HOST:-gbwang-deploy}
key=${BTD_AGENT_KEY:-$HOME/.ssh/openbot-chief-btd-deploy}
url=${BTD_URL:-https://btd.gbwang.me}
arg=${1:-}
remote() { ssh -o BatchMode=yes -o IdentitiesOnly=yes -i "$key" "$host" "$1"; }
if [ "$arg" = status ]; then remote status < /dev/null; exit; fi
case "$arg" in *[!0-9a-f]*|'') echo 'Usage: agent-deploy-remote.sh <40 hex sha>|status' >&2; exit 2 ;; esac
[ "${#arg}" -eq 40 ] || { echo 'Need the full 40 character sha' >&2; exit 2; }
git fetch --quiet origin
main=$(git rev-parse origin/main)
[ "$main" = "$arg" ] || { echo "Refused: $arg is not origin/main ($main)" >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git init --quiet --bare "$tmp/repo.git"
git push --quiet "$tmp/repo.git" "$arg:refs/heads/main"
git -C "$tmp/repo.git" bundle create --quiet "$tmp/source.bundle" main
remote "deploy $arg" < "$tmp/source.bundle"
version=$(curl -fsS "$url/api/version")
rev=$(printf '%s' "$version" | sed -n 's/.*"revision":"\([0-9a-f]*\)".*/\1/p')
dirty=$(printf '%s' "$version" | sed -n 's/.*"dirty":\(true\|false\).*/\1/p')
echo "deployed $arg; live revision $rev, dirty ${dirty:-unknown}"
# /api/version may report a short revision; accept a prefix of 7 or more.
[ "${#rev}" -ge 7 ] && [ "${arg#"$rev"}" != "$arg" ] && [ "$dirty" = false ] || { echo 'Version check failed' >&2; exit 1; }
