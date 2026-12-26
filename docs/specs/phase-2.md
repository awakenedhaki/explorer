# Phase 2: container image

## Context for every Phase 2 step

Phase 2 packages the released package for a lab server or a cluster node, one user per instance, with the browser on the user's laptop reached through an SSH tunnel or a site proxy. It adds a server mode and an image; it adds no analysis or view features.

One adjustment to the requirements: Phase 1B added analysis runs, so server mode needs a writable workspace as well as a cache. Read requirement P2-N4 as "writes only to the cache and the workspace".

```text
laptop browser ── SSH tunnel or site proxy ──> node: tessellum serve (in the container)
                                                 /data       datasets, mounted read-only
                                                 /workspace  prepared stores and analysis runs
                                                 /tmp        cache, numba cache
```

### Settings

Every setting is a flag and an environment variable; the flag wins.

| Flag | Variable | Default |
| --- | --- | --- |
| `--host` | `TESSELLUM_HOST` | `127.0.0.1`; `0.0.0.0` in the image |
| `--port` | `TESSELLUM_PORT` | `8080`; `0` picks a free port and prints it |
| `--base-path` | `TESSELLUM_BASE_PATH` | empty |
| `--data-dir` | `TESSELLUM_DATA_DIR` | required for `serve` |
| `--workspace` | `TESSELLUM_WORKSPACE` | user data directory; `/workspace` in the image |
| `--cache-dir` | `TESSELLUM_CACHE_DIR` | user cache directory; `/tmp/tessellum` in the image |
| (none) | `TESSELLUM_TOKEN` | generated, printed once at start |
| `--memory-limit` | `TESSELLUM_MEMORY_LIMIT` | read from the container or job limit |
| `--threads` | `TESSELLUM_THREADS` | read from the container or job limit |

### P2-01 Server mode

Branch `p2/01-server-mode`. Depends on P1B-15. Covers P2-F1 to P2-F4, P2-N6, P2-N8.

**Goal.** `tessellum serve`: a long-running server over a folder of datasets, usable behind a proxy and within job limits.

**Build.**

- `tessellum serve` opens no browser and prints `Open: http://<host>:<port><base-path>/?token=<token>`, followed by one JSON line `{"event": "ready", "port": N}`.
- Base path through Uvicorn's `root_path`; every route and the static files live under it. Check that the front end's relative URLs from P1-06 work there.
- `GET /api/datasets` lists `.h5ad` files, AnnData and SpatialData `.zarr` stores, and prepared stores in the data directory, to a depth of 3. `POST /api/datasets/open` takes a path relative to it. Paths are resolved and must stay inside the data directory; `..` and symlinks that leave it are refused.
- A dataset picker page in the front end when no dataset is open.
- An unprepared dataset is prepared into the workspace as a job, since the data directory is read-only.
- `limits.py`: read cgroup v2 `cpu.max` and `memory.max` (with a v1 fallback) and `os.sched_getaffinity`. Before numerical libraries are imported, set `OMP_NUM_THREADS`, `OPENBLAS_NUM_THREADS`, `MKL_NUM_THREADS` and `NUMBA_NUM_THREADS`, and pass them to worker processes. The step memory budget defaults to half the memory limit.
- `GET /api/ready` checks that the data directory is readable and the workspace writable; `GET /api/health` stays a liveness check.
- Several browser tabs from one user work at once; a second user would share the same token, which the documentation warns against.

**Tests.** All contract tests pass with a base path of `/tessellum/`. Path confinement, including symlinks. Limit parsing from fixture cgroup files. Thread settings reach worker processes. Playwright: pick and open a dataset from the picker.

**Done when.** Tests pass behind a path prefix, and a read-only data directory works.

**As built (P2-01).** Two branches: `p2/01-server-mode` has the server, and `p2/01b-dataset-picker` the picker and the user guide.

- `TESSELLUM_DATA_DIR` was the folder of sessions in 0.1.0. It is now `TESSELLUM_WORKSPACE`, which holds `sessions/`, `runs/` and `prepared/`, for `launch` too.
- Tabs may show different datasets. `POST /api/datasets/open` gives an id, and every request about the dataset carries it in the `X-Tessellum-Dataset` header. The last 4 datasets stay open.
- The base path is taken off by a small middleware instead of Uvicorn's `root_path`, which expects the proxy to have removed it. Both kinds of proxy work.
- `GET /api/server` says whether there is a folder to choose from, and the memory a step plans for.
- Opening an unprepared dataset gives the job that prepares it. With `prepare: false` it opens as it is, with every layer.
- 10x output folders are not listed, and a SpatialData store with several tables cannot be opened yet: prepare those by command.

### P2-02 Container image

Branch `p2/02-image`. Depends on P2-01. Covers P2-N1 to P2-N5, P2-N7.

**Goal.** A small, non-root, read-only-friendly image for two architectures.

**Build.**

- `container/Dockerfile`, multi-stage. The builder stage, on `python:3.12-slim` with `uv`, installs the package wheel from `dist/` with the extras `readers` and `celltypist` into `/opt/venv`. The runtime stage, on the same base, copies only the environment.
- Non-root user `tessellum` (UID 1000), working directory `/workspace`.
- Environment: `NUMBA_CACHE_DIR=/tmp/numba`, `MPLCONFIGDIR=/tmp/mpl`, `XDG_CACHE_HOME=/tmp/cache`, `HOME=/tmp`, `PYTHONDONTWRITEBYTECODE=1`, `TESSELLUM_HOST=0.0.0.0`. Bytecode is compiled at build time, so a read-only root filesystem costs nothing at start.
- `ENTRYPOINT ["tessellum", "serve"]`, `EXPOSE 8080`, and a `HEALTHCHECK` using a Python one-liner on `/api/health`.
- OCI labels for source, version and licence (`GPL-3.0-or-later`). `/licenses` holds `LICENSE` and the third-party notices. The README states where the source for each image tag is.
- Multi-architecture build for `linux/amd64` and `linux/arm64` with `docker buildx`.
- `container/smoke.sh`: run with `--read-only --tmpfs /tmp`, fixtures mounted read-only at `/data` and a volume at `/workspace`; wait for ready; fetch the dataset list and one expression vector with the token; run the `qc` step through the API; check the exit status.

**Tests.** The smoke script on both architectures in continuous integration (arm64 under emulation is acceptable). An image-size check against 1 GB compressed.

**Done when.** The smoke test passes with a read-only root filesystem, and the size is within limit.

**As built (P2-02).**

- Packages come from `uv.lock`, with their checksums, so the image has the versions that the tests ran with. The wheel is added without its dependencies, and `uv pip check` finds any that is missing.
- There is no `celltypist` extra yet, so it is not in the image.
- Numba's compiled code is kept in `/workspace/.cache/numba`, not `/tmp/numba`. Compiling adds about 2 minutes to the first neighbour graph, and `/tmp` is empty at every start.
- `libgomp1` is added, because numba's fallback breaks when two threads use it at once.
- `container/smoke.py` holds the checks and needs only an address and a token, so P2-03 can use it for Apptainer. It also checks that the memory limit is noticed. With `--all-steps` it runs nine workflow steps, up to differential expression.
- In continuous integration, amd64 runs all nine steps. arm64 is emulated and runs `qc` only.
- Measured on 2026-12-25 with Docker 29 in a Linux virtual machine on the reference Mac: 513 MB compressed for arm64 and 521 MB for amd64. arm64 passed the smoke test with all nine steps; amd64, emulated, with `qc`.

### P2-03 Apptainer and recipes

Branch `p2/03-apptainer-recipes`. Depends on P2-02. Covers P2-F5 to P2-F8.

**Goal.** Documented, tested ways to run the image on a server and a cluster.

**Build.**

- `container/recipes/docker.md`: run on a server with volumes, then tunnel from the laptop.
- `container/recipes/slurm-apptainer.sbatch`: pull the image once into a `.sif`; the job requests CPUs and memory, sets a random `TESSELLUM_TOKEN`, runs `apptainer run --containall` with the data bound read-only and a workspace bound writable, uses `--port 0`, and writes the full URL plus a ready-to-paste `ssh -N -L 8080:<node>:<port> <user>@<login-node>` command to the job log.
- `container/recipes/ssh-tunnel.md`: tunnelling from macOS, Linux and Windows.
- `container/recipes/open-ondemand/`: a basic interactive app (`form.yml`, `submit.yml.erb`, `template/script.sh.erb`) that starts the image with the base path set to the portal's proxy path.
- Notes for JupyterHub sites using `jupyter-server-proxy`.
- Running `prepare` as a batch job in the container.

**Tests.** In continuous integration, install Apptainer, build a `.sif` from the image, and run the smoke test unprivileged.

**Done when.** An unprivileged Apptainer run passes the smoke test, and the recipes are written. Phase 2 acceptance also needs you to follow each recipe once on your own cluster.

**As built (P2-03).**

- `container/smoke-apptainer.sh` starts the image without root rights and runs the same checks as for Docker. All nine steps passed with Apptainer 1.6.1 on arm64.
- With `--containall`, `/tmp` holds only 64 MB, so every recipe binds a scratch folder there.
- The Slurm recipe was run on a real one-node Slurm 23.11 with enforced limits, in a virtual machine. The token is passed by environment, so that it is not in the list of processes, and the log is made private to the user.
- The Open OnDemand app was turned into a job by the portal's own library, `ood_core` 0.31.5, and run through the same Slurm. The form and the **Connect** button have not been tried in a portal. Slurm ends the portal's script at once when a job is cancelled, so the app asks for its clean-up itself.
- `jupyter-server-proxy` 4.6.1 works without a base path, checked in a browser.
- The recipes pull `ghcr.io/awakenedhaki/tessellum`, which exists once P2-04 has published it.

### P2-04 Image release

Branch `p2/04-image-release`. Depends on P2-03. Covers P2-N9.

**Goal.** Every package release produces a matching, scanned image.

**Build.**

- `.github/workflows/image.yml`, run after the release workflow on a version tag. It installs the wheel from the GitHub release, so the image contains exactly the released code.
- Tags `X.Y.Z`, `X.Y` and `latest`, pushed to GitHub's container registry (or the registry you choose in Open questions).
- Software bill of materials and provenance attestations from `buildx`.
- A Trivy scan that fails on critical vulnerabilities with a fix available.
- The smoke test against the pushed image.

**Done when.** A tagged release publishes both architectures and passes the scan and smoke test.

**As built (P2-04).**

- `release.yml` calls `image.yml` as its last job. It cannot start by itself: GitHub does not start workflows for a release that a workflow made.
- `container/publish.sh` does the work, so that it can be run anywhere with a registry. It pushes the image without a tag, scans and tests both architectures, and then adds the tags. An image that fails is never `latest`.
- `latest` moves only for the highest version, and a pre-release gets only its own tag.
- Trivy is a pinned release, checked by its checksum. Its GitHub action is not used: it was compromised in March 2026.
- The maintainer has to make the package public once, after the first release.
