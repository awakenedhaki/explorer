"""What the frozen prototype runs: the same command as ``python -m tessellum``."""

import multiprocessing

# In a frozen build a worker process starts this program again; this line sends
# it to its work, and must come before anything else.
multiprocessing.freeze_support()

from tessellum.cli import app  # noqa: E402

app()
