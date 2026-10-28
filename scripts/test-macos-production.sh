#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
check_directory=$(mktemp -d "${TMPDIR:-/tmp}/btd-production-check.XXXXXX")
trap 'rm -rf "$check_directory"' EXIT HUP INT TERM
if [ ! -f BtdKit/.build/debug/libBtdKit.a ]; then
  swift build --package-path BtdKit --disable-automatic-resolution --disable-sandbox >/dev/null
fi
swiftc -swift-version 6 -parse-as-library \
  -I BtdKit/.build/debug -I BtdKit/.build/checkouts/GRDB.swift/Sources/GRDBSQLite \
  -module-cache-path "$check_directory/cache" \
  Mac/Sources/AppPreferences.swift Mac/Sources/LaunchOptions.swift Mac/Checks/ProductionChecks.swift \
  BtdKit/.build/debug/libBtdKit.a BtdKit/.build/debug/GRDB.o -o "$check_directory/checks"
"$check_directory/checks"
