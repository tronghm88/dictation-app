"""Signs that YouTube limits this machine (spec 006 research R6). One place for the texts.

Texts verified on yt-dlp 2026.11.23 (research R6, T002). A match gives the job code
`youtube_limited`: the api does not count the attempt and starts a cool-down for this device.
"""

from __future__ import annotations

import re

LIMIT_PATTERNS = (
    re.compile(r"HTTP Error 429\b", re.I),
    re.compile(r"\bToo Many Requests\b", re.I),
    re.compile(r"confirm you['\u2019]re not a bot", re.I),
    re.compile(r"try again later.*rate-limited by YouTube|rate-limited by YouTube", re.I | re.S),
    re.compile(r"YouTube is requiring a captcha", re.I),
)


def is_youtube_limited(text: str | None) -> bool:
    """True when yt-dlp output says YouTube is limiting this machine."""
    return bool(text) and any(p.search(text or "") for p in LIMIT_PATTERNS)
