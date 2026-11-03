#!/bin/sh
# Builds the btd Mac app and installs it at /Applications/btd.app.
#
#   scripts/install-macos.sh [--url <server>] [--sign <identity>] [--no-launch]
#
# --url names the server the installed app talks to, for example
#   --url 127.0.0.1:3000
#   --url https://btd.gbwang.me
# A bare address gets its scheme inferred: loopback uses HTTP, every other
# host uses HTTPS. The value is baked into the bundle, so an app opened from
# Finder knows its server. The same value is also accepted at launch as
# --url, which wins over the baked one.
#
# Production is the default. Recorder files and its stable preference suite
# stay in place. macOS keys privacy grants to the bundle identifier and the
# signing certificate, so every production install keeps btd.gbwang.me and the
# same Apple Development certificate. --candidate installs that identity from
# uncommitted source for checking before ./scripts/deploy.sh. --local never
# touches /Applications; it goes to ~/Applications/btd Local.app.
set -eu

cd "$(dirname "$0")/.."

bundle_id=btd.gbwang.me
configuration=Release
mode=--production
destination="/Applications/btd.app"
server=https://btd.gbwang.me
identity=""
launch=1
adhoc=0
build=1
candidate=0

usage() {
    cat >&2 <<'EOF'
Usage: scripts/install-macos.sh [options]

  --url <server>    Server the installed app uses, for example
                    127.0.0.1:3000 or https://btd.gbwang.me
  --sign <identity> Codesign identity. Prefers Developer ID, then an available
                    Apple Development certificate for installation on this Mac.
  --no-build        Install the already verified production build for current HEAD.
  --candidate       Production identity from uncommitted source, to check
                    before ./scripts/deploy.sh commits and ships it.
  --local           Explicit development install (not used by scripts/deploy.sh).
  --adhoc           Available only with --local.
  --no-launch       Install without opening the app.
  -h, --help        Show this message.
EOF
}

while [ $# -gt 0 ]; do
    case "$1" in
        --url) server="${2:-}"; shift 2 ;;
        --url=*) server="${1#--url=}"; shift ;;
        --sign) identity="${2:-}"; shift 2 ;;
        --sign=*) identity="${1#--sign=}"; shift ;;
        --adhoc) adhoc=1; shift ;;
        --no-build) build=0; shift ;;
        --candidate) candidate=1; shift ;;
        --local) mode=--local; bundle_id=me.gbwang.btd.local; configuration=Debug; server=""; destination="$HOME/Applications/btd Local.app"; shift ;;
        --no-launch) launch=0; shift ;;
        -h|--help) usage; exit 0 ;;
        *) echo "Unknown option: $1" >&2; usage; exit 2 ;;
    esac
done

if [ "$mode" = --production ] && { [ "$server" != https://btd.gbwang.me ] || [ "$adhoc" -eq 1 ]; }; then
    echo 'Production uses https://btd.gbwang.me and requires a signing certificate.' >&2; exit 2
fi

if [ "$candidate" -eq 1 ] && { [ "$mode" != --production ] || [ "$build" -eq 0 ]; }; then
    echo '--candidate is a production build and cannot be combined with --local or --no-build.' >&2; exit 2
fi

if [ -n "$server" ]; then
    # Refuse an address that cannot be used before spending a build on it.
    if ! printf '%s' "$server" | grep -Eq '^(https?://)?([A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(:[0-9]+)?/?$'; then
        echo "That server address cannot be used: $server" >&2
        echo "Use HTTPS, or HTTP on localhost. Example: 127.0.0.1:3000" >&2
        exit 2
    fi
fi

if [ "$adhoc" -eq 1 ]; then
    signing_identity="-"
else
    if [ -z "$identity" ]; then
        identity=$(security find-identity -v -p codesigning 2>/dev/null | awk '/Developer ID Application:/ { print $2; exit }')
        if [ -z "$identity" ]; then
            identity=$(security find-identity -v -p codesigning 2>/dev/null | awk '/Apple Development: GUANBO WANG/ { print $2; exit }')
            if [ -z "$identity" ]; then identity=$(security find-identity -v -p codesigning 2>/dev/null | awk '/Apple Development:/ { print $2; exit }'); fi
        fi
    fi
    if [ -z "$identity" ]; then
        echo "No Apple Development identity found. Install one in Xcode, pass --sign, or use --adhoc." >&2
        echo "Note: ad hoc signing changes the app's identity on every build, so the" >&2
        echo "recorder's Accessibility grant must be given again each time." >&2
        exit 2
    fi
    signing_identity="$identity"
fi

if [ "$build" -eq 1 ]; then
    echo "==> Building btd ($configuration, $bundle_id)"
    BTD_CANDIDATE="$candidate" BTD_SIGNING_IDENTITY="$signing_identity" BTD_SERVER_URL="$server" sh scripts/build-macos.sh "$mode"
fi

built="app/Mac/build/$bundle_id/Build/Products/$configuration/btd.app"
if [ ! -d "$built" ]; then
    echo "Build finished but $built is missing." >&2
    exit 1
fi

# Bake the server into the bundle, so a launch from Finder knows where to go.
# The value is written after signing, then the bundle is signed again, so the
# signature still covers the changed contents.
if [ "$mode" = --local ] && [ -n "$server" ]; then
    echo "==> Setting the default server to $server"
    # PlistBuddy's Set fails when the key is new, so add it first and set it
    # only if it is already there.
    /usr/libexec/PlistBuddy -c "Add :BTDDefaultServerURL string $server" "$built/Contents/Info.plist" >/dev/null 2>&1 \
        || /usr/libexec/PlistBuddy -c "Set :BTDDefaultServerURL $server" "$built/Contents/Info.plist"
    # The value was written after the build, so the bundle is signed again and
    # the signature still covers the changed contents.
    codesign --force --sign "$signing_identity" --options runtime --timestamp=none \
        --generate-entitlement-der "$built" >/dev/null 2>&1
fi

codesign --verify --deep --strict "$built"
if [ "$mode" = --production ]; then
    if [ "$candidate" -eq 0 ]; then
        test -z "$(git status --porcelain)" || { echo 'Production installation requires clean source. Use --candidate to check uncommitted work.' >&2; exit 1; }
    fi
    test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$built/Contents/Info.plist")" = btd.gbwang.me
    test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleName' "$built/Contents/Info.plist")" = btd
    test "$(/usr/libexec/PlistBuddy -c 'Print :BTDEnvironment' "$built/Contents/Info.plist")" = production
    test "$(/usr/libexec/PlistBuddy -c 'Print :BTDBuildConfiguration' "$built/Contents/Info.plist")" = Release
    if [ "$candidate" -eq 0 ]; then test "$(/usr/libexec/PlistBuddy -c 'Print :BTDSourceDirty' "$built/Contents/Info.plist")" = NO; fi
    test "$(/usr/libexec/PlistBuddy -c 'Print :BTDGitRevision' "$built/Contents/Info.plist")" = "$(git rev-parse HEAD)"
    test "$("$built/Contents/MacOS/btd" --print-server)" = https://btd.gbwang.me
fi

# Keep the running app's recorded activity untouched: it lives in the app
# support directory, not in the bundle.
#
# A signal is used rather than an Apple Event, because an Apple Event to a
# bundle that is not registered with Launch Services would start a second
# instance instead of quitting the first. SIGTERM runs the normal quit path,
# which closes the recorder's open span before the process ends.
running=$(pgrep -x btd 2>/dev/null || true)
if [ -n "$running" ]; then
    echo "==> btd is running. Asking it to quit so the new build can take over."
    echo "    Recorded activity is already on disk and is kept."
    pkill -TERM -x btd 2>/dev/null || true
    count=0
    while [ -n "$(pgrep -x btd 2>/dev/null || true)" ] && [ "$count" -lt 15 ]; do
        sleep 1
        count=$((count + 1))
    done
    if [ -n "$(pgrep -x btd 2>/dev/null || true)" ]; then
        echo "    btd did not quit within 15 seconds. Close it and run this script again." >&2
        exit 1
    fi
    echo "    btd quit. The recorder's open span was closed."
fi

mkdir -p "$(dirname "$destination")"
echo "==> Installing to $destination"
# Replace the bundle in one step, so a half written app is never left behind.
staged="${destination}.new.$$"
rm -rf "$staged"
mkdir -p "$staged"
ditto "$built" "$staged"
rm -rf "${destination}.old.$$"
if [ -d "$destination" ]; then
    mv "$destination" "${destination}.old.$$"
fi
if ! mv "$staged" "$destination"; then
    if [ -d "${destination}.old.$$" ]; then mv "${destination}.old.$$" "$destination"; fi
    exit 1
fi
if ! codesign --verify --deep --strict "$destination" || ! "$destination/Contents/MacOS/btd" --print-build; then
    rm -rf "$destination"
    if [ -d "${destination}.old.$$" ]; then mv "${destination}.old.$$" "$destination"; fi
    echo 'Installed bundle verification failed; restored the previous app.' >&2; exit 1
fi
rm -rf "${destination}.old.$$"

# Let Launch Services know the app is present and what it is.
touch "$destination"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister \
    -f "$destination" >/dev/null 2>&1 || true

echo "==> Installed"
if [ "$mode" = --local ] && "$destination/Contents/MacOS/btd" --self-test >/dev/null 2>&1; then
    echo "    Function smoke check passed."
else
    echo "    Signed production configuration verified."
fi

if [ -n "$server" ]; then
    echo "    Default server: $server"
    echo "    Override at launch: $destination/Contents/MacOS/btd --url <server>"
fi

if [ "$launch" -eq 1 ]; then
    echo "==> Opening btd"
    open -a "$destination"
fi
