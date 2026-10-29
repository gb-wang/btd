#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
check_directory=$(mktemp -d "${TMPDIR:-/tmp}/btd-permission-check.XXXXXX")
trap 'rm -rf "$check_directory"' EXIT HUP INT TERM
swiftc -swift-version 6 -parse-as-library -module-cache-path "$check_directory/cache" \
  app/Mac/Sources/RecorderPermissions.swift app/Mac/Checks/PermissionStateChecks.swift \
  -o "$check_directory/checks"
"$check_directory/checks"
