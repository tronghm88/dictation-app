"""`worker serve`: the always-on worker (spec 006 Story 2, research R2).

launchd starts it at login and again after a crash (`KeepAlive`); it runs until `SIGTERM` or
`SIGINT`. Each cycle is `Runner.run_cycle` (one claim and at most one job under the run lock).
Between cycles it waits:

- `serve.pollMinS` after a job or at start; after each empty answer the wait doubles up to
  `serve.pollMaxS` (back to the minimum after a job);
- `pollMaxS` while a daily limit is reached ("daily limit reached" logged once per local day) or
  the device token is rejected (logged once);
- doubling up to `pollMaxS` while the api cannot be reached (logged once, never ends the process);
- `pollMinS` while another run holds the run lock (logged once).

A stop while idle ends at once. A stop during a job's pipeline raises `WorkerStopping` there: the
runner gives the job back (`worker_stopped`) and deletes its work folder. A stop at another moment
(posting a result, writing the status) only sets a flag, and the loop ends after that step.

Crash loop: every start is added to `starts.json`; more than 5 starts in 10 minutes delay the first
cycle by `min(60 × 2^(n−5), 1800)` s. The list is cleared after 10 minutes of clean running.

`status.json` (atomic write) holds what `worker status` prints. `serve.lock` is held for the whole
life of the process: a second `serve` exits 5. Nothing here holds a token or a URL.
"""

from __future__ import annotations

import fcntl
import json
import logging
import os
import signal
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

from worker.config import ServeSettings
from worker.runner import CycleResult, WorkerStopping

log = logging.getLogger(__name__)

EXIT_OK = 0
EXIT_ALREADY_RUNNING = 5

SERVE_LOCK = "serve.lock"
STATUS_FILE = "status.json"
STARTS_FILE = "starts.json"

CRASH_WINDOW = timedelta(minutes=10)
CRASH_STARTS = 5  # more starts than this in the window → delay
CRASH_DELAY_MAX_S = 1800.0


@contextmanager
def hold_serve_lock(state_dir: Path) -> Iterator[bool]:
    """Non-blocking exclusive lock held for the life of `serve`. Yields False when held."""
    state_dir.mkdir(parents=True, exist_ok=True)
    with open(state_dir / SERVE_LOCK, "a", encoding="utf-8") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            yield False
            return
        try:
            yield True
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)


def serve_lock_held(state_dir: Path) -> bool:
    """True when a running `serve` holds the lock (`worker status`)."""
    path = state_dir / SERVE_LOCK
    if not path.exists():
        return False
    with open(path, "a", encoding="utf-8") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return True
        fcntl.flock(handle, fcntl.LOCK_UN)
        return False


def write_json_atomic(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data) + "\n", encoding="utf-8")
    tmp.replace(path)


def iso(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat().replace("+00:00", "Z")


class Server:
    def __init__(
        self,
        cycle: Callable[[], CycleResult],
        settings: ServeSettings,
        state_dir: Path,
        *,
        sleep: Callable[[float], None] = time.sleep,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
        today: Callable[[], date] = date.today,
        status_extra: Callable[[], dict[str, Any]] = dict,
        pid: int | None = None,
    ) -> None:
        """`status_extra`: fields the runner knows (doneToday, limitLeftToday, jobId, jobType,
        stage, cooldownUntil), read each time the status is written."""
        self._cycle = cycle
        self.settings = settings
        self.state_dir = state_dir
        self._sleep = sleep
        self._now = now
        self._today = today
        self._status_extra = status_extra
        self._pid = pid if pid is not None else os.getpid()
        self._stopping = False
        self.sleeping = False
        self._logged: str | None = None  # last log-once message key
        self._limit_logged_on: date | None = None
        self._last_error: str | None = None

    # -- control --

    def stop(self) -> None:
        """Ask the loop to end after the current step."""
        self._stopping = True

    @property
    def stopping(self) -> bool:
        return self._stopping

    # -- loop --

    def run(self) -> int:
        with hold_serve_lock(self.state_dir) as acquired:
            if not acquired:
                log.error("another `worker serve` is running; exiting")
                return EXIT_ALREADY_RUNNING
            try:
                return self._loop()
            except WorkerStopping:
                log.info("stopped")
                return EXIT_OK
            finally:
                self.write_status("stopped")

    def _loop(self) -> int:
        started = self._now()
        delay = self._crash_delay(started)
        log.info("serve started (pid %d)", self._pid)
        self.write_status("idle")
        if delay:
            self._wait(delay)
        wait = self.settings.pollMinS
        cleared = False
        while not self._stopping:
            result = self._cycle()
            state, pause, wait = self._after(result, wait)
            self.write_status(state)
            if not cleared and self._now() - started >= CRASH_WINDOW:
                write_json_atomic(self.state_dir / STARTS_FILE, [])
                cleared = True
            if self._stopping:
                break
            self._wait(pause)
        log.info("stopped")
        return EXIT_OK

    def _after(self, result: CycleResult, wait: float) -> tuple[str, float, float]:
        """Status state, the pause before the next cycle, and the next idle wait."""
        lo, hi = self.settings.pollMinS, self.settings.pollMaxS
        if result is not CycleResult.API_UNREACHABLE and self._logged == "api":
            log.info("api reachable again")
            self._last_error = None
        if result is CycleResult.JOB_DONE:
            self._logged = None
            return "idle", lo, lo
        if result is CycleResult.NO_JOB:
            if self._logged != "api":
                self._logged = None
            return "idle", wait, min(wait * 2, hi)
        if result in (CycleResult.LIMIT_REACHED, CycleResult.CAP_REACHED):
            today = self._today()
            if self._limit_logged_on != today:
                log.info("daily limit reached; no new job until tomorrow")
                self._limit_logged_on = today
            return "limit_reached", hi, lo
        if result is CycleResult.API_UNREACHABLE:
            if self._logged != "api":
                log.warning("the api cannot be reached; trying again")
                self._logged = "api"
                self._last_error = "api cannot be reached"
            return "api_unreachable", wait, min(wait * 2, hi)
        if result is CycleResult.UNAUTHORIZED:
            if self._logged != "token":
                log.error("device token rejected — run `worker register` again")
                self._logged = "token"
                self._last_error = "device token rejected"
            return "not_registered", hi, lo
        # LOCK_BUSY
        if self._logged != "lock":
            log.info("waiting for another worker run (run-once or import-audio) to finish")
            self._logged = "lock"
        return "waiting_lock", lo, lo

    def _wait(self, seconds: float) -> None:
        self.sleeping = True
        try:
            self._sleep(seconds)
        finally:
            self.sleeping = False

    # -- crash loop --

    def _crash_delay(self, now: datetime) -> float:
        path = self.state_dir / STARTS_FILE
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            starts = [datetime.fromisoformat(x.replace("Z", "+00:00")) for x in raw if isinstance(x, str)]
        except (FileNotFoundError, ValueError, TypeError, AttributeError):
            starts = []
        recent = [x for x in starts if now - x < CRASH_WINDOW] + [now]
        write_json_atomic(path, [iso(x) for x in recent])
        n = len(recent)
        if n <= CRASH_STARTS:
            return 0.0
        delay = min(60.0 * 2 ** (n - CRASH_STARTS), CRASH_DELAY_MAX_S)
        log.warning("restarted %d times in 10 minutes; waiting %.0f s before the first job", n, delay)
        return delay

    # -- status --

    def write_status(self, state: str) -> None:
        extra = self._status_extra()
        data: dict[str, Any] = {
            "pid": self._pid,
            "state": state,
            "jobId": None,
            "jobType": None,
            "stage": None,
            "doneToday": None,
            "limitLeftToday": None,
            "cooldownUntil": None,
            "lastError": self._last_error,
            **extra,
            "updatedAt": iso(self._now()),
        }
        if data["jobId"] and state != "stopped":
            data["state"] = "processing"
        elif data["cooldownUntil"] and state == "idle":
            data["state"] = "cooldown"  # spec 006 R6: no YouTube job until cooldownUntil
        try:
            write_json_atomic(self.state_dir / STATUS_FILE, data)
        except OSError as exc:
            log.warning("status not written: %s", type(exc).__name__)


def install_signal_handlers(server: Server, in_pipeline: Callable[[], bool]) -> None:
    """`SIGTERM`/`SIGINT` stop the loop. While idle or inside a job's pipeline the handler raises
    `WorkerStopping` (ends a sleep at once; gives a job back); otherwise it only sets the flag."""

    def handler(signum: int, frame: object) -> None:
        first = not server.stopping
        server.stop()
        if first and (server.sleeping or in_pipeline()):
            raise WorkerStopping

    signal.signal(signal.SIGTERM, handler)
    signal.signal(signal.SIGINT, handler)
