#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mode="${1:---simulator}"
case "$mode" in
  --simulator) destination='generic/platform=iOS Simulator'; derived=app/iOS/build; signing=YES ;;
  --device) destination='generic/platform=iOS'; derived=app/iOS/build/device; signing=NO ;;
  *) echo 'Usage: build-ios.sh --simulator|--device' >&2; exit 2 ;;
esac
xcodegen generate --spec app/project.yml
xcodebuild -project app/btd.xcodeproj -scheme btd -configuration Debug \
  -destination "$destination" -derivedDataPath "$derived" \
  -clonedSourcePackagesDirPath app/Mac/build/SourcePackages -disableAutomaticPackageResolution \
  CODE_SIGNING_ALLOWED="$signing" CODE_SIGN_IDENTITY=- ARCHS=arm64 build
