#!/usr/bin/env bash
# Spike T001 (spec 002, research R3). Runs the whole check against the store named by the
# AUDIO_STORE_* environment variables. Prints no secret and no presigned URL.
#
#   export AUDIO_STORE_ENDPOINT=https://<project-ref>.storage.supabase.co/storage/v1/s3
#   export AUDIO_STORE_REGION=<project region, e.g. ap-southeast-1>
#   export AUDIO_STORE_BUCKET=<private bucket name>
#   export AUDIO_STORE_ACCESS_KEY_ID=...        # Supabase: Storage > S3 access keys
#   export AUDIO_STORE_SECRET_ACCESS_KEY=...
#   apps/worker/spikes/audio_store/run.sh [ttlSeconds]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
TTL="${1:-20}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# The SDK is installed without saving it: package.json changes in T004, after this spike.
if ! (cd "$ROOT/apps/api" && node -e "require.resolve('@aws-sdk/s3-request-presigner')" 2>/dev/null); then
  (cd "$ROOT" && npm install --no-save -w apps/api @aws-sdk/client-s3 @aws-sdk/s3-request-presigner >/dev/null)
fi

# A 5-second test file in the same format as the import (AAC mono 64 kbit/s, faststart).
ffmpeg -loglevel error -f lavfi -i "sine=frequency=440:duration=5" \
  -c:a aac -b:a 64k -ac 1 -movflags +faststart "$WORK/spike.m4a"

cd "$ROOT/apps/api"
OUT="$(npx ts-node --transpile-only scripts/spike-audio-store.ts presign "$WORK/urls.json" "$TTL")"
echo "$OUT"
KEY="$(node -e "console.log(JSON.parse(process.argv[1]).key)" "$OUT")"

set +e
(cd "$ROOT/apps/worker" && uv run python spikes/audio_store/spike_upload.py "$WORK/urls.json" "$WORK/spike.m4a")
STATUS=$?
set -e

npx ts-node --transpile-only scripts/spike-audio-store.ts head "$KEY"
npx ts-node --transpile-only scripts/spike-audio-store.ts delete "$KEY" || true
exit $STATUS
