# On a cluster with Slurm and Apptainer

Copy [slurm-apptainer.sbatch](slurm-apptainer.sbatch) to the cluster. On a login node:

```sh
sbatch --export=ALL,DATA=/path/to/datasets slurm-apptainer.sbatch
tail -f tessellum-<job>.log
```

The first job pulls the image, about 0.5 GB. Once the log says **Tessellum is ready**, it
shows a [tunnel](ssh-tunnel.md) command and an address. Copy both to your own computer.
Stop the job with `scancel <job>`: it otherwise runs, and counts, until its time is up.

- Change the time, processors and memory at the top of the script, or give them to `sbatch`.
  Tessellum keeps to them, and a workflow step plans for half of the memory.
- The other settings are described at the top of the script. Add your site's account or
  partition there.
- If compute nodes have no internet access, pull the image on a login node first:
  `apptainer pull ~/tessellum/tessellum.sif docker://ghcr.io/awakenedhaki/tessellum:latest`.
- The image is pulled once. For a new version, delete the `.sif` file.
- The log holds the token. The script makes it readable by you only.

## Prepare a large dataset as a job of its own

A server prepares a dataset when it is first opened. For a very large one you can do that
beforehand. Written to this place, the server finds it: `prepared`, then the path below the
folder of datasets, with the file's name once more.

```sh
DATA=/path/to/datasets
WORKSPACE=$HOME/tessellum
sbatch --cpus-per-task=2 --mem=8G --wrap "apptainer exec --containall \
  --bind $DATA:/data:ro --bind $WORKSPACE:/workspace $WORKSPACE/tessellum.sif \
  tessellum prepare /data/study/big.h5ad \
    --out /workspace/prepared/study/big.h5ad/big.tessellum.zarr"
```
