#!/bin/sh
# Connect a btd server to the Hermes on THIS host without the keys ever passing through a
# third machine: run it on the Hermes host. It reads each profile's API_SERVER_KEY and the
# dashboard session token from the Hermes home and sends them to btd's Settings over HTTPS,
# with a btd access token that holds settings:write (Settings › Access & API).
#
#   BTD_URL=https://btd.example BTD_TOKEN=btd_… sh hermes-connect.sh \
#     --api https://hermes.example/hermes-api --dashboard https://hermes.example [--home ~/.hermes]
#
# Nothing is printed but the profile names and btd's answers. Re-running updates the keys.
set -eu
home=${HERMES_HOME:-$HOME/.hermes}
api=''; dashboard=''; media=''
while [ $# -gt 0 ]; do
  case $1 in
    --api) api=$2; shift 2 ;;
    --dashboard) dashboard=$2; shift 2 ;;
    --home) home=$2; shift 2 ;;
    --media) media=$2; shift 2 ;;
    -h|--help) sed -n 2,11p "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
: "${BTD_URL:?set BTD_URL to the btd server, e.g. https://btd.example}"
: "${BTD_TOKEN:?set BTD_TOKEN to a btd access token with settings:write}"
test -n "$api" || { echo '--api is required (where btd reaches the Hermes API server)' >&2; exit 2; }
test -f "$home/.env" || { echo "No $home/.env on this host" >&2; exit 1; }
json_string() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
read_key() { grep -E "^$2 *=" "$1" 2>/dev/null | head -1 | sed -E 's/^[^=]*= *//' | tr -d '"'"'"' ' | tr -d '\r'; }
post() { curl -fsS -m 30 -X POST -H "Authorization: Bearer $BTD_TOKEN" -H 'Content-Type: application/json' -H 'X-Btd-Platform: script' --data-binary "$2" "$BTD_URL$1" >/dev/null; }

token=$(read_key "$home/.env" HERMES_DASHBOARD_SESSION_TOKEN)
roots=${media:-$home}
body=$(printf '{"apiUrl":"%s"' "$(json_string "$api")")
if [ -n "$dashboard" ]; then body="$body,\"dashboardUrl\":\"$(json_string "$dashboard")\""; fi
if [ -n "$token" ]; then body="$body,\"dashboardToken\":\"$(json_string "$token")\""; fi
body="$body,\"mediaRoots\":[\"$(json_string "$roots")\"]}"
post /api/v1/settings/agents "$body"
echo "connection: api $api${dashboard:+, dashboard $dashboard}${token:+, dashboard token set}"

connect_profile() {
  name=$1; env=$2
  key=$(read_key "$env" API_SERVER_KEY)
  if [ -z "$key" ]; then echo "$name: no API_SERVER_KEY in $env, skipped"; return; fi
  description=''
  if [ -f "$3/profile.yaml" ]; then
    description=$(awk '/^description:/{sub(/^description:[ ]*/, ""); gsub(/^"|"$/, ""); print; exit}' "$3/profile.yaml" | cut -c1-900)
  fi
  post /api/v1/settings/agents/profile "{\"name\":\"$name\",\"key\":\"$(json_string "$key")\",\"description\":\"$(json_string "$description")\"}"
  echo "$name: key sent"
}
connect_profile default "$home/.env" "$home"
for dir in "$home"/profiles/*/; do
  [ -d "$dir" ] || continue
  name=$(basename "$dir")
  connect_profile "$name" "$dir/.env" "$dir"
done
echo 'Done. Open btd › Settings › Agents and press Check connection.'
