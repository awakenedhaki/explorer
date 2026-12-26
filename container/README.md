# Container image

Tessellum's [server mode](../docs/guide/server.md) in an image, for `linux/amd64` and
`linux/arm64`. It runs as a user without rights (UID 1000), also on a read-only root
filesystem.

| Path | Holds | Mount |
| --- | --- | --- |
| `/data` | your datasets | read-only |
| `/workspace` | prepared copies, runs, sessions and compiled code | a volume, or a folder that the user of the container can write to |
| `/tmp` | temporary files | writable; a `tmpfs` when the root filesystem is read-only |

```sh
docker run --rm --init --read-only --tmpfs /tmp \
  --memory 16g --cpus 4 \
  -v /path/to/datasets:/data:ro -v tessellum:/workspace \
  -p 127.0.0.1:8080:8080 ghcr.io/awakenedhaki/tessellum:X.Y.Z
```

It prints an address with a token. Open it with `127.0.0.1` in place of `0.0.0.0`. For a
folder of your own as the workspace, add `--user "$(id -u):$(id -g)"`.

- Keep `127.0.0.1:` in `-p`. Without it, everyone who can reach the server can connect, and
  the token is the only protection.
- Options of `tessellum serve` go after the image's name. If you change the port, set
  `TESSELLUM_PORT` instead of `--port`, so that the health check finds it.
- Another command, such as `prepare`:
  `docker run --rm … --entrypoint tessellum ghcr.io/awakenedhaki/tessellum:X.Y.Z prepare /data/a.h5ad --out /workspace/a.tessellum.zarr`
- The first neighbour graph and UMAP in a new workspace take some minutes longer, while code
  is compiled for the processor.

[Recipes](recipes/README.md) say how to use it on a server, a Slurm cluster, Open OnDemand
and JupyterHub.

## Build and check

With the wheel in `dist/`, from the repository's folder:

```sh
uv build --package tessellum -o dist
docker build -f container/Dockerfile --build-arg VERSION=X.Y.Z -t tessellum:X.Y.Z .
container/smoke.sh tessellum:X.Y.Z --all-steps
apptainer build tessellum.sif docker-daemon:tessellum:X.Y.Z
container/smoke-apptainer.sh tessellum.sif --all-steps
```

The packages have the versions in `uv.lock`, which are those the tests ran with.

## Releases

Pushing a version tag publishes the image, once the GitHub release exists: `publish.sh`,
called by `.github/workflows/image.yml`, builds it from the released wheel for both
architectures and pushes it without a tag. A scan with Trivy, which fails on a critical
vulnerability that has a fix, and the smoke test then check what was pushed. Only after that
does it get its tags:

| Tag | Moves |
| --- | --- |
| `X.Y.Z` | never, unless the release is run again |
| `X.Y` | to the last `X.Y.Z` published |
| `latest` | to the highest version |

To be sure of what you run, use `X.Y.Z`, or the digest that the job shows. Each image comes
with a list of its packages and a record of how it was built:

```sh
docker buildx imagetools inspect ghcr.io/awakenedhaki/tessellum:X.Y.Z --format '{{ json .SBOM }}'
docker buildx imagetools inspect ghcr.io/awakenedhaki/tessellum:X.Y.Z --format '{{ json .Provenance }}'
```

After the first release, the maintainer has to make the package public once: on GitHub, under
**Packages > tessellum > Package settings > Change visibility**.

If the scan fails, the GitHub release is out but the image is not. Update the package in
`uv.lock`, or wait for the base image, and release the next patch version.

## Source and licences

Tessellum is GPL-3.0-or-later. The source of the image tagged `X.Y.Z` is the tag `vX.Y.Z` of
<https://github.com/awakenedhaki/explorer>, which includes this folder. In the image,
`/licenses` holds the licence and the notices of the packages in the interface; each Python
package has its own in `/opt/venv/lib/python3.12/site-packages/*.dist-info`.
