#!/bin/sh
# The relay's certificate: Let's Encrypt through the DNS-01 challenge on
# Cloudflare (no port 80 or 443 needed), renewed twice a day when due. The
# certificate and key are copied by rename into /tls, which the relay watches
# and reloads without a restart. The Cloudflare token is the file mounted at
# /run/cloudflare.ini (never in the environment).
set -eu

: "${WAVIX_RELAY_HOSTNAME:?set WAVIX_RELAY_HOSTNAME}"
: "${ACME_EMAIL:?set ACME_EMAIL or CONTACT_EMAIL}"
live="/le/config/live/$WAVIX_RELAY_HOSTNAME"

publish() {
  install -m 0644 -o 65532 -g 65532 "$live/fullchain.pem" /tls/fullchain.pem.new
  install -m 0600 -o 65532 -g 65532 "$live/privkey.pem" /tls/privkey.pem.new
  mv /tls/privkey.pem.new /tls/privkey.pem
  mv /tls/fullchain.pem.new /tls/fullchain.pem
}

issue() {
  certbot certonly --non-interactive --agree-tos -m "$ACME_EMAIL" \
    --config-dir /le/config --work-dir /le/work --logs-dir /le/logs \
    --dns-cloudflare --dns-cloudflare-credentials /run/cloudflare.ini \
    --dns-cloudflare-propagation-seconds 30 \
    --keep-until-expiring -d "$WAVIX_RELAY_HOSTNAME"
}

issue
publish
while true; do
  sleep 43200
  issue && publish || echo "wavix-cert: renewal failed, retrying in 12 h" >&2
done
