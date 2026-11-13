#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
check_directory=$(mktemp -d "${TMPDIR:-/tmp}/btd-responsive-check.XXXXXX")
trap 'rm -rf "$check_directory"' EXIT HUP INT TERM
swift build --package-path app/BtdKit --disable-automatic-resolution --disable-sandbox >/dev/null
swiftc -swift-version 6 -D DEBUG -parse-as-library -default-isolation MainActor \
  -I app/BtdKit/.build/debug -I app/BtdKit/.build/checkouts/GRDB.swift/Sources/GRDBSQLite \
  -module-cache-path "$check_directory/cache" \
  app/Mac/Sources/ScreenTimeModel.swift app/Mac/Sources/ScreenTimePreview.swift \
  app/Mac/Sources/FocusTracker.swift app/Mac/Sources/RecorderPermissions.swift \
  app/Mac/Checks/ResponsivenessChecks.swift app/BtdKit/.build/debug/libBtdKit.a app/BtdKit/.build/debug/GRDB.o \
  -o "$check_directory/checks"
BTD_TRACKER_HEADLESS=1 "$check_directory/checks"
