# Phase 3: Electron wrapper

## Context for every Phase 3 step

Phase 3 wraps the same backend and interface in an Electron app. The window loads the interface from the bundled backend on `127.0.0.1`, so there is one front end for all deliveries. Electron contributes only the window, the backend process and operating-system integration.

```text
desktop/
  package.json, electron-builder.yml, tsconfig.json
  src/main/      backend.ts, window.ts, menu.ts, updates.ts, ipc.ts
  src/preload/   preload.ts (the only bridge to the page)
  resources/     Python runtime and package (assembled in CI), demo dataset, icons
  scripts/       build-python.ts (assembles the runtime for one platform)
```

### Backend launch contract

```text
<runtime>/python -m tessellum serve --desktop --host 127.0.0.1 --port 0
    --parent-pid <electron pid> --ready-json
    --workspace <userData>/workspace --cache-dir <userCache>
environment: TESSELLUM_TOKEN=<random>   (never on the command line, where other users can see it)
stdout:      {"event": "ready", "port": 51234, "version": "1.0.0"}
             {"event": "worker-started", "pid": 1234}, and "worker-ended"
```

`--desktop` lets the backend open any local path the user picks (not confined to a data directory) and enables `POST /api/shutdown`.

### Preload API

Exposed to the page as `window.tessellumDesktop` through `contextBridge`; nothing else from Node reaches the page.

| Function | Purpose |
| --- | --- |
| `openDatasetDialog()` | Native open dialog; returns a path or `null` |
| `getPathForFile(file)` | Path of a dropped file, through `webUtils.getPathForFile` |
| `onOpenPath(callback)` | Paths from the OS: file associations, second instance, recent list |
| `showLogs()` | Opens the log folder |
| `appInfo()` | App and backend versions |
| `connectRemote(url, token)` | Switches the window to a Phase 2 server |

The front end shows desktop-only controls when `window.tessellumDesktop` exists.

### P3-01 Runtime decision (high-risk)

Branch `p3/01-runtime-decision`. Can start any time after P1-05; must be merged before P3-02.

**Goal.** Decide, with measurements, how the app ships Python.

**Build.**

- Two prototypes in `desktop/prototypes/`:
  - **A.** A relocatable standalone CPython (the python-build-standalone builds that `uv python install` uses), with the package and its locked dependencies installed into it.
  - **B.** A PyInstaller one-folder build of `tessellum serve`.
- Measure on each operating system: installer size, unpacked size, cold start to ready, warm start, a full workflow run on the small fixture (this exercises numba compilation, igraph and PyDESeq2, and exposes imports PyInstaller misses), and whether every nested binary runs with an ad-hoc signature on Apple Silicon.
- Check Windows path lengths: the deepest installed path must stay under 260 characters, or the installer must handle long paths.
- `docs/decisions/0001-python-runtime.md`: options, measurements, choice and consequences. Prototype A is expected to win, because scanpy and numba load many modules dynamically, but the measurements decide.

**Done when.** The decision record is merged with measurements from all three operating systems.

### P3-02 Electron shell

Branch `p3/02-electron-shell`. Depends on P3-01. Covers P3-N3, P3-N4.

**Goal.** A secure window showing the interface from a backend started separately.

**Build.**

- `desktop/` as a TypeScript project with the latest stable Electron, `electron-builder` and ESLint.
- `window.ts`: `BrowserWindow` with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` and `webSecurity: true`; the preload script; `setWindowOpenHandler` denies new windows and opens web links in the system browser; `will-navigate` blocks any origin other than the backend's; the permission handler denies every request (camera, microphone, notifications and so on).
- Backend change for all modes: a strict Content-Security-Policy header on the interface (`default-src 'self'`, with `blob:` allowed for workers and images and `data:` for images). Adjust only as far as Carbon and deck.gl need, and list each exception in the pull request.
- Development: `npm run dev` with `TESSELLUM_BACKEND_URL` pointing at a backend you started.
- An application menu with the standard roles and a Help menu (documentation link, logs placeholder).

**Tests.** Playwright's Electron support launches the app against a separate backend. The test reads the window's web preferences and asserts the security settings. Navigation to an outside origin is blocked.

**Done when.** The app shows the interface against a separately started backend, and the security tests pass.

### P3-03 Backend lifecycle (high-risk)

Branch `p3/03-backend-lifecycle`. Depends on P3-02. Covers P3-F1 to P3-F4, P3-F9.

**Goal.** The app starts and stops its backend reliably, and never leaves a process behind.

**Build.**

- `backend.ts`: spawn the bundled runtime with the launch contract. On macOS and Linux, spawn it as its own process group so the group can be killed; on Windows, kill the tree with `taskkill /T /F`.
- Wait up to 60 s for the ready line, or 3 minutes at the first start after an install or update, with a splash window. The first start after an install or update can take about 45 s on macOS (see `docs/decisions/0001-python-runtime.md`); the splash says so.
- Logs: backend output to rotating files in the app's log folder (5 files of 5 MB).
- Quit: `POST /api/shutdown` with the token, wait up to 5 s, then kill the process group or tree. Hooked to `before-quit`, to closing the last window on Windows and Linux, and to process exit.
- Backend side: `--parent-pid` watchdog, so the backend exits within 3 s if Electron dies; `/api/shutdown` stops workflow worker processes first.
- Unexpected backend exit: a dialog with the last 50 log lines and Restart and Quit buttons; restart keeps the window and reloads once ready.
- A single-instance lock; a second launch focuses the existing window and passes on its arguments.

**Tests.** Playwright Electron on all three operating systems: after quit, no backend or worker process remains (checked by process ID); force-killing the Electron main process stops the backend within 5 s through the watchdog; killing the backend shows the crash dialog and restart works; the start timeout path shows an error.

**Done when.** No process is left after quit or a forced crash, on all three operating systems.

**As built.**

- The backend also prints when a workflow step's process starts and ends. A step has its own process group, and cannot notice that the backend was killed while a library holds Python's global lock (measured: it stayed for 11.5 s), so the app ends it. On Windows a job object does.
- Stopping is hooked to `will-quit` instead of `before-quit`, so that the windows have closed first.
- `--cache-dir` is left out: the default is the user's cache folder already.
- `--data-dir` is optional with `--desktop`. Without it, the list of datasets is empty until P3-04.
- A second launch shows the first one's window. Its arguments are used from P3-04 on, which opens paths.

### P3-04 Native integration

Branch `p3/04-native-integration`. Depends on P3-03. Covers P3-F5 to P3-F8.

**Goal.** Open data the way desktop users expect.

**Build.**

- Open a dataset through the native dialog (files for `.h5ad`, folders for `.zarr`), by dropping it on the window, from a recent list of 10 (stored in the user data folder and registered with `app.addRecentDocument`), through the macOS `open-file` event, and through command-line arguments or a second instance on Windows and Linux.
- Backend: `POST /api/datasets/open` accepts an absolute path in desktop mode.
- File association for `.h5ad` through `electron-builder`. Folder-based stores open from inside the app, because operating systems associate folders unreliably.
- Opening an unprepared large dataset offers to prepare it into the workspace, as a job with progress and cancel.
- Remote connection: a dialog for server URL and token; the window loads that origin, and the navigation guard allows only it. A warning appears when the address is neither `https` nor local (a tunnel is local).
- A Help menu item that opens the bundled demo dataset (the small fixture).

**Tests.** Playwright Electron end-to-end for each opening path, with the native dialog stubbed in the main process; connecting to a second backend; the prepare job.

**Done when.** The end-to-end tests pass.

### P3-05 Installers

Branch `p3/05-installers`. Depends on P3-04. Covers P3-N1, P3-N6, P3-N8.

**Goal.** Unsigned installers for three targets, built and smoke-tested in continuous integration.

**Build.**

- One job per target on a native runner, using only GitHub's standard runners, which are free for public repositories: macOS Apple Silicon, Windows x64 and Linux x64. There is none for Intel Macs (owner, 2026-12-27): numba, which the analysis needs, has had no packages for them since version 0.62.1.
- `scripts/build-python.ts`: assemble the runtime chosen in P3-01, install the release wheel from the lock file, remove tests and caches, and compile bytecode at build time so the install folder never needs to be writable. Numba's cache goes to the user cache folder.
- `electron-builder` targets: a DMG for macOS on Apple Silicon; an NSIS per-user installer for Windows (no administrator rights needed); AppImage and `.deb` for Linux. The runtime ships through `extraResources`.
- A `--smoke-test` flag: start the backend, open the demo dataset, run the `qc` step, and exit 0 on success. Continuous integration installs each artefact on a fresh runner and runs it (Linux under `xvfb`).
- Measure cold start against P3-N6 (8 s, except the first start after an install or update) on the reference laptop.

**Done when.** Unsigned installers pass the smoke test on clean machines for all three targets.

### P3-06 Checksums and update notice

Branch `p3/06-update-notice`. Depends on P3-05. Covers P3-F10, P3-N2, P3-N5.

**Goal.** Installers that people can check and open although they are not signed, and a notice of new versions.

The project costs nothing (owner, 2026-12-25), so there is no Apple Developer account and no Windows certificate. macOS and Windows therefore warn at the first start.

**Build.**

- macOS: an ad-hoc signature (identity `-`) over the app and every nested binary, which is free. Apple Silicon does not run code without one. It names no publisher, so Gatekeeper still warns.
- Windows and Linux: not signed.
- Every release has a `SHA256SUMS` file, and a GitHub build attestation for each installer, which is free for public repositories.
- Update notice: when turned on, the app asks GitHub at start for the latest release. If it is newer, the app says so and offers a button that opens the release page in the browser. It downloads and installs nothing: macOS updates itself only with signed apps, and an unsigned update could not be verified. A setting turns the check off.
- First-start instructions for each system, with screenshots, tested on a clean machine: **Open Anyway** under **Privacy & Security** in macOS, and **More info > Run anyway** in Windows. They say how to compare the checksum first, and that Smart App Control or a managed computer can block unsigned apps altogether; the Python package is the way out there.

**Tests.** `codesign --verify --deep --strict` on the macOS app. The notice against a stand-in for GitHub: newer, same, older, unreachable and turned off. A network check in the end-to-end tests confirms that the update address is the only outbound request, and that there is none when it is off.

**Done when.** An installer downloaded with a browser opens on macOS and Windows by following the instructions, its checksum matches, and the notice appears for a newer version.

**Later, if wanted.** SignPath Foundation signs open-source projects for Windows free of charge, on application. For macOS there is no free way.

### P3-07 Desktop release 1.0.0

Branch `p3/07-desktop-release`. Depends on P3-06, P2-04, P1C-07 and P1C-08: image channels, stains and landmark files are part of 1.0.0 (owner, 2026-12-27).

**Goal.** Version 1.0.0 of the package, image and app, released together.

**Build.**

- An install guide for each operating system, including the first-start instructions from P3-06.
- Where data, logs and the workspace live, and how to uninstall cleanly.
- Troubleshooting, including the slower first start while numba compiles.
- A privacy statement: no telemetry; the update check is the only network request, and it can be turned off.
- Version 1.0.0 for the package, the image and the app, with combined release notes.

**Done when.** The Phase 3 acceptance in the requirements is met.
