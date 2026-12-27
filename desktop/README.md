# Desktop app

An Electron window over the Python backend. It does not start a backend yet:
that is step P3-03 of `docs/specs/phase-3.md`.

```sh
npm --prefix desktop ci
npm --prefix desktop exec install-electron   # downloads Electron itself, once

# In one terminal, from the repository's root:
TESSELLUM_DEV_TOKEN=dev uv run tessellum launch data.h5ad --dev --port 8799
# In another:
TESSELLUM_BACKEND_URL=http://127.0.0.1:8799 TESSELLUM_TOKEN=dev npm --prefix desktop run dev
```

`npm --prefix desktop run lint`, `run typecheck` and `run e2e` check it. The
tests need the interface built: `npm --prefix frontend run build`.

On Linux, Electron's sandbox needs its helper to belong to root:

```sh
sudo chown root desktop/node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 desktop/node_modules/electron/dist/chrome-sandbox
```
