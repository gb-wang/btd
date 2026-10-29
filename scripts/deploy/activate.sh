#!/bin/sh
# Called under deploy.lock on the Linux host after the clean release is built.
set -eu
base=$1
target=$2
revision=$3
previous=$(readlink "$base/current" || true)
if sudo -n systemctl is-active --quiet btd.service; then sudo -n systemctl start btd-backup.service; fi
rollback() {
  if [ -n "$previous" ]; then
    ln -s "$previous" "$base/current.rollback"
    mv -Tf "$base/current.rollback" "$base/current"
    if ! sudo -n systemctl restart btd.service; then
      echo 'Previous release restored, but its service failed to restart. Inspect the btd journal.' >&2
      return 1
    fi
  fi
}
ln -s "$target" "$base/current.next"
mv -Tf "$base/current.next" "$base/current"
if ! sudo -n systemctl restart btd.service; then
  rollback
  echo 'New service failed to restart; restored the previous release.' >&2
  exit 1
fi
ready=0
for attempt in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS http://127.0.0.1:3030/healthz 2>/dev/null | bun -e 'try { const r=await Bun.stdin.json(); if(!r.ok || r.build.revision !== process.argv[1] || r.build.dirty) process.exit(1); } catch { process.exit(1); }' "$revision"; then ready=1; break; fi
  sleep 1
done
if [ "$ready" != 1 ]; then
  rollback
  echo 'New service health check failed; restored the previous release. Inspect the btd journal.' >&2
  exit 1
fi
echo "Deployed Git revision $revision"
