#!/bin/sh
# Checks that choosing a server with --url does not disturb the recorder.
set -eu
cd "$(dirname "$0")/.."
check_directory=$(mktemp -d "${TMPDIR:-/tmp}/btd-recorder-check.XXXXXX")
trap 'rm -rf "$check_directory"' EXIT HUP INT TERM

build_check() {
    swiftc -swift-version 6 -parse-as-library \
      -I app/BtdKit/.build/debug \
      -I app/BtdKit/.build/checkouts/GRDB.swift/Sources/GRDBSQLite \
      -module-cache-path "$check_directory/cache" \
      app/Mac/Checks/RecorderSafetyChecks.swift \
      app/BtdKit/.build/debug/libBtdKit.a \
      app/BtdKit/.build/debug/GRDB.o \
      -o "$check_directory/checks"
}

# The package is built on demand when its library is not there yet.
if [ ! -f app/BtdKit/.build/debug/libBtdKit.a ]; then
    swift build --package-path app/BtdKit --disable-automatic-resolution --disable-sandbox >/dev/null
fi
build_check
"$check_directory/checks"
