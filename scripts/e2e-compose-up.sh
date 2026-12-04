#!/bin/sh
# Starts (or recreates) a Famlin stack from the real docker-compose.yml on a
# given image tag and waits until it is healthy. Used by CI's end-to-end and
# upgrade tests (.github/workflows/ci.yml, `docker` job).
#
# Usage: scripts/e2e-compose-up.sh <compose-project> <image-tag>
#   <image-tag> is FAMLIN_VERSION: `e2e` for the image CI just built, `latest`
#   for the newest published release.
# Running it again with another tag on the same project swaps the image and
# keeps the volumes: an in-place upgrade.
set -eu

project=${1:?usage: e2e-compose-up.sh <compose-project> <image-tag>}
tag=${2:?usage: e2e-compose-up.sh <compose-project> <image-tag>}
url=${FAMLIN_URL:-http://localhost:3000}

cd "$(dirname "$0")/.."
FAMLIN_VERSION=$tag docker compose -p "$project" -f docker-compose.yml up -d

i=0
while [ "$i" -lt 90 ]; do
  i=$((i + 1))
  if curl -sf "$url/health" > /dev/null; then
    version=$(curl -sf "$url/api/auth/server-info" | sed -n 's/.*"version":"\([^"]*\)".*/\1/p')
    echo "Famlin ${version:-?} ($tag) healthy after ${i}x2s"
    exit 0
  fi
  sleep 2
done
echo "::error::Famlin ($tag) did not become healthy within 180s"
docker compose -p "$project" -f docker-compose.yml logs famlin-backend
exit 1
