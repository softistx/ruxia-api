#!/usr/bin/env bash
# Builds and starts the stack, waits for every healthcheck, then removes what
# the deploy replaced: dangling images and build cache older than a day. It
# never runs `system prune -a` or touches a volume: the data stays.
#
# Live voice (the `voice` compose profile: Wavix relay, agent and certificate)
# starts only when the Cloudflare DNS token file exists, so a deploy without it
# works as before. See README.md, "Live voice".
set -euo pipefail
cd "$(dirname "$0")"

export WAVIX_SECRETS_DIR="${WAVIX_SECRETS_DIR:-$HOME/.config/secrets/ruxia-wavix}"
export WAVIX_DNS_TOKEN_FILE="${WAVIX_DNS_TOKEN_FILE:-$WAVIX_SECRETS_DIR/cloudflare.ini}"

voice=0
if [ -f "$WAVIX_DNS_TOKEN_FILE" ]; then
  if [ -z "${WAVIX_RELAY_HOSTNAME:-}" ] && ! grep -Eq '^WAVIX_RELAY_HOSTNAME=.+' .env 2>/dev/null; then
    echo "voice: $WAVIX_DNS_TOKEN_FILE exists but WAVIX_RELAY_HOSTNAME is not set in .env: live voice skipped" >&2
  else
    voice=1
    # Idempotent: creates the key and the agent secret only when absent.
    ./wavix/provision.sh
  fi
fi

docker compose build
docker compose up -d --wait

voice_status=0
if [ "$voice" = 1 ]; then
  # A voice failure (certificate, a long Rust build) must not hide the rest of
  # the deploy: it is reported at the end.
  docker compose --profile voice build wavix-models wavix-relay wavix-agent &&
    docker compose --profile voice up -d --wait || voice_status=1
fi

docker image prune -f
docker builder prune -f --filter until=24h

if [ "$voice_status" != 0 ]; then
  echo "voice: the voice profile did not come up (docker compose --profile voice ps, logs ruxia-wavix-cert)" >&2
  exit 1
fi
