# Desktop app

An Electron window over the Python backend, which the app starts and stops
itself. It cannot open files yet: that is step P3-04 of `docs/specs/phase-3.md`.

```sh
npm --prefix desktop ci
npm --prefix desktop exec install-electron   # downloads Electron itself, once

uv sync   # the app runs the backend from .venv
TESSELLUM_DATA_DIR=/path/to/datasets npm --prefix desktop run dev
```

These variables are for work on the app; an installed one ignores them:

| Variable                                   | Meaning                                              |
| ------------------------------------------ | ---------------------------------------------------- |
| `TESSELLUM_DATA_DIR`                       | Folder of datasets to choose from                    |
| `TESSELLUM_BACKEND_URL`, `TESSELLUM_TOKEN` | Show a backend you started, instead of starting one  |
| `TESSELLUM_PYTHON`                         | The Python that runs the backend, instead of `.venv` |
| `TESSELLUM_START_SECONDS`                  | How long the backend may take to start               |

## No process is left behind

- **Quitting** asks the backend to stop, and kills it after 5 seconds.
- **If the app is killed**, the backend notices within half a second, and ends within
  2 more, whatever it is doing.
- **If the backend is killed**, the app ends the workflow steps it was running, on
  macOS and Linux. The backend tells it their process ids, because a step may be
  in a library that keeps it from noticing. On Windows the system ends them, through
  a job object.

`npm --prefix desktop run lint`, `run typecheck` and `run e2e` check it. The
tests need the interface built: `npm --prefix frontend run build`.

On Linux, Electron's sandbox needs its helper to belong to root:

```sh
sudo chown root desktop/node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 desktop/node_modules/electron/dist/chrome-sandbox
```
