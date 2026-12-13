"""Removes local paths from error text that leaves the worker (security review L2).

Error text from ffmpeg, ffprobe and yt-dlp is sent to the api (`lastError`) and may be shown to
the learner. Local paths in it can show the work folder and the operator's macOS user name, so
they are replaced with `<file>`. The full text stays only in the local DEBUG log.
"""

from __future__ import annotations

import os
import re
from collections.abc import Sequence

# Shown instead of a local path in error text that leaves the worker.
PATH_PLACEHOLDER = "<file>"
# Any absolute path left after the known ones are replaced (it may hold the macOS user name).
_ABSOLUTE_PATH = re.compile(r"(?<![\w.<>/])/[^\s'\":,;()\[\]]+")


def scrub_paths(text: str, args: Sequence[str] = ()) -> str:
    """Replaces local paths in `text` with `<file>`: first the absolute paths in `args` (input and
    output file) and their folders (the work folder), longest first, then any other absolute
    path. Known paths go first because they may contain spaces."""
    known: set[str] = set()
    for arg in args[1:]:
        if os.path.isabs(arg):
            known.update({arg, os.path.dirname(arg)})
    for path in sorted((p for p in known if p not in ("", "/")), key=len, reverse=True):
        text = text.replace(path, PATH_PLACEHOLDER)
    return _ABSOLUTE_PATH.sub(PATH_PLACEHOLDER, text)
