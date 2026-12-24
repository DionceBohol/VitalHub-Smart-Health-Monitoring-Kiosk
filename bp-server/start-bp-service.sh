#!/bin/sh
set -eu
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$script_dir"
# Optional persistent local settings; use bp-service.env.example as a guide.
if [ -f "./bp-service.env" ]; then
  set -a
  . ./bp-service.env
  set +a
fi
if [ "$#" -gt 0 ]; then export VITALHUB_BP_SERIAL_PORT="$1"; fi
if [ -z "${VITALHUB_BP_SERIAL_PORT:-}" ]; then
  echo "Select the BP ESP32 only: npm run ports, or ls -l /dev/serial/by-id/"
  echo "Usage: sh start-bp-service.sh /dev/serial/by-id/YOUR-BP-ESP32"
  echo "Save that port in bp-service.env to avoid typing it again."
  exit 1
fi
export VITALHUB_BP_WS_HOST="${VITALHUB_BP_WS_HOST:-0.0.0.0}"
exec npm start
