"""Pipeline errors that map to `POST /ingest/jobs/{id}/fail` (contracts/ingest-api.md)."""

from __future__ import annotations

from typing import Literal

# `POST /ingest/jobs/{id}/fail` codes (spec 004 contracts/ingest-api-delta.md). The first four
# are final: the api does not retry the job and gives the learner's quota use back.
FailCode = Literal["too_long", "not_audio", "no_speech", "not_english", "download_failed", "other"]


class PipelineError(Exception):
    """A job step failed. `retryable=False` marks the job `failed` at once (for example a
    private or non-embeddable video); `retryable=True` lets the api queue it again. `code` is
    the machine-readable reason sent with `fail`, when one applies."""

    def __init__(self, message: str, *, retryable: bool, code: FailCode | None = None) -> None:
        super().__init__(message)
        self.retryable = retryable
        self.code = code
