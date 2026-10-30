#!/bin/sh
# Synthetic AppKit only: no AX automation, server, account data or installation.
set -eu
cd "$(dirname "$0")/.."
# Rebuild the preview so the harness links the current shared grammar.
./scripts/build-macos.sh --preview
products="$PWD/app/Mac/build/me.gbwang.btd.preview/Build/Products/Debug"
check_directory=$(mktemp -d "${TMPDIR:-/tmp}/btd-capture-check.XXXXXX")
trap 'rm -rf "$check_directory"' EXIT HUP INT TERM
swiftc -swift-version 6 -parse-as-library -default-isolation MainActor \
  -module-cache-path "$check_directory/cache" -I "$products" -I app/Mac/build/SourcePackages/checkouts/GRDB.swift/Sources/GRDBSQLite \
  app/Mac/Sources/CaptureTokenEditor.swift scripts/fixtures/CaptureEditorHarness.swift \
  "$products/BtdKit.o" "$products/BtdUI.o" "$products/GRDB.o" -lsqlite3 \
  -o "$check_directory/checks"
"$check_directory/checks"
