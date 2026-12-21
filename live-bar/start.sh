#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
[[ -x chrome-input && -d bar-ui/SkydiveBar.app && -f config.json ]] || {
  echo "Run bash live-bar/build.sh first" >&2
  exit 1
}
node agent-service.mjs &
service=$!
cleanup() {
  kill -TERM "$service" 2>/dev/null || true
  wait "$service" || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM
for ((i=0; i<100; i++)); do
  kill -0 "$service" 2>/dev/null || { wait "$service"; exit 1; }
  if [[ -f logs/ipc.json ]] && grep -qE "\"pid\": $service$" logs/ipc.json; then
    unset OPENSKYDIVE_KEY_LIVEBAR
    open -n -W "$PWD/bar-ui/SkydiveBar.app"
    exit 0
  fi
  sleep 0.1
done
echo "Local service failed to start" >&2
exit 1
