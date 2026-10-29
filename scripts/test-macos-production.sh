#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
check_directory=$(mktemp -d "${TMPDIR:-/tmp}/btd-production-check.XXXXXX")
trap 'rm -rf "$check_directory"' EXIT HUP INT TERM
if [ ! -f app/BtdKit/.build/debug/libBtdKit.a ]; then
  swift build --package-path app/BtdKit --disable-automatic-resolution --disable-sandbox >/dev/null
fi
swiftc -swift-version 6 -parse-as-library \
  -I app/BtdKit/.build/debug -I app/BtdKit/.build/checkouts/GRDB.swift/Sources/GRDBSQLite \
  -module-cache-path "$check_directory/cache" \
  app/Mac/Sources/AppPreferences.swift app/Mac/Sources/LaunchOptions.swift app/Mac/Checks/ProductionChecks.swift \
  app/BtdKit/.build/debug/libBtdKit.a app/BtdKit/.build/debug/GRDB.o -o "$check_directory/checks"
"$check_directory/checks"
