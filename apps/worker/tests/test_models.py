import subprocess
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

from worker.models.ingest import JobEnvelope, JobFail, JobsNextRequest, TranscribeResult

WORKER_DIR = Path(__file__).resolve().parent.parent


def sample_result() -> dict:
    return {
        "pipelineVersion": "1.0.0",
        "title": "A short talk",
        "durationS": 3.5,
        "words": [
            {"w": "Hello", "start": 0.0, "end": 0.4, "score": 0.98},
            {"w": "world", "start": 0.5, "end": 0.9, "score": 0.91, "interpolated": True},
        ],
        "segments": [
            {
                "idx": 0,
                "start": 0.0,
                "end": 0.9,
                "text": "Hello world",
                "translationVi": None,
                "wordFrom": 0,
                "wordTo": 1,
                "speechRate": 2.2,
                "lowConfidenceWordIdx": [1],
                "properNouns": [],
            }
        ],
        "vocabItems": [
            {
                "segmentIdx": 0,
                "type": "word",
                "text": "world",
                "lemma": "world",
                "wordFrom": 1,
                "wordTo": 1,
                "pos": "NOUN",
                "meaningEn": "the earth",
                "meaningVi": "thế giới",
                "cefr": "A1",
            }
        ],
    }


def test_sample_transcribe_result_validates_and_round_trips():
    data = sample_result()
    model = TranscribeResult.model_validate(data)
    assert model.segments[0].translationVi is None
    dumped = model.model_dump(mode="json", exclude_unset=True)
    assert dumped == data


def test_unknown_field_is_rejected():
    data = sample_result()
    data["unexpected"] = 1
    with pytest.raises(ValidationError):
        TranscribeResult.model_validate(data)


def test_unknown_nested_field_is_rejected():
    data = sample_result()
    data["segments"][0]["extra"] = "x"
    with pytest.raises(ValidationError):
        TranscribeResult.model_validate(data)


def test_constraints_are_enforced():
    data = sample_result()
    data["segments"] = []
    with pytest.raises(ValidationError):
        TranscribeResult.model_validate(data)
    with pytest.raises(ValidationError):
        JobFail.model_validate({"error": "", "retryable": True})
    with pytest.raises(ValidationError):
        JobsNextRequest.model_validate({"types": ["report"]})


def test_job_envelope_parses():
    env = JobEnvelope.model_validate(
        {
            "jobId": "0b6f3c1e-9a7d-4b8e-8f00-2b7c1d9e4a11",
            "type": "transcribe",
            "attempt": 1,
            "payload": {"youtubeId": "abc"},
        }
    )
    assert env.payload["youtubeId"] == "abc"


def test_generated_models_are_up_to_date():
    result = subprocess.run(
        [sys.executable, str(WORKER_DIR / "scripts" / "gen_models.py"), "--check"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr


# ---- 006 T011: listing result, categories and the fail answer ------------------------------


def test_list_youtube_source_result_validates_and_rejects_bad_items():
    from worker.models.ingest import ListYoutubeSourceResult

    item = {
        "youtubeId": "dQw4w9WgXcQ",
        "title": "A",
        "durationS": 213,
        "liveStatus": None,
        "availability": "public",
    }
    ok = ListYoutubeSourceResult.model_validate({"title": "List", "truncated": False, "items": [item]})
    assert ok.items[0].youtubeId == "dQw4w9WgXcQ"
    for bad in ({**item, "youtubeId": "short"}, {**item, "durationS": 90000}, {**item, "extra": 1}):
        with pytest.raises(ValidationError):
            ListYoutubeSourceResult.model_validate({"title": None, "truncated": False, "items": [bad]})


def test_library_categories_and_fail_answer_parse():
    from worker.models.ingest import JobFailResponse, LibraryCategoriesResponse

    cats = LibraryCategoriesResponse.model_validate(
        {
            "items": [
                {
                    "id": "0193a4c2-0000-7000-8000-000000000001",
                    "name": "Travel",
                    "position": 1,
                    "lessonCount": 0,
                }
            ]
        }
    )
    assert cats.items[0].name == "Travel"
    assert (
        JobFailResponse.model_validate({"cooldownUntil": "2026-12-24T09:12:00Z"}).cooldownUntil.year == 2026
    )
