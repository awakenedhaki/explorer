# On a server

`tessellum serve` runs on a lab server or a cluster node, next to the data, and you use it
in the browser of your own computer. It serves a folder of datasets, and opens no browser
itself.

```sh
tessellum serve --data-dir /data/project --workspace ~/tessellum
```

It prints the address with its token, and then a line that says it is ready:

```text
Open: http://127.0.0.1:8080/?token=…
{"event": "ready", "port": 8080}
```

By default only the server itself can reach this address. From your own computer, open a
tunnel, leave it running, and open the printed address in your browser:

```sh
ssh -N -L 8080:127.0.0.1:8080 you@server
```

The project also has a [container image](https://github.com/awakenedhaki/explorer/tree/main/container),
and [recipes](https://github.com/awakenedhaki/explorer/tree/main/container/recipes) for
Docker, Slurm with Apptainer, Open OnDemand and JupyterHub.

## One person, one server

The token is the only protection. Anyone who has it can do all that you can: read every
dataset in the folder, and change your runs and sessions. Do not share it. Each person
starts their own server, with their own workspace.

`--host 0.0.0.0` lets other computers connect, over a connection that is not encrypted.
Use it only in a container, or behind a proxy that adds encryption.

## Choosing a dataset

The first page lists the `.h5ad` files and `.zarr` stores in the folder, and up to two
folders below it. Links that lead out of the folder are left out.

- **Prepare and open** makes a copy that is faster to read, in the workspace, and opens it.
  Next time it opens at once. If the file changes, it is prepared again.
- **Prepare again** replaces that copy, for example after an update of Tessellum. Your runs
  are kept. Anyone who has the dataset open in another tab has to choose it again.
- **Open as it is** skips this. It is slower to colour by genes, but has every layer. A
  prepared copy holds the main matrix only, so choose this if your raw counts are in a
  layer.

Your files are never changed, and the folder can be read-only. **Change dataset** goes back
to the list. To see two datasets, open the printed address in two tabs.

10x output folders, and SpatialData stores with several tables, need
[`tessellum prepare`](preparing-data.md) first.

The first time you make a neighbour graph or a UMAP in a new installation, it takes some
minutes longer, while code is compiled for your processor.

## Settings

Each setting is an option or an environment variable. The option wins.

| Option | Variable | Default |
| --- | --- | --- |
| `--data-dir` | `TESSELLUM_DATA_DIR` | none: it must be given |
| `--workspace` | `TESSELLUM_WORKSPACE` | your user data directory |
| `--host` | `TESSELLUM_HOST` | `127.0.0.1` |
| `--port` | `TESSELLUM_PORT` | `8080`; `0` picks a free one |
| `--base-path` | `TESSELLUM_BASE_PATH` | none |
| `--cache-dir` | `TESSELLUM_CACHE_DIR` | your user cache directory |
| `--memory-limit` | `TESSELLUM_MEMORY_LIMIT` | the limit of the container or job |
| `--threads` | `TESSELLUM_THREADS` | the processors of the container or job |
| (none) | `TESSELLUM_TOKEN` | a new one, at each start |

- The **workspace** holds prepared copies, analysis runs and sessions. The **cache** holds
  compiled code, and can be deleted at any time.
- A workflow step plans for half of the **memory** limit, or 4 GB if there is none. You can
  change it under **Advanced**, below the settings of a step.
- The **base path** is for a proxy that serves Tessellum below a path, such as
  `/node/c12/8080`. It works whether or not the proxy removes the path.

For scripts, `/api/health` answers as soon as the server is up. `/api/ready` also checks
that the folder can be read and the workspace written to, and answers 503 if not. Neither
needs the token.
