# 0001: How the desktop app ships Python

- **Status:** proposed; accepted when this record is merged
- **Date:** 2026-12-27
- **Step:** P3-01

## Decision

Ship a **relocatable standalone CPython** with the locked dependencies and the
released wheel installed into it. Do not freeze the app with PyInstaller.

## Options

- **A, standalone:** python-build-standalone, the builds that `uv python install`
  uses. The backend starts as `python -I -m tessellum serve`.
- **B, frozen:** `tessellum serve` as a PyInstaller 6.22.3 one-folder build.

Both use Python 3.12 and the same lock file. The scripts, and how to repeat this,
are in [`desktop/prototypes`](../../desktop/prototypes/README.md).

## Measurements

Each build was moved to a new folder, with a space in its name, before it was
started. The workflow is all nine steps on the small fixture (10,000 cells).

| | A: macOS | A: Windows | A: Linux | B: macOS | B: Windows | B: Linux |
| --- | --- | --- | --- | --- | --- | --- |
| **Whole workflow** | passes | passes | passes | **fails** | **fails** | **fails** |
| Compressed, MB | 388 | 414 | 512 | 253 | 282 | 371 |
| Unpacked, MB | 1,190 | 1,194 | 1,547 | 649 | 661 | 986 |
| of which test files, MB | 202 | 203 | 202 | 0 | 0 | 0 |
| Files | 34,358 | 36,466 | 36,204 | 5,420 | 6,882 | 5,441 |
| First start, s | 46.2 | 3.7 | 1.3 | 44.8 | 3.5 | 2.5 |
| Start with empty caches, s | 2.2 | 3.9 | 1.4 | 2.3 | 3.0 | 2.5 |
| Later starts, s (median of 3) | 2.1 | 3.5 | 1.3 | 2.3 | 3.2 | 2.5 |
| First neighbour graph, s | 142 | 234 | 128 | 35 | 180 | 175 |
| Longest path on Windows | | 210 | | | 183 | |

- **macOS** is the reference laptop (Apple M1 Pro, 8 cores, 16 GB, macOS 27.3).
  **Windows** and **Linux** are GitHub's runners (4 processors). Times can be
  compared within a system, not between systems.
- GitHub gave no Mac to option A in this run. Option B ran on one, with 3
  processors: it failed at the same step, and its first start took 3.8 s.
- "Compressed" is a gzip archive, as an estimate of an installer's size. Electron
  itself is not included.
- "First start" does not empty the system's file cache, so a start just after a
  reboot can be slower.
- The longest path includes `C:\Users\<20 letters>\AppData\Local\Programs\Tessellum\resources`.
  Both options stay under Windows's limit of 260 characters.
- Signatures on Apple Silicon: 8 of the 685 binaries of A failed verification as
  installed, and none after an ad-hoc signature on each. The app then ran the whole
  workflow. In B all 625 passed.

## Why

- **B fails at differential expression on every system.** PyDESeq2 uses joblib,
  whose worker processes start Python with `-m` and a module name. A frozen
  program has no such option. It could be worked around, but the next library to do
  the same would again fail only when a user reaches that step.
- **A runs what the tests run:** the same interpreter, files and lock file as the
  Python package. B needs a list of the modules that are loaded by name, which has
  to be kept up to date by hand.
- **A is larger**, by about 130 to 140 MB compressed. Removing test files
  should win back part of that.
- **Start time does not separate them.**

## Consequences

For P3-05:

- Sign every nested binary ad hoc, not only the app.
- Compile Python's own library at build time as well as the packages. Without this,
  the first run wrote 206 files into the app's folder; with it, none.
- Remove test files, then run the whole workflow again: some packages import theirs.

For P3-03:

- **The first start on a Mac takes about 45 s, once.** With every file already in
  memory it still took 42 s, then 3 s; after new signatures, 37 s, then 3 s. So the
  cause is not the disk but, most likely, macOS checking binaries it has not seen.
  It affects both options and will return after each update. The splash window has
  to say so.
- **The first neighbour graph takes 2 to 4 minutes**, nearly all of it numba
  compiling: 96 s with nothing compiled, and 4 s afterwards. The compiled code cannot
  be shipped, because numba ties it to the install folder and the processor. Compiling
  in the background after the first start would hide most of the wait.

## Not explained

B made its first neighbour graph in 35 s on the reference laptop, against 142 s for
A. On GitHub's machines B was not consistently faster: 180 s against 234 s on Windows,
but 175 s against 128 s on Linux. Not saving compiled code is not the reason: A
took 90 s without it. This does not change the decision.

## Open questions for the owner

- **P3-N6** asks for a usable window within 8 s of a cold start on the reference
  laptop. No option can meet that at the very first start. Proposal: apply it to every
  later start, and require a message at the first.

## Settled on the way

- No installer for Intel Macs (owner, 2026-12-27): numba has had no packages for
  them since version 0.62.1.
