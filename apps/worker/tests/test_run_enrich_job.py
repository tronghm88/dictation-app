"""005 T041: the `enrich_sentences` job (research R7, contracts/ingest-api-delta.md) in `Runner`.

The payload has `[{segmentId, text}]` of edited sentences; the worker runs the existing
translation and vocabulary steps on those texts only and posts
`{ sentences: [{ segmentId, translationVi, vocab }] }`. Nothing is downloaded; transcript text is
never logged (Principle I).
"""

from __future__ import annotations

import logging
import uuid

import pytest
from test_run_once import FakeClient, Harness

from worker.models.ingest import EnrichSentencesResult
from worker.runner import JOB_TYPES

SEG_A = "0b6f3c1e-9a7d-4b8e-8f00-2b7c1d9e4a11"
SEG_B = "7d1e2f3a-4b5c-4d6e-8f70-8192a3b4c5d6"
TEXT_A = "Hello there."
TEXT_B = "I am 20 years old."


class EnrichClient(FakeClient):
    def __init__(self, *args, **kwargs) -> None:
        super().__init__(*args, **kwargs)
        self.enrich_results: list[tuple[str, EnrichSentencesResult]] = []

    def post_enrich_result(self, job_id, result):
        if self.result_error:
            raise self.result_error
        self.enrich_results.append((job_id, result))


def enrich_job(payload: dict | None = None) -> dict:
    if payload is None:
        payload = {
            "sentences": [
                {"segmentId": SEG_A, "text": TEXT_A},
                {"segmentId": SEG_B, "text": TEXT_B},
            ]
        }
    return {"jobId": str(uuid.uuid4()), "type": "enrich_sentences", "attempt": 1, "payload": payload}


def harness(tmp_path, job: dict, **errors) -> Harness:
    h = Harness(tmp_path, jobs=[], **errors)
    h.client = EnrichClient([job], errors.get("result_error"))
    return h


def body(result: EnrichSentencesResult) -> dict:
    return result.model_dump(mode="json", exclude_unset=True)


def test_enrich_sentences_is_a_claimed_job_type():
    assert "enrich_sentences" in JOB_TYPES


def test_enrich_job_posts_translations_and_vocabulary_per_sentence(tmp_path):
    h = harness(tmp_path, enrich_job())
    summary = h.runner().run_once()
    assert summary.processed == 1
    assert h.client.fails == [] and h.client.results == [] and h.client.level_results == []
    assert h.tracker.audio_paths == []  # nothing downloaded
    (job_id, result) = h.client.enrich_results[0]
    assert isinstance(result, EnrichSentencesResult)
    assert body(result) == {
        "sentences": [
            {"segmentId": SEG_A, "translationVi": "dịch", "vocab": []},
            {
                "segmentId": SEG_B,
                "translationVi": "dịch",
                "vocab": [
                    {
                        "type": "collocation",
                        "text": "years old",
                        "lemma": "years old",
                        # positions of the whitespace words of this sentence's own text
                        "wordFrom": 3,
                        "wordTo": 4,
                        "pos": "ADJ",
                        "meaningEn": "of a given age",
                        "meaningVi": "tuổi",
                        "cefr": "A1",
                    }
                ],
            },
        ]
    }
    assert [stage for _, stage in h.client.stages] == ["translating", "vocabulary"]
    assert h.audio_left() == []


def test_a_failed_translation_gives_null_translations_and_the_result_is_still_posted(tmp_path):
    h = harness(tmp_path, enrich_job(), llm_error=RuntimeError("metal out of memory"))
    h.runner().run_once()
    assert h.client.fails == []
    sentences = body(h.client.enrich_results[0][1])["sentences"]
    assert [s["segmentId"] for s in sentences] == [SEG_A, SEG_B]
    assert all(s["translationVi"] is None and s["vocab"] == [] for s in sentences)


@pytest.mark.parametrize(
    "payload",
    [
        {"sentences": []},
        {"sentences": [{"segmentId": "not-a-uuid", "text": TEXT_A}]},
        {"sentences": [{"segmentId": SEG_A, "text": ""}]},
        {"texts": [TEXT_A]},
    ],
)
def test_enrich_job_with_an_invalid_payload_fails_without_retry(tmp_path, payload):
    h = harness(tmp_path, enrich_job(payload))
    h.runner().run_once()
    assert h.client.enrich_results == []
    assert len(h.client.fails) == 1
    (_, error, retryable) = h.client.fails[0]
    assert error == "invalid enrich_sentences job payload"
    assert retryable is False


def test_enrich_job_logs_no_sentence_text(tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    h = harness(tmp_path, enrich_job())
    h.runner().run_once()
    assert h.client.enrich_results
    for text in (TEXT_A, TEXT_B, "years old", "dịch"):
        assert text not in caplog.text
