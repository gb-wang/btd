#!/bin/sh
# Signs the btd shell (shell/src-tauri/target/release/bundle/macos/btd.app) after `tauri build`.
#
# Tauri signs the bundle ad hoc under the binary's name (`btd_shell`), not the bundle id
# (`me.gbwang.btd`). macOS refuses notification permission to an app whose signing identifier
# does not match its bundle id: UNUserNotificationCenter answers UNErrorDomain 1 at once, without
# asking, and the app never appears in System Settings › Notifications. That is why btd showed no
# notification at all until November 17, 2026. So the bundle is signed again here under its
# bundle id, with the same certificate as btd Recorder when one is installed, so a rebuild keeps
# the owner's choice. The shell needs no entitlements and is not notarized.
set -eu
cd "$(dirname "$0")/.."
app="${1:-shell/src-tauri/target/release/bundle/macos/btd.app}"
test -d "$app" || { echo "No shell at $app; run tauri build first." >&2; exit 1; }
bundle=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")
identity="${BTD_SIGNING_IDENTITY:-}"
if [ -z "$identity" ]; then
  identity=$(security find-identity -v -p codesigning 2>/dev/null | awk '/Developer ID Application:/ {print $2; exit}')
  if [ -z "$identity" ]; then identity=$(security find-identity -v -p codesigning 2>/dev/null | awk '/Apple Development:/ { print $2; exit }'); fi
fi
identity="${identity:--}"
codesign --force --sign "$identity" --identifier "$bundle" "$app"
codesign --verify --strict "$app"
signed=$(codesign -dv "$app" 2>&1 | sed -n 's/^Identifier=//p')
test "$signed" = "$bundle" || { echo "The shell is signed as $signed, not $bundle." >&2; exit 1; }
echo "Signed $app as $bundle ($( [ "$identity" = - ] && echo 'ad hoc' || echo 'certificate' ))"
