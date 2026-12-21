#!/usr/bin/env bash
# Builds and starts the stack, waits for every healthcheck, then removes what
# the deploy replaced: dangling images and build cache older than a day. It
# never runs `system prune -a` or touches a volume: the data stays.
#
# Live voice (the `voice` compose profile: Wavix relay, agent and certificate)
# starts only when the Cloudflare DNS token file exists, so a deploy without it
# works as before.
#
# One-shot jobs that exit 0 (model pull, bucket init) do not fail the deploy;
# a container that exited non-zero, or a service that is not healthy, does. See README.md, "Live voice".
set -euo pipefail
cd "$(dirname "$0")"

# `up -d --wait` exits 1 as soon as a container has exited, even with code 0,
# and the one-shot jobs (ollama-pull, minio-init, wavix-models) always exit.
# So after a failed `up --wait`, this decides whether the deploy really failed:
# it passes only when every service that is still up is running and healthy (or
# has no healthcheck) and every exited container exited with code 0. Anything
# else is named on stderr. Arguments (e.g. --profile voice) go to `docker compose`.
stack_ok() {
  # A service still `starting` is inside its start_period (120 s for the api
  # and the ui): wait for it, bounded to 4 minutes, before judging the stack.
  local i
  for i in $(seq 1 24); do
    docker compose "$@" ps --format '{{.Health}}' | grep -qx starting || break
    sleep 10
  done
  local bad=0 service state health code
  # `|` separates the fields: Health is empty without a healthcheck.
  while IFS='|' read -r service state health code; do
    case "$state" in
      running)
        if [ -n "$health" ] && [ "$health" != healthy ]; then
          echo "deploy: $service is running but $health" >&2
          bad=1
        fi
        ;;
      exited)
        if [ "$code" != 0 ]; then
          echo "deploy: $service exited with code $code" >&2
          bad=1
        fi
        ;;
      *)
        echo "deploy: $service is $state" >&2
        bad=1
        ;;
    esac
  done < <(docker compose "$@" ps -a --format '{{.Service}}|{{.State}}|{{.Health}}|{{.ExitCode}}')
  return "$bad"
}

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
    # The public half of the relay's events key: the API checks the events with it.
    if [ -z "${WAVIX_RELAY_EVENTS_KEYS:-}" ] && ! grep -Eq '^WAVIX_RELAY_EVENTS_KEYS=.+' .env 2>/dev/null; then
      WAVIX_RELAY_EVENTS_KEYS="$(cat "$WAVIX_SECRETS_DIR/relay/events-public")"
      export WAVIX_RELAY_EVENTS_KEYS
    fi
  fi
fi

# VPS deploys run one at a time (owner, 2026-12-16): the build and the start
# hold the host-wide lock, waiting for it up to 15 minutes.
deploy_lock=/var/lock/softistx-deploy.lock
exec 9>>"$deploy_lock" || { echo "deploy: cannot open $deploy_lock" >&2; exit 1; }
flock -w 900 9 || { echo "deploy: another deploy holds $deploy_lock for over 15 minutes" >&2; exit 1; }

docker compose build
docker compose up -d --wait || stack_ok

voice_status=0
if [ "$voice" = 1 ]; then
  # A voice failure (certificate, a long Rust build) must not hide the rest of
  # the deploy: it is reported at the end.
  docker compose --profile voice build wavix-models wavix-relay wavix-agent &&
    { docker compose --profile voice up -d --wait || stack_ok --profile voice; } || voice_status=1
fi

flock -u 9

docker image prune -f
docker builder prune -f --filter until=24h

if [ "$voice_status" != 0 ]; then
  echo "voice: the voice profile did not come up (docker compose --profile voice ps, logs ruxia-wavix-cert)" >&2
  exit 1
fi
