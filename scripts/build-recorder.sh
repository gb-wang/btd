#!/bin/sh
# Builds btd Recorder (docs/adr/0004-stable-recorder.md). The recorder keeps the bundle
# id btd.gbwang.me and the signing certificate across releases, so macOS keeps its
# Accessibility and Automation grants. Ship it rarely: the UI ships with the server.
set -eu
cd "$(dirname "$0")/.."
mode="${1:---production}"
configuration=Release
environment=production
bundle=btd.gbwang.me
server=https://btd.gbwang.me
case "$mode" in
  --production) ;;
  --local) configuration=Debug; environment=development; bundle=me.gbwang.btd.recorder.local; server="${BTD_SERVER_URL:-http://127.0.0.1:3000}" ;;
  *) echo 'Usage: build-recorder.sh --production|--local' >&2; exit 2 ;;
esac
identity="${BTD_SIGNING_IDENTITY:-}"
if [ "$environment" = production ] && [ -z "$identity" ]; then
  identity=$(security find-identity -v -p codesigning 2>/dev/null | awk '/Developer ID Application:/ {print $2; exit}')
  if [ -z "$identity" ]; then identity=$(security find-identity -v -p codesigning 2>/dev/null | awk '/Apple Development:/ { print $2; exit }'); fi
  if [ -z "$identity" ]; then echo 'Production requires an installed signing identity. Set BTD_SIGNING_IDENTITY.' >&2; exit 2; fi
fi
identity="${identity:--}"
xcodegen generate --spec app/project.yml >/dev/null
revision=$(git rev-parse HEAD)
dirty=NO
if [ -n "$(git status --porcelain)" ]; then dirty=YES; fi
if [ "$environment" = production ] && [ "$dirty" = YES ] && [ "${BTD_CANDIDATE:-0}" != 1 ] && [ "${BTD_VALIDATE_ONLY:-0}" != 1 ]; then
  echo 'Commit source before producing the production recorder (or set BTD_CANDIDATE=1 to try one).' >&2; exit 2
fi
xcodebuild -project app/btd.xcodeproj -scheme btdRecorder -configuration "$configuration" \
  -destination 'platform=macOS,arch=arm64' -derivedDataPath "app/Recorder/build/$bundle" \
  -clonedSourcePackagesDirPath app/Mac/build/SourcePackages -disableAutomaticPackageResolution \
  CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="$identity" CODE_SIGNING_ALLOWED=YES \
  PRODUCT_BUNDLE_IDENTIFIER="$bundle" BTD_SERVER_URL="$server" BTD_ENVIRONMENT="$environment" \
  BTD_GIT_REVISION="$revision" BTD_SOURCE_DIRTY="$dirty" build
app="$PWD/app/Recorder/build/$bundle/Build/Products/$configuration/btd Recorder.app"
codesign --verify --deep --strict "$app"
codesign -d --entitlements - "$app" 2>/dev/null | grep -q 'com.apple.security.automation.apple-events' || { echo 'The Apple Events entitlement is missing.' >&2; exit 1; }
"$app/Contents/MacOS/btd Recorder" --print-build
printf '%s\n' "$app"
