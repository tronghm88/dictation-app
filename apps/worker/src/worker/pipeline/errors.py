"""Pipeline errors that map to `POST /ingest/jobs/{id}/fail` (contracts/ingest-api.md)."""

from __future__ import annotations


class PipelineError(Exception):
    """A job step failed. `retryable=False` marks the job `failed` at once (for example a
    private or non-embeddable video); `retryable=True` lets the api queue it again."""

    def __init__(self, message: str, *, retryable: bool) -> None:
        super().__init__(message)
        self.retryable = retryable
