#!/bin/sh
# Run the image as a cluster would, without rights and with nothing of the host
# but three folders, and check it from outside:
#
#   apptainer build tessellum.sif docker-daemon:tessellum:X.Y.Z
#   container/smoke-apptainer.sh tessellum.sif [--all-steps]
set -eu

image=$1
shift
here=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" -ne 0 ] || { echo "run this without root rights" >&2; exit 1; }
work=$(mktemp -d)
mkdir "$work/workspace" "$work/tmp"
server=

finish() {
    status=$?
    [ "$status" -eq 0 ] || cat "$work/log" || true
    [ -z "$server" ] || kill "$server" 2>/dev/null || true
    rm -rf "$work"
    exit "$status"
}
trap finish EXIT

APPTAINERENV_TESSELLUM_TOKEN=smoke-$$-$(date +%s)
APPTAINERENV_TESSELLUM_MEMORY_LIMIT=6G
export APPTAINERENV_TESSELLUM_TOKEN APPTAINERENV_TESSELLUM_MEMORY_LIMIT
apptainer run --containall \
    --bind "$here/../benchmarks/fixtures:/data:ro" \
    --bind "$work/workspace:/workspace" --bind "$work/tmp:/tmp" \
    "$image" --host 127.0.0.1 --port 0 >"$work/log" 2>&1 &
server=$!

port=
while [ -z "$port" ]; do
    kill -0 "$server" || { echo "the server has stopped" >&2; exit 1; }
    sleep 1
    port=$(sed -n 's/.*"event": "ready", "port": \([0-9]*\).*/\1/p' "$work/log")
done
python3 "$here/smoke.py" "http://127.0.0.1:$port" "$APPTAINERENV_TESSELLUM_TOKEN" \
    --memory 3 "$@"

kill "$server"
code=0
wait "$server" || code=$?
server=
case $code in
    0 | 143) ;;
    *) echo "stopped with exit code $code" >&2; exit 1 ;;
esac
