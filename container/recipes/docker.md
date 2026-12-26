# On a server with Docker

On the server:

```sh
docker run --detach --name tessellum --init --read-only --tmpfs /tmp \
  --memory 16g --cpus 4 \
  --volume /path/to/datasets:/data:ro --volume tessellum:/workspace \
  --publish 127.0.0.1:8080:8080 ghcr.io/awakenedhaki/tessellum:latest
docker logs tessellum
```

The log shows an address with a token. On your own computer, open [a tunnel](ssh-tunnel.md)
to port 8080 of the server, and open the address with `127.0.0.1` in place of `0.0.0.0`.

- If port 8080 is taken on the server, use another one: `--publish 127.0.0.1:8099:8080`,
  and the tunnel `-L 8080:127.0.0.1:8099`.
- Each person needs a container of their own, with another name, volume and port.
- Podman takes the same options.
- To stop: `docker rm --force tessellum`. The volume keeps your runs, and the next container
  finds them there.
