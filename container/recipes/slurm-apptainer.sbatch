#!/bin/bash
#SBATCH --job-name=tessellum
#SBATCH --output=tessellum-%j.log
#SBATCH --time=08:00:00
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=4
#SBATCH --mem=16G
#
# Tessellum in a Slurm job. Submit it from a login node, then read the job's log
# for the tunnel command and the address:
#
#   sbatch --export=ALL,DATA=/path/to/datasets slurm-apptainer.sbatch
#   tail -f tessellum-<job>.log
#
# DATA       folder of datasets; only read
# WORKSPACE  prepared copies, runs and sessions; ~/tessellum if not given
# IMAGE      the .sif file, in WORKSPACE if not given; pulled once if absent
# SOURCE     where to pull it from
# LOGIN      the address you use to log in; the submitting host if not given
set -euo pipefail

: "${DATA:?give the folder of datasets: sbatch --export=ALL,DATA=/path ...}"
WORKSPACE=${WORKSPACE:-$HOME/tessellum}
IMAGE=${IMAGE:-$WORKSPACE/tessellum.sif}
SOURCE=${SOURCE:-docker://ghcr.io/awakenedhaki/tessellum:latest}
LOGIN=${LOGIN:-$SLURM_SUBMIT_HOST}

# The log will hold the token, which is the only protection.
chmod 600 "$SLURM_SUBMIT_DIR/tessellum-$SLURM_JOB_ID.log" ||
    echo "Warning: others may be able to read this log, and the token in it."
umask 077

mkdir -p "$WORKSPACE"
if [[ ! -e $IMAGE ]]; then
    apptainer pull "$IMAGE.$SLURM_JOB_ID" "$SOURCE"
    mv "$IMAGE.$SLURM_JOB_ID" "$IMAGE"
fi

# A /tmp of its own: the one that --containall makes holds only 64 MB.
SCRATCH=$(mktemp -d "${TMPDIR:-/tmp}/tessellum-XXXXXX")
trap 'rm -rf "$SCRATCH"' EXIT

TOKEN=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
# By environment, since every user of the node can see a command's options.
export APPTAINERENV_TESSELLUM_TOKEN=$TOKEN
export APPTAINERENV_TESSELLUM_THREADS=${SLURM_CPUS_PER_TASK:-1}
# In MB. Without --mem the job's own limit is read, if the site sets one.
if [[ -n ${SLURM_MEM_PER_NODE:-} ]]; then
    export APPTAINERENV_TESSELLUM_MEMORY_LIMIT=${SLURM_MEM_PER_NODE}M
fi

apptainer run --containall \
    --bind "$DATA:/data:ro" --bind "$WORKSPACE:/workspace" --bind "$SCRATCH:/tmp" \
    "$IMAGE" --port 0 2>&1 |
    while IFS= read -r line; do
        case $line in
            "Open: "*) ;; # its address is of no use outside the node
            '{"event": "ready"'*)
                port=${line##*: }
                port=${port%\}}
                cat <<END
Tessellum is ready.

1. On your own computer, run this and leave it running:

   ssh -N -L 8080:$(hostname):$port $USER@$LOGIN

2. In your browser, open:

   http://127.0.0.1:8080/?token=$TOKEN

When you are done: scancel $SLURM_JOB_ID
END
                ;;
            *) printf '%s\n' "$line" ;;
        esac
    done
