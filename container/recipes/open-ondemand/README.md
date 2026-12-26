# An Open OnDemand app

For the administrators of a portal, or for your own sandbox (**Develop > My Sandbox Apps**).

1. Copy this folder to `/etc/ood/apps/sys/tessellum`, or `~/ondemand/dev/tessellum`.
2. In `form.yml`, set `cluster` to the name of your cluster, and `image` to where the image
   is. Make it with
   `apptainer pull /opt/images/tessellum.sif docker://ghcr.io/awakenedhaki/tessellum:latest`.
3. `submit.yml.erb` has options for Slurm. Change them for another scheduler.

The portal's [reverse proxy](https://osc.github.io/ood-documentation/latest/how-tos/app-development/interactive/setup/enable-reverse-proxy.html)
must be on, with `node_uri` set to `/node`. Its `host_regex` must match the names that
compute nodes give themselves.

Each session makes a token of its own, and the **Connect** button passes it on. The portal
encrypts the connection as far as itself; from there to the node it is not encrypted.
