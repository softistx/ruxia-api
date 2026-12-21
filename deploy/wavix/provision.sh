#!/usr/bin/env bash
# Makes the Wavix voice secrets on the host that runs the stack, when absent
# (idempotent, prints nothing secret). The files are written by a throwaway
# Bun container, so they get the containers' uids without sudo. Usage:
#   WAVIX_SECRETS_DIR=/path ./wavix/provision.sh
set -euo pipefail
cd "$(dirname "$0")"

dir="${WAVIX_SECRETS_DIR:-$HOME/.config/secrets/ruxia-wavix}"
mkdir -p "$dir"

docker run --rm --network none --user 0:0 \
  --read-only --cap-drop ALL --cap-add CHOWN --cap-add FOWNER --cap-add DAC_OVERRIDE \
  --security-opt no-new-privileges:true \
  -e WAVIX_KEY_ID="${WAVIX_KEY_ID:-}" -e WAVIX_APP="${WAVIX_APP:-}" \
  -e WAVIX_EVENTS_URL="${WAVIX_EVENTS_URL:-}" \
  -v "$dir:/secrets" \
  -v "$PWD/provision.ts:/provision.ts:ro" \
  oven/bun:1.5.0-alpine bun /provision.ts
