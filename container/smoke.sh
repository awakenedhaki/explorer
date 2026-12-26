#!/bin/sh
# Run an image as a site would, with nothing writable but /tmp and /workspace,
# and check it from outside:
#
#   container/smoke.sh tessellum:X.Y.Z [--all-steps]
#
# ENGINE=podman uses Podman. PLATFORM=linux/arm64 picks an architecture.
set -eu

image=$1
shift
engine=${ENGINE:-docker}
here=$(cd "$(dirname "$0")" && pwd)
name=tessellum-smoke-$$
token=smoke-$$-$(date +%s)

finish() {
    status=$?
    [ "$status" -eq 0 ] || "$engine" logs "$name" || true
    "$engine" rm --force "$name" >/dev/null 2>&1 || true
    "$engine" volume rm "$name" >/dev/null 2>&1 || true
    exit "$status"
}
trap finish EXIT

"$engine" run --detach --name "$name" ${PLATFORM:+--platform "$PLATFORM"} \
    --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
    --init --memory 6g --cpus 2 \
    --env TESSELLUM_TOKEN="$token" \
    --volume "$here/../benchmarks/fixtures:/data:ro" \
    --volume "$name:/workspace" \
    --publish 127.0.0.1::8080 "$image" >/dev/null
address=$("$engine" port "$name" 8080/tcp | head -n 1)

[ "$("$engine" exec "$name" id -u)" = 1000 ] || { echo "runs as root" >&2; exit 1; }
python3 "$here/smoke.py" "http://$address" "$token" --memory 3 "$@"

"$engine" stop -t 30 "$name" >/dev/null
code=$("$engine" inspect --format '{{.State.ExitCode}}' "$name")
# 143 is an orderly end after a request to stop; 137 would be a killed one.
case $code in
    0 | 143) ;;
    *) echo "stopped with exit code $code" >&2; exit 1 ;;
esac
