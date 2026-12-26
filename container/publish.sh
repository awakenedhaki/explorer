#!/bin/sh
# Build the image for both architectures from the wheel in dist/, push it
# without a tag, check what was pushed, and only then give it its tags:
#
#   container/publish.sh ghcr.io/owner/tessellum X.Y.Z [--latest]
#
# Needs docker with buildx, emulation of the other architecture, and trivy.
set -eu

image=$1
version=$2
latest=${3:-}
cd "$(dirname "$0")/.."

# An X.Y tag follows full releases only, not 0.2.0rc1.
tags="--tag $image:$version"
if printf '%s\n' "$version" | grep -Eqx '[0-9]+\.[0-9]+\.[0-9]+'; then
    tags="$tags --tag $image:${version%.*}"
    [ "$latest" != --latest ] || tags="$tags --tag $image:latest"
fi

metadata=$(mktemp)
trap 'rm -f "$metadata"' EXIT
docker buildx build --platform linux/amd64,linux/arm64 --pull \
    --file container/Dockerfile --build-arg VERSION="$version" \
    --sbom=true --provenance=mode=max --metadata-file "$metadata" \
    --output "type=image,name=$image,push-by-digest=true,name-canonical=true,push=true" .
digest=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["containerimage.digest"])' "$metadata")
pushed=$image@$digest
echo "pushed $pushed"

for arch in amd64 arm64; do
    echo "checking $arch"
    trivy image --image-src remote --platform "linux/$arch" --scanners vuln \
        --severity CRITICAL --ignore-unfixed --exit-code 1 \
        --disable-telemetry --no-progress --table-mode detailed "$pushed"
    docker pull --quiet --platform "linux/$arch" "$pushed"
    PLATFORM=linux/$arch container/smoke.sh "$pushed"
done

# shellcheck disable=SC2086 # several options
docker buildx imagetools create $tags "$pushed"
