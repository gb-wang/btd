#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
check_directory=$(mktemp -d "${TMPDIR:-/tmp}/btd-responsive-check.XXXXXX")
trap 'rm -rf "$check_directory"' EXIT HUP INT TERM
swift build --package-path BtdKit --disable-automatic-resolution --disable-sandbox >/dev/null
swiftc -swift-version 6 -D DEBUG -parse-as-library -default-isolation MainActor \
  -I BtdKit/.build/debug -I BtdKit/.build/checkouts/GRDB.swift/Sources/GRDBSQLite \
  -module-cache-path "$check_directory/cache" \
  Mac/Sources/ScreenTimeModel.swift Mac/Sources/ScreenTimePreview.swift \
  Mac/Sources/FocusTracker.swift Mac/Sources/RecorderPermissions.swift \
  Mac/Checks/ResponsivenessChecks.swift BtdKit/.build/debug/libBtdKit.a BtdKit/.build/debug/GRDB.o \
  -o "$check_directory/checks"
BTD_TRACKER_HEADLESS=1 "$check_directory/checks"
