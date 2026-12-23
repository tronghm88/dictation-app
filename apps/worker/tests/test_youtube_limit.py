"""006 T058: the YouTube limit detection table (research R6, texts verified in T002)."""

from __future__ import annotations

import pytest
from test_download import VIDEO, FakeTools

from worker.pipeline.download import YtDlpDownloader
from worker.pipeline.errors import PipelineError
from worker.pipeline.youtube_limit import is_youtube_limited


@pytest.mark.parametrize(
    "text",
    [
        "ERROR: [youtube] abc: Unable to download webpage: HTTP Error 429: Too Many Requests",
        "ERROR: unable to download video data: HTTP ERROR 429: too many requests",
        "ERROR: [youtube] abc: Sign in to confirm you're not a bot. Use --cookies-from-browser",
        "ERROR: [youtube] abc: Sign in to confirm you\u2019re not a bot. This helps protect our community",
        "ERROR: [youtube] abc: This content isn't available, try again later. "
        "Your account has been rate-limited by YouTube for up to an hour.",
        "ERROR: [youtube] abc: YouTube is requiring a captcha challenge before playback",
    ],
)
def test_limit_texts_are_detected(text):
    assert is_youtube_limited(text)


@pytest.mark.parametrize(
    "text",
    [
        "",
        None,
        "ERROR: [youtube] abc: Video unavailable",
        "ERROR: [youtube] abc: Private video. Sign in if you've been granted access",
        "ERROR: [youtube] abc: Sign in to confirm your age",
        "ERROR: HTTP Error 403: Forbidden",
        "ERROR: HTTP Error 4290",
        "ERROR: This content isn't available.",
    ],
)
def test_similar_texts_are_not_detected(text):
    assert not is_youtube_limited(text)


@pytest.mark.parametrize("step", ["meta", "download"])
def test_the_downloader_gives_youtube_limited_retryable(tmp_path, step):
    tools = FakeTools(fail={step: (1, "ERROR: [youtube] x: HTTP Error 429: Too Many Requests")})
    with pytest.raises(PipelineError) as err:
        YtDlpDownloader(runner=tools).download(VIDEO, tmp_path)
    assert err.value.code == "youtube_limited"
    assert err.value.retryable is True
