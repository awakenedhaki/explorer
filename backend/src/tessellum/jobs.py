"""A minimal in-process job runner for requests too long to wait for.

Jobs run on a pool of 2 threads. A job function takes a ``JobContext`` as
its first argument, reports progress through it, and calls ``check()``
between chunks of work so cancelling takes effect promptly. Phase 1B moves
workflow steps to processes.
"""

from __future__ import annotations

import logging
import threading
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Literal

logger = logging.getLogger(__name__)

JobState = Literal["queued", "running", "done", "failed", "cancelled"]
WORKERS = 2
KEEP_FINISHED = 50


class CancelledError(Exception):
    """Raised inside a job when it has been cancelled."""


@dataclass
class JobContext:
    """What a running job sees: its progress, message and cancel flag."""

    progress: float = 0.0
    message: str = ""
    cancel_event: threading.Event = field(default_factory=threading.Event)

    def report(self, progress: float, message: str = "") -> None:
        """Record progress, 0 to 1, and an optional message.

        Args:
            progress: Fraction done.
            message: What the job is doing.
        """
        self.progress = min(1.0, max(0.0, progress))
        if message:
            self.message = message

    def check(self) -> None:
        """Stop the job if it has been cancelled.

        Raises:
            CancelledError: When cancel was requested.
        """
        if self.cancel_event.is_set():
            raise CancelledError


@dataclass
class Job:
    """A submitted job and, once finished, its result or error."""

    id: str
    context: JobContext
    state: JobState = "queued"
    result: Any = None
    error: str | None = None


class JobRunner:
    """Runs jobs on a small thread pool and keeps their status."""

    def __init__(self, workers: int = WORKERS):
        """Create the pool.

        Args:
            workers: Jobs that run at once.
        """
        self._pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="job")
        self._jobs: dict[str, Job] = {}
        self._named: dict[str, str] = {}
        self._lock = threading.Lock()
        self._name_lock = threading.Lock()

    def submit(self, fn: Callable[..., Any], *args: Any) -> str:
        """Start ``fn(context, *args)`` and return the job's id.

        Args:
            fn: The job function; its first argument is a ``JobContext``.
            *args: Its other arguments.

        Returns:
            The job id.
        """
        job = Job(id=uuid.uuid4().hex, context=JobContext())
        with self._lock:
            self._jobs[job.id] = job
            self._forget_old()
        self._pool.submit(self._run, job, fn, args)
        return job.id

    def submit_once(self, name: str, fn: Callable[..., Any], *args: Any) -> str:
        """Start a job, unless one of the same name is still going.

        Args:
            name: What the job does, and to what.
            fn: The job function; its first argument is a ``JobContext``.
            *args: Its other arguments.

        Returns:
            The id of the new job, or of the one that is going.
        """
        with self._name_lock:
            job = self._jobs.get(self._named.get(name, ""))
            if (
                job is None
                or job.state not in ("queued", "running")
                or job.context.cancel_event.is_set()
            ):
                self._named[name] = self.submit(fn, *args)
            return self._named[name]

    def status(self, job_id: str) -> Job:
        """Return a job.

        Args:
            job_id: An id from ``submit``.

        Returns:
            The job, with its state, progress and any result.

        Raises:
            KeyError: If there is no such job.
        """
        with self._lock:
            job = self._jobs.get(job_id)
        if job is None:
            raise KeyError(f"no job {job_id}")
        return job

    def cancel(self, job_id: str) -> Job:
        """Ask a job to stop; it stops at its next check.

        Args:
            job_id: An id from ``submit``.

        Returns:
            The job.
        """
        job = self.status(job_id)
        job.context.cancel_event.set()
        if job.state == "queued":
            job.state = "cancelled"
        return job

    def shutdown(self) -> None:
        """Cancel every job and stop the pool."""
        with self._lock:
            jobs = list(self._jobs.values())
        for job in jobs:
            job.context.cancel_event.set()
        self._pool.shutdown(wait=False, cancel_futures=True)

    def _run(self, job: Job, fn: Callable[..., Any], args: tuple[Any, ...]) -> None:
        if job.context.cancel_event.is_set():
            job.state = "cancelled"
            return
        job.state = "running"
        try:
            job.result = fn(job.context, *args)
            job.context.report(1.0)
            job.state = "done"
        except CancelledError:
            job.state = "cancelled"
        except Exception as error:  # reported to the client, not raised
            logger.exception("job %s failed", job.id)
            job.error = str(error)
            job.state = "failed"

    def _forget_old(self) -> None:
        finished = [
            j for j in self._jobs.values() if j.state not in ("queued", "running")
        ]
        for job in finished[: max(0, len(finished) - KEEP_FINISHED)]:
            del self._jobs[job.id]
