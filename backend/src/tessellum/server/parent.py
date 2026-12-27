"""Ending together with the program that started the server.

The desktop app starts the server and must never leave it, or anything it
started, running.
"""

from __future__ import annotations

import os
import sys
import threading
import time
from collections.abc import Callable

CHECK_SECONDS = 0.5
LEAVE_SECONDS = 2.0
"""Time to stop in good order before this process ends regardless."""


def leave_with(pid: int, stop: Callable[[], None]) -> None:
    """Stop this process soon after another one ends.

    Args:
        pid: The process to follow, such as the desktop app.
        stop: Asks the server to stop; the process ends without it too.
    """

    def follow() -> None:
        _wait_for_end(pid)
        last = threading.Timer(LEAVE_SECONDS, os._exit, (1,))
        last.daemon = True
        last.start()
        stop()

    threading.Thread(target=follow, name="parent", daemon=True).start()


if sys.platform == "win32":
    import ctypes
    from ctypes import wintypes

    _SYNCHRONIZE = 0x00100000
    _INFINITE = 0xFFFFFFFF
    _EXTENDED_LIMITS = 9
    _KILL_ON_CLOSE = 0x2000

    _kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    _kernel.OpenProcess.restype = wintypes.HANDLE
    _kernel.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    _kernel.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
    _kernel.CreateJobObjectW.restype = wintypes.HANDLE
    _kernel.CreateJobObjectW.argtypes = (wintypes.LPVOID, wintypes.LPCWSTR)
    _kernel.SetInformationJobObject.argtypes = (
        wintypes.HANDLE,
        ctypes.c_int,
        wintypes.LPVOID,
        wintypes.DWORD,
    )
    _kernel.AssignProcessToJobObject.argtypes = (wintypes.HANDLE, wintypes.HANDLE)
    _kernel.GetCurrentProcess.restype = wintypes.HANDLE

    class _Limits(ctypes.Structure):
        """JOBOBJECT_EXTENDED_LIMIT_INFORMATION; only the flags are used."""

        _fields_ = (
            ("times", ctypes.c_int64 * 2),
            ("flags", wintypes.DWORD),
            ("working_set", ctypes.c_size_t * 2),
            ("active_processes", wintypes.DWORD),
            ("affinity", ctypes.c_size_t),
            ("classes", wintypes.DWORD * 2),
            ("io_counters", ctypes.c_uint64 * 6),
            ("memory", ctypes.c_size_t * 4),
        )

    def _wait_for_end(pid: int) -> None:
        # The handle keeps the number from being given to another process.
        handle = _kernel.OpenProcess(_SYNCHRONIZE, False, pid)
        if handle:
            _kernel.WaitForSingleObject(handle, _INFINITE)

    def end_children_with_me() -> None:
        """Have the system end every process started from here when this one ends.

        Raises:
            OSError: If the system refuses.
        """
        # Never closed: the system closes it, and so ends the job, with this process.
        job = _kernel.CreateJobObjectW(None, None)
        limits = _Limits(flags=_KILL_ON_CLOSE)
        if not (
            job
            and _kernel.SetInformationJobObject(
                job, _EXTENDED_LIMITS, ctypes.byref(limits), ctypes.sizeof(limits)
            )
            and _kernel.AssignProcessToJobObject(job, _kernel.GetCurrentProcess())
        ):
            raise ctypes.WinError(ctypes.get_last_error())

else:

    def _wait_for_end(pid: int) -> None:
        # A child is given another parent at once, even if its own is not yet
        # cleared away. That cannot be seen of a process that is not the parent.
        if os.getppid() == pid:
            while os.getppid() == pid:
                time.sleep(CHECK_SECONDS)
            return
        while _exists(pid):
            time.sleep(CHECK_SECONDS)

    def _exists(pid: int) -> bool:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return False
        except PermissionError:
            pass  # it exists, and is another user's
        return True

    def end_children_with_me() -> None:
        """Do nothing: here the desktop app ends the process groups itself."""
