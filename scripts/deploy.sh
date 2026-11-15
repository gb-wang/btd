#!/bin/sh
# Owner-invoked production pipeline: validate, commit, push, deploy and install.
set -eu
cd "$(dirname "$0")/.."
message='Deploy btd production server, Mac recorder and shell'
launch=1
case "${1:-}" in
  --help|-h) echo 'Usage: ./scripts/deploy.sh [--message "commit message"] [--no-launch]'; exit 0 ;;
esac
while [ $# -gt 0 ]; do
  case "$1" in
    --message) test $# -ge 2 || exit 2; message=$2; shift 2 ;;
    --no-launch) launch=0; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
test "$(uname -s)" = Darwin || { echo 'Run this pipeline on the Mac that will install btd.' >&2; exit 1; }
test "$(git branch --show-current)" = main || { echo 'Switch to main before a production deployment.' >&2; exit 1; }
test -z "$(git diff --name-only --diff-filter=U)" || { echo 'Resolve merge conflicts before deployment.' >&2; exit 1; }
lock=$(git rev-parse --git-path btd-deploy.lock)
mkdir "$lock" 2>/dev/null || { echo 'A deployment is already running for this checkout.' >&2; exit 1; }
trap 'rmdir "$lock"' EXIT HUP INT TERM
login=$(gh api user --jq .login)
if [ "$login" != gb-wang ]; then gh auth switch --hostname github.com --user gb-wang; fi
test "$(gh api user --jq .login)" = gb-wang
test "$(gh repo view gb-wang/btd --json isPrivate --jq .isPrivate)" = true
case "$(git remote get-url origin)" in
  https://github.com/gb-wang/btd.git|git@github.com:gb-wang/btd.git) ;;
  *) echo 'origin must be the private gb-wang/btd repository.' >&2; exit 1 ;;
esac
identity="${BTD_SIGNING_IDENTITY:-}"
if [ -z "$identity" ]; then identity=$(security find-identity -v -p codesigning | awk '/Developer ID Application:/ {print $2; exit}'); fi
# Prefer the owner's team (GUANBO WANG) over any other development certificate.
if [ -z "$identity" ]; then identity=$(security find-identity -v -p codesigning | awk '/Apple Development: GUANBO WANG/ {print $2; exit}'); fi
if [ -z "$identity" ]; then identity=$(security find-identity -v -p codesigning | awk '/Apple Development:/ {print $2; exit}'); fi
test -n "$identity" && test "$identity" != - || { echo 'A signing certificate is required.' >&2; exit 1; }
export BTD_SIGNING_IDENTITY="$identity"
echo '==> Validating source with synthetic data'
bun install --frozen-lockfile
bun run test
bun run typecheck
BTD_TEST_KEYCHAIN=1 bun run test:local
bun run test:macos-permissions
bun run test:macos-window
bun run test:macos-responsiveness
bun run test:macos-recorder-safety
bun run test:macos-production
echo '==> Compiling the recorder and the shell before committing'
BTD_VALIDATE_ONLY=1 sh scripts/build-recorder.sh --production
(unset BTD_SHELL_URL BTD_RECORDER_ID; PATH="$HOME/.cargo/bin:$PATH" bun run shell:build)
echo '==> Committing the validated source'
git config user.name "$(gh api user --jq '.name // .login')"
git config user.email "$(gh api user --jq '.id | tostring')+gb-wang@users.noreply.github.com"
git add -A
git diff --cached --check -- . ':!app/Mac/Resources/Fonts/OFL-SNPro.txt'
if ! git diff --cached --quiet; then git commit -m "$message"; fi
echo '==> Building the final committed recorder and shell'
sh scripts/build-recorder.sh --production
(unset BTD_SHELL_URL BTD_RECORDER_ID; PATH="$HOME/.cargo/bin:$PATH" bun run shell:build)
revision=$(git rev-parse HEAD)
test -z "$(git status --porcelain)"
echo '==> Pushing through the active GitHub CLI account'
git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push origin HEAD:main
# A new version in package.json gets its release tag on the deployed revision; an existing tag is left alone.
version=$(bun -e 'console.log(require("./package.json").version)')
tag="v$version"
git -c credential.helper= -c 'credential.helper=!gh auth git-credential' fetch --quiet origin "refs/tags/$tag:refs/tags/$tag" 2>/dev/null || true
if git rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
  echo "==> $tag is already tagged; no new release tag"
else
  echo "==> Tagging $tag"
  git tag -a "$tag" "$revision" -m "btd $version"
  git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push origin "refs/tags/$tag"
fi
echo '==> Deploying the same Git revision on gbwang'
sh scripts/deploy-server.sh
echo '==> Installing the matching btd Recorder and btd shell'
if [ "$launch" -eq 1 ]; then sh scripts/install-mac-apps.sh --no-build; else sh scripts/install-mac-apps.sh --no-build --no-launch; fi
echo "Production server, btd Recorder and the btd shell deployed from $revision"
