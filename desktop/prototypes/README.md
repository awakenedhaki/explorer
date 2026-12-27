# Runtime prototypes (P3-01)

Two ways to ship Python inside the desktop app, built and measured by one script:

- **standalone**: a relocatable CPython (python-build-standalone, the builds that
  `uv python install` uses) with the locked dependencies and the wheel installed.
- **frozen**: `tessellum serve` as a PyInstaller one-folder build.

```sh
npm --prefix frontend run build
uv build --package tessellum --wheel -o dist
python desktop/prototypes/prototype.py build standalone /tmp/standalone
python desktop/prototypes/prototype.py measure standalone /tmp/standalone --json result.json
```

`measure` first moves the build to a new folder with a space in its name. "First
start" has no compiled code from numba and none of the app's caches; the files may
still be in the system's memory, so a start after a reboot can be slower.

The *runtime prototypes* workflow does the same on Linux, macOS and Windows and
shows each result as a notice on its page. The results and the choice are in
[the decision record](../../docs/decisions/0001-python-runtime.md).
