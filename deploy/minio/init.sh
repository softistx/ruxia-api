#!/bin/sh
# Run once by the `minio-init` service, idempotent. With the root account it
# creates the bucket, the bucket-scoped policy, and the API's own user bound to
# that policy: the API holds S3_ACCESS_KEY / S3_SECRET_KEY (that user), never
# the root credentials. Every value comes from the environment.
set -eu
: "${MINIO_ROOT_USER:?}" "${MINIO_ROOT_PASSWORD:?}" "${S3_ACCESS_KEY:?}" "${S3_SECRET_KEY:?}"
bucket="${S3_BUCKET:-ruxia-media}"
mc alias set local http://ruxia-minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null
mc mb --ignore-existing "local/$bucket"
mc admin policy create local ruxia-media-rw /policy/ruxia-media-policy.json
mc admin user add local "$S3_ACCESS_KEY" "$S3_SECRET_KEY"
mc admin policy attach local ruxia-media-rw --user "$S3_ACCESS_KEY" || true
