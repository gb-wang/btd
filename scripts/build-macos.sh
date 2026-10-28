#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mode="${1:---local}"
configuration=Debug
identity=-
bundle=me.gbwang.btd.local
case "$mode" in
  --local) ;;
  --preview) bundle=me.gbwang.btd.preview ;;
  --release)
    configuration=Release
    bundle=me.gbwang.btd
    identity="${BTD_SIGNING_IDENTITY:?Set BTD_SIGNING_IDENTITY to your authorized signing identity}"
    ;;
  *) echo 'Usage: build-macos.sh --local|--preview|--release' >&2; exit 2 ;;
esac
xcodegen generate --spec Mac/project.yml
xcodebuild -project Mac/btd.xcodeproj -scheme btd -configuration "$configuration" \
  -destination 'platform=macOS,arch=arm64' -derivedDataPath "Mac/build/$bundle" \
  -clonedSourcePackagesDirPath Mac/build/SourcePackages -disableAutomaticPackageResolution \
  CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="$identity" CODE_SIGNING_ALLOWED=YES \
  PRODUCT_BUNDLE_IDENTIFIER="$bundle" build
printf '%s\n' "$PWD/Mac/build/$bundle/Build/Products/$configuration/btd.app"
