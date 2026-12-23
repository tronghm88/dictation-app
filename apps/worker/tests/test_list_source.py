"""006 T041: listing a playlist or channel with one flat yt-dlp call (research R3)."""

from __future__ import annotations

import json
import subprocess

import pytest

from worker.pipeline.errors import PipelineError
from worker.pipeline.list_source import YtDlpLister, source_url

PL = "PLabcdefghijKLMNOP_-12"
UC = "UC" + "a" * 22


def entry(video_id, **extra):
    return {
        "_type": "url",
        "id": video_id,
        "title": f"Video {video_id}",
        "duration": 120,
        "availability": "public",
        "live_status": None,
        **extra,
    }


class FakeYtDlp:
    def __init__(self, data=None, code=0, stderr=""):
        self.data = data if data is not None else {"title": "A list", "entries": [entry("aaaaaaaaaaa")]}
        self.code = code
        self.stderr = stderr
        self.calls: list[list[str]] = []

    def __call__(self, args, timeout):
        self.calls.append(list(args))
        out = json.dumps(self.data) if self.code == 0 else ""
        return subprocess.CompletedProcess(args, self.code, out, self.stderr)


def payload(kind="playlist", source_id=PL, max_items=200):
    return {"sourceKind": kind, "sourceId": source_id, "maxItems": max_items}


@pytest.mark.parametrize(
    "kind, source_id, url",
    [
        ("playlist", PL, f"https://www.youtube.com/playlist?list={PL}"),
        ("channel", "@example", "https://www.youtube.com/@example/videos"),
        ("channel", f"channel/{UC}", f"https://www.youtube.com/channel/{UC}/videos"),
        ("channel", "c/SomeName", "https://www.youtube.com/c/SomeName/videos"),
        ("channel", "user/old.name", "https://www.youtube.com/user/old.name/videos"),
    ],
)
def test_the_url_is_built_from_the_payload_only(kind, source_id, url):
    assert source_url(kind, source_id) == url
    tool = FakeYtDlp()
    YtDlpLister(runner=tool, sleep_requests_s=2.0).list_source(payload(kind, source_id))
    args = tool.calls[0]
    assert args[0] == "yt-dlp"
    assert args[-2:] == ["--", url]
    assert "--flat-playlist" in args and "--dump-single-json" in args
    assert args[args.index("--playlist-end") + 1] == "201"  # one more, to see truncation
    assert args[args.index("--sleep-requests") + 1] == "2.0"


@pytest.mark.parametrize(
    "bad",
    [
        payload(source_id="RDdQw4w9WgXcQ"),
        payload(source_id="WL"),
        payload(source_id="https://evil.example.com/x"),
        payload(kind="channel", source_id="@ab"),
        payload(kind="channel", source_id="channel/notanid"),
        payload(kind="channel", source_id="../../etc"),
        payload(kind="channel", source_id="@good --exec rm"),
        payload(source_id=PL + "\n"),
        payload(kind="channel", source_id="@example\n"),
        payload(kind="video"),
        payload(max_items=0),
        {"sourceKind": "playlist", "sourceId": PL, "maxItems": 5, "extra": 1},
        {"sourceKind": "playlist"},
    ],
)
def test_an_invalid_payload_fails_without_calling_yt_dlp(bad):
    tool = FakeYtDlp()
    with pytest.raises(PipelineError) as err:
        YtDlpLister(runner=tool).list_source(bad)
    assert err.value.code == "invalid_payload" and err.value.retryable is False
    assert tool.calls == []


def test_flat_json_becomes_items_with_null_tolerant_fields():
    tool = FakeYtDlp(
        {
            "title": "English talks",
            "entries": [
                entry("aaaaaaaaaaa", duration=95.5, live_status="was_live"),
                {"_type": "url", "id": "bbbbbbbbbbb"},  # every optional field missing
                entry("bad id!"),  # dropped
                entry("ccccccccccc", title="x" * 400, availability="subscriber_only", duration=-3),
                entry("ddddddddddd", live_status="something_new"),
                None,
            ],
        }
    )
    result = YtDlpLister(runner=tool).list_source(payload(max_items=10))
    assert result.title == "English talks"
    assert result.truncated is False
    items = [i.model_dump() for i in result.items]
    assert items[0] == {
        "youtubeId": "aaaaaaaaaaa",
        "title": "Video aaaaaaaaaaa",
        "durationS": 95.5,
        "liveStatus": "was_live",
        "availability": "public",
    }
    assert items[1] == {
        "youtubeId": "bbbbbbbbbbb",
        "title": None,
        "durationS": None,
        "liveStatus": None,
        "availability": None,
    }
    assert [i["youtubeId"] for i in items] == ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"]
    assert len(items[2]["title"]) == 300 and items[2]["durationS"] is None
    assert items[3]["liveStatus"] is None


def test_truncated_when_more_than_max_items():
    ids = [f"{i:011d}" for i in range(4)]
    tool = FakeYtDlp({"title": "t", "entries": [entry(i) for i in ids], "playlist_count": 9})
    result = YtDlpLister(runner=tool).list_source(payload(max_items=3))
    assert [i.youtubeId for i in result.items] == ids[:3]
    assert result.truncated is True
    tool2 = FakeYtDlp({"title": "t", "entries": [entry(i) for i in ids[:3]], "playlist_count": 9})
    assert YtDlpLister(runner=tool2).list_source(payload(max_items=3)).truncated is True
    tool3 = FakeYtDlp({"title": "t", "entries": [entry(i) for i in ids[:3]], "playlist_count": 3})
    assert YtDlpLister(runner=tool3).list_source(payload(max_items=3)).truncated is False


def test_playlist_end_asks_for_one_more_to_see_truncation():
    tool = FakeYtDlp()
    YtDlpLister(runner=tool).list_source(payload(max_items=50))
    assert tool.calls[0][tool.calls[0].index("--playlist-end") + 1] == "51"


@pytest.mark.parametrize(
    "stderr",
    [
        "ERROR: [youtube:tab] PLx: The playlist does not exist.",
        "ERROR: [youtube:tab] @nobody: This channel does not exist.",
        "ERROR: [youtube:tab] PLx: This playlist is private",
        "ERROR: [youtube:tab] x: HTTP Error 404: Not Found",
    ],
)
def test_a_missing_or_private_list_is_list_not_found(stderr):
    with pytest.raises(PipelineError) as err:
        YtDlpLister(runner=FakeYtDlp(code=1, stderr=stderr)).list_source(payload())
    assert err.value.code == "list_not_found" and err.value.retryable is False


def test_a_limit_while_listing_is_youtube_limited():
    tool = FakeYtDlp(code=1, stderr="ERROR: HTTP Error 429: Too Many Requests")
    with pytest.raises(PipelineError) as err:
        YtDlpLister(runner=tool).list_source(payload())
    assert err.value.code == "youtube_limited" and err.value.retryable is True


def test_other_errors_are_retryable_and_not_json_is_retryable():
    with pytest.raises(PipelineError) as err:
        YtDlpLister(runner=FakeYtDlp(code=1, stderr="ERROR: timed out")).list_source(payload())
    assert err.value.retryable is True and err.value.code is None

    class NotJson(FakeYtDlp):
        def __call__(self, args, timeout):
            return subprocess.CompletedProcess(args, 0, "<html>", "")

    with pytest.raises(PipelineError) as err:
        YtDlpLister(runner=NotJson()).list_source(payload())
    assert err.value.retryable is True
