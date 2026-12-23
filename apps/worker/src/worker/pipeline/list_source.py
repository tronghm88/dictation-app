"""List a YouTube playlist or channel for a `list_youtube_source` job (spec 006 research R3).

One flat yt-dlp call: the list pages only, never a video page, with `--sleep-requests` between
page requests. The URL is built here from the validated payload only (never free text from the
admin) and passed after `--`.

A channel's `/videos` tab is newest first and has normal uploads only (no shorts, no streams); a
playlist keeps its own order. `--playlist-end` asks for one item more than `maxItems`, so the
result can say `truncated` without a second request.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Mapping, Sequence
from typing import Any, Literal, Protocol

from pydantic import ValidationError

from worker.models.ingest import ListYoutubeSourceItem, ListYoutubeSourcePayload, ListYoutubeSourceResult
from worker.pipeline.download import MAX_LOGGED_STDERR, CommandRunner, command_error, run_command
from worker.pipeline.errors import PipelineError
from worker.pipeline.youtube_limit import is_youtube_limited

log = logging.getLogger(__name__)

# Same rules as the api's link parser (apps/api/src/playlist-imports/source-url.ts).
PLAYLIST_ID = re.compile(r"^[A-Za-z0-9_-]{10,64}$")
PERSONAL_LIST = re.compile(r"^(RD|UL|WL$|LL$)")
HANDLE = re.compile(r"^@[A-Za-z0-9._-]{3,30}$")
CHANNEL_ID = re.compile(r"^UC[A-Za-z0-9_-]{22}$")
LEGACY_NAME = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
YOUTUBE_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")

LIVE_STATUSES = frozenset({"not_live", "is_live", "is_upcoming", "was_live", "post_live"})
MAX_TITLE = 300
MAX_AVAILABILITY = 40
MAX_DURATION_S = 86400.0

# A list that is gone or private will not come back by retrying.
NOT_FOUND = (
    re.compile(r"does not exist", re.I),
    re.compile(r"playlist is private|this playlist is private", re.I),
    re.compile(r"HTTP Error 404", re.I),
    re.compile(r"channel .*(not available|terminated|removed)", re.I),
)

SourceKind = Literal["playlist", "channel"]


class Lister(Protocol):
    def list_source(self, raw_payload: Mapping[str, Any]) -> ListYoutubeSourceResult: ...


def valid_source_id(kind: str, source_id: str) -> bool:
    if kind == "playlist":
        return bool(PLAYLIST_ID.fullmatch(source_id)) and not PERSONAL_LIST.match(source_id)
    if kind != "channel":
        return False
    if HANDLE.fullmatch(source_id):
        return True
    parts = source_id.split("/")
    if len(parts) != 2:
        return False
    prefix, rest = parts
    if prefix == "channel":
        return bool(CHANNEL_ID.fullmatch(rest))
    return prefix in ("c", "user") and bool(LEGACY_NAME.fullmatch(rest))


def source_url(kind: SourceKind, source_id: str) -> str:
    if kind == "playlist":
        return f"https://www.youtube.com/playlist?list={source_id}"
    return f"https://www.youtube.com/{source_id}/videos"


class YtDlpLister:
    def __init__(
        self,
        yt_dlp: str = "yt-dlp",
        *,
        sleep_requests_s: float = 2.0,
        timeout_s: float = 600.0,
        runner: CommandRunner = run_command,
    ) -> None:
        self.yt_dlp = yt_dlp
        self.sleep_requests_s = sleep_requests_s
        self.timeout_s = timeout_s
        self._run = runner

    def list_source(self, raw_payload: Mapping[str, Any]) -> ListYoutubeSourceResult:
        payload = _validate(raw_payload)
        url = source_url(payload.sourceKind, payload.sourceId)
        args = [
            self.yt_dlp,
            "--flat-playlist",
            "--dump-single-json",
            "--playlist-end",
            str(payload.maxItems + 1),
            "--sleep-requests",
            str(self.sleep_requests_s),
            "--no-warnings",
            "--",
            url,
        ]
        try:
            result = self._run(args, self.timeout_s)
        except FileNotFoundError as exc:
            raise PipelineError(f"yt-dlp list: program not found ({self.yt_dlp})", retryable=True) from exc
        except Exception as exc:  # TimeoutExpired and the like
            raise PipelineError(f"yt-dlp list: {type(exc).__name__}", retryable=True) from exc
        if result.returncode != 0:
            stderr = result.stderr or ""
            log.debug("yt-dlp list stderr: %s", stderr[-MAX_LOGGED_STDERR:])
            error = command_error("yt-dlp list", stderr, args)
            if not is_youtube_limited(stderr) and any(p.search(stderr) for p in NOT_FOUND):
                raise PipelineError(str(error), retryable=False, code="list_not_found")
            raise error
        try:
            data = json.loads(result.stdout)
        except ValueError as exc:
            raise PipelineError("yt-dlp returned a list that is not JSON", retryable=True) from exc
        if not isinstance(data, dict):
            raise PipelineError("yt-dlp returned an unexpected list", retryable=True)
        return _parse(data, payload.maxItems)


def _validate(raw: Mapping[str, Any]) -> ListYoutubeSourcePayload:
    try:
        payload = ListYoutubeSourcePayload.model_validate(dict(raw))
    except (ValidationError, TypeError, ValueError):
        raise PipelineError(
            "invalid list_youtube_source job payload", retryable=False, code="invalid_payload"
        ) from None
    if not valid_source_id(payload.sourceKind, payload.sourceId):
        raise PipelineError(
            "invalid list_youtube_source job payload", retryable=False, code="invalid_payload"
        )
    return payload


def _parse(data: Mapping[str, Any], max_items: int) -> ListYoutubeSourceResult:
    entries = data.get("entries")
    raw_entries: Sequence[Any] = entries if isinstance(entries, list) else []
    items: list[ListYoutubeSourceItem] = []
    seen_valid = 0
    for entry in raw_entries:
        item = _item(entry)
        if item is None:
            continue
        seen_valid += 1
        if len(items) < max_items:
            items.append(item)
    count = data.get("playlist_count")
    truncated = seen_valid > max_items or (isinstance(count, int) and count > len(items))
    return ListYoutubeSourceResult(
        title=_text(data.get("title"), MAX_TITLE), truncated=truncated, items=items
    )


def _item(entry: Any) -> ListYoutubeSourceItem | None:
    if not isinstance(entry, dict):
        return None
    video_id = entry.get("id")
    if not isinstance(video_id, str) or not YOUTUBE_ID.fullmatch(video_id):
        return None
    duration = entry.get("duration")
    live = entry.get("live_status")
    return ListYoutubeSourceItem(
        youtubeId=video_id,
        title=_text(entry.get("title"), MAX_TITLE),
        durationS=float(duration)
        if isinstance(duration, int | float)
        and not isinstance(duration, bool)
        and 0 <= duration <= MAX_DURATION_S
        else None,
        liveStatus=live if isinstance(live, str) and live in LIVE_STATUSES else None,
        availability=_text(entry.get("availability"), MAX_AVAILABILITY),
    )


def _text(value: Any, limit: int) -> str | None:
    return value[:limit] if isinstance(value, str) and value else None
