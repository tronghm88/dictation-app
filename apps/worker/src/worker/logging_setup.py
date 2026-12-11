"""Worker logging: one log file per local day (NFR-10, research R13), plus the terminal when
run by hand (not under launchd, so launchd's own log files do not repeat every line).

Logs never contain the device token or transcript text.
"""

from __future__ import annotations

import logging
import sys
from datetime import date
from pathlib import Path

LOGGER_NAME = "worker"
FORMAT = "%(asctime)s %(levelname)s %(name)s: %(message)s"


def setup_logging(log_dir: Path, today: date | None = None) -> Path:
    """Send `worker.*` logs to `<log_dir>/worker-YYYY-MM-DD.log` (and to stderr on a terminal)."""
    log_dir.mkdir(parents=True, exist_ok=True)
    path = log_dir / f"worker-{(today or date.today()).isoformat()}.log"
    logger = logging.getLogger(LOGGER_NAME)
    for handler in list(logger.handlers):  # calling twice must not duplicate lines
        logger.removeHandler(handler)
        handler.close()
    formatter = logging.Formatter(FORMAT)
    handlers: list[logging.Handler] = [logging.FileHandler(path, encoding="utf-8")]
    if sys.stderr.isatty():
        handlers.append(logging.StreamHandler(sys.stderr))
    for handler in handlers:
        handler.setFormatter(formatter)
        logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    return path
