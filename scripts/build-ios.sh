#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mode="${1:---simulator}"
case "$mode" in
  --simulator) destination='generic/platform=iOS Simulator'; derived=iOS/build; signing=YES ;;
  --device) destination='generic/platform=iOS'; derived=iOS/build/device; signing=NO ;;
  *) echo 'Usage: build-ios.sh --simulator|--device' >&2; exit 2 ;;
esac
xcodegen generate --spec iOS/project.yml
xcodebuild -project iOS/btdIOS.xcodeproj -scheme btdIOS -configuration Debug \
  -destination "$destination" -derivedDataPath "$derived" \
  -clonedSourcePackagesDirPath Mac/build/SourcePackages -disableAutomaticPackageResolution \
  CODE_SIGNING_ALLOWED="$signing" CODE_SIGN_IDENTITY=- ARCHS=arm64 build
