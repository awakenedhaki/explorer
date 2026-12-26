# Through JupyterHub

Where [jupyter-server-proxy](https://jupyter-server-proxy.readthedocs.io/) is installed, no
tunnel is needed. In a terminal of JupyterLab, with Tessellum installed:

```sh
tessellum serve --data-dir /path/to/datasets --workspace ~/tessellum
```

or with the image:

```sh
mkdir -p ~/tessellum /tmp/tessellum-$USER
apptainer run --containall --bind /path/to/datasets:/data:ro \
  --bind ~/tessellum:/workspace --bind /tmp/tessellum-$USER:/tmp \
  tessellum.sif --host 127.0.0.1 --port 8080
```

Take the address of JupyterLab up to your name, and add `proxy/8080/` and the token:

```text
https://hub.example.org/user/you/proxy/8080/?token=…
```

No base path is needed: the proxy takes its part of the address off, and Tessellum's own
addresses are relative. Keep the slash before the question mark.
