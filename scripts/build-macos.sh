#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mode="${1:---production}"
configuration=Release
environment=production
bundle=btd.gbwang.me
server=https://btd.gbwang.me
case "$mode" in
  --production|--release) ;;
  --local) configuration=Debug; environment=development; bundle=me.gbwang.btd.local; server="${BTD_SERVER_URL:-}" ;;
  --preview) configuration=Debug; environment=preview; bundle=me.gbwang.btd.preview; server="" ;;
  *) echo 'Usage: build-macos.sh --production|--local|--preview' >&2; exit 2 ;;
esac
identity="${BTD_SIGNING_IDENTITY:-}"
if [ "$environment" = production ] && [ -z "$identity" ]; then
  identity=$(security find-identity -v -p codesigning 2>/dev/null | awk '/Developer ID Application:/ {print $2; exit}')
  if [ -z "$identity" ]; then
    identity=$(security find-identity -v -p codesigning 2>/dev/null | awk '/Apple Development: GUANBO WANG/ { print $2; exit }')
    if [ -z "$identity" ]; then identity=$(security find-identity -v -p codesigning 2>/dev/null | awk '/Apple Development:/ { print $2; exit }'); fi
  fi
fi
if [ "$environment" = production ] && { [ -z "$identity" ] || [ "$identity" = - ]; }; then
  echo 'Production requires an installed signing identity. Set BTD_SIGNING_IDENTITY.' >&2; exit 2
fi
identity="${identity:--}"
xcodegen generate --spec app/project.yml
revision=$(git rev-parse HEAD)
number=$(git rev-list --count HEAD)
dirty=NO
if [ -n "$(git status --porcelain)" ]; then dirty=YES; fi
# A candidate is the production identity built from uncommitted source, so the
# owner can check it with the same privacy grants before deploy.sh commits it.
if [ "$environment" = production ] && [ "$dirty" = YES ] && [ "${BTD_VALIDATE_ONLY:-0}" != 1 ] && [ "${BTD_CANDIDATE:-0}" != 1 ]; then
  echo 'Commit source before producing the installable production build. Use ./scripts/deploy.sh to validate, commit and deploy.' >&2; exit 2
fi
version=$(bun -p 'JSON.parse(require("fs").readFileSync("package.json", "utf8")).version')
xcodebuild -project app/btd.xcodeproj -scheme btd -configuration "$configuration" \
  -destination 'platform=macOS,arch=arm64' -derivedDataPath "app/Mac/build/$bundle" \
  -clonedSourcePackagesDirPath app/Mac/build/SourcePackages -disableAutomaticPackageResolution \
  CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="$identity" CODE_SIGNING_ALLOWED=YES \
  PRODUCT_BUNDLE_IDENTIFIER="$bundle" CURRENT_PROJECT_VERSION="$number" MARKETING_VERSION="$version" \
  BTD_SERVER_URL="$server" BTD_ENVIRONMENT="$environment" BTD_GIT_REVISION="$revision" BTD_SOURCE_DIRTY="$dirty" build
app="$PWD/app/Mac/build/$bundle/Build/Products/$configuration/btd.app"
codesign --verify --deep --strict "$app"
"$app/Contents/MacOS/btd" --print-build
if [ "$environment" = production ]; then
  test "$("$app/Contents/MacOS/btd" --print-server)" = https://btd.gbwang.me
  if "$app/Contents/MacOS/btd" --demo --print-build >/dev/null 2>&1; then echo 'Production accepted demo flags.' >&2; exit 1; fi
  if "$app/Contents/MacOS/btd" --url http://127.0.0.1:3000 --print-server >/dev/null 2>&1; then echo 'Production accepted a development server.' >&2; exit 1; fi
fi
printf '%s\n' "$app"
