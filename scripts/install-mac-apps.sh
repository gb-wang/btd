#!/bin/sh
# Installs the two Mac apps (docs/adr/0004-stable-recorder.md):
#   /Applications/btd Recorder.app  bundle id btd.gbwang.me, keeps the macOS grants
#   /Applications/btd.app           the Tauri shell, me.gbwang.btd, loads https://btd.gbwang.me
#
#   scripts/install-mac-apps.sh [--no-build] [--candidate] [--no-launch]
#
# The all-in-one Mac app that used to live at /Applications/btd.app shares the
# recorder's bundle id, so it is quit (closing its open span) and moved to the Trash.
# Recorded activity, preferences and the Keychain token stay where they are.
set -eu
cd "$(dirname "$0")/.."

build=1; candidate=0; launch=1
while [ $# -gt 0 ]; do
  case "$1" in
    --no-build) build=0; shift ;;
    --candidate) candidate=1; shift ;;
    --no-launch) launch=0; shift ;;
    -h|--help) sed -n 2,10p "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

recorder_built="app/Recorder/build/btd.gbwang.me/Build/Products/Release/btd Recorder.app"
shell_built="shell/src-tauri/target/release/bundle/macos/btd.app"
if [ "$build" -eq 1 ]; then
  echo '==> Building btd Recorder (production)'
  BTD_CANDIDATE="$candidate" sh scripts/build-recorder.sh --production
  echo '==> Building the btd shell (release)'
  (unset BTD_SHELL_URL BTD_RECORDER_ID; PATH="$HOME/.cargo/bin:$PATH" bun run shell:build)
fi
test -d "$recorder_built" && test -d "$shell_built" || { echo 'Build the recorder and the shell first.' >&2; exit 1; }

plist() { /usr/libexec/PlistBuddy -c "Print :$2" "$1/Contents/Info.plist"; }
codesign --verify --deep --strict "$recorder_built"
test "$(plist "$recorder_built" CFBundleIdentifier)" = btd.gbwang.me
test "$(plist "$recorder_built" BTDEnvironment)" = production
test "$(plist "$recorder_built" BTDBuildConfiguration)" = Release
test "$(plist "$recorder_built" BTDGitRevision)" = "$(git rev-parse HEAD)"
if [ "$candidate" -eq 0 ]; then test "$(plist "$recorder_built" BTDSourceDirty)" = NO; fi
codesign -d --entitlements - "$recorder_built" 2>/dev/null | grep -q com.apple.security.automation.apple-events
test "$(plist "$shell_built" CFBundleIdentifier)" = me.gbwang.btd
# Signed under its bundle id (scripts/sign-shell.sh), or macOS refuses it notifications without asking.
test "$(codesign -dv "$shell_built" 2>&1 | sed -n 's/^Identifier=//p')" = me.gbwang.btd || { echo 'The shell is not signed as me.gbwang.btd; run scripts/sign-shell.sh.' >&2; exit 1; }
grep -aq 'https://btd.gbwang.me' "$shell_built/Contents/MacOS/btd-shell"

quit() {
  pattern=$1; name=$2
  if pgrep -f "$pattern" >/dev/null 2>&1; then
    echo "==> Quitting $name"
    pkill -TERM -f "$pattern" 2>/dev/null || true
    count=0
    while pgrep -f "$pattern" >/dev/null 2>&1 && [ "$count" -lt 15 ]; do sleep 1; count=$((count + 1)); done
    if pgrep -f "$pattern" >/dev/null 2>&1; then echo "    $name did not quit within 15 seconds. Close it and run this again." >&2; exit 1; fi
  fi
}
quit '/Applications/btd.app/Contents/MacOS/btd$' 'the previous btd app'
quit '/Applications/btd.app/Contents/MacOS/btd-shell' 'the btd shell'
quit 'btd Recorder.app/Contents/MacOS/btd Recorder' 'btd Recorder'

lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
# The all-in-one app has the recorder's bundle id; keep it recoverable, in the Trash.
if [ -d /Applications/btd.app ] && [ "$(plist /Applications/btd.app CFBundleIdentifier)" = btd.gbwang.me ]; then
  trashed="$HOME/.Trash/btd (all-in-one, replaced $(date '+%Y-%m-%d %H.%M')).app"
  echo "==> Moving the previous btd app to the Trash"
  "$lsregister" -u /Applications/btd.app >/dev/null 2>&1 || true
  mv /Applications/btd.app "$trashed"
  "$lsregister" -u "$trashed" >/dev/null 2>&1 || true
fi

place() {
  built=$1; destination=$2
  staged="${destination}.new.$$"
  rm -rf "$staged"; ditto "$built" "$staged"
  if [ -d "$destination" ]; then mv "$destination" "${destination}.old.$$"; fi
  if ! mv "$staged" "$destination"; then
    if [ -d "${destination}.old.$$" ]; then mv "${destination}.old.$$" "$destination"; fi
    exit 1
  fi
  rm -rf "${destination}.old.$$"
  touch "$destination"
  "$lsregister" -f "$destination" >/dev/null 2>&1 || true
  echo "==> Installed $destination"
}
place "$recorder_built" "/Applications/btd Recorder.app"
place "$shell_built" /Applications/btd.app
codesign --verify --deep --strict "/Applications/btd Recorder.app"
"/Applications/btd Recorder.app/Contents/MacOS/btd Recorder" --print-build

if [ "$launch" -eq 1 ]; then
  # The recorder registers itself to open at login; the shell does the same for itself.
  # By path: stale builds elsewhere on the Mac can share the recorder's bundle id.
  open -g "/Applications/btd Recorder.app"
  open /Applications/btd.app
fi
echo 'btd Recorder and the btd shell are installed.'
