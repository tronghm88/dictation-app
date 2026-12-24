"""002 T064: the `transcribe_audio` job (a learner's upload) in `Runner`, with fakes.

download from `audioUrl` → ffprobe length check → ASR WAV → language check → lesson pipeline →
playback M4A → `audio-upload-url` → upload → `POST result` with `audioKey` and `durationS`.
"""

from __future__ import annotations

import logging
import uuid
from pathlib import Path

import pytest
from quiz_fakes import SETTINGS as QUIZ_SETTINGS
from test_importer import SILENT, ContentAligner, FakeConverter, LanguageTranscriber, NoDownloader
from test_run_once import FakeAnalyzer, FakeLlm, FakeNer

from worker.api_client import ApiError, StorageFull, StorageUnavailable, UploadTarget
from worker.config import WorkerConfig
from worker.lesson import PipelineSteps
from worker.models.ingest import JobEnvelope
from worker.pipeline.errors import PipelineError
from worker.runner import Runner

AUDIO_URL = "https://store.test/lessons/uploads/u1/abc?X-Amz-Credential=c&X-Amz-Signature=get-secret"
PUT_URL = "https://store.test/lessons/audio/k.m4a?X-Amz-Signature=put-secret"
KEY = "audio/0b6f3c1e-9a7d-4b8e-8f00-2b7c1d9e4a11.m4a"
SECRETS = ("store.test", "get-secret", "put-secret")


def audio_job(**payload_changes) -> dict:
    payload = {
        "audioUrl": AUDIO_URL,
        "sha256": "a" * 64,
        "title": "My upload",
        "config": {"segmentation": {"maxWords": 30}, "asr": {}},
        "limits": {"maxDurationS": 1800},
        "levelEstimate": {"enabled": False, "runs": 1, "maxWords": 6000},
    }
    payload.update(payload_changes)
    return {"jobId": str(uuid.uuid4()), "type": "transcribe_audio", "attempt": 1, "payload": payload}


class Events(list):
    pass


class AudioClient:
    def __init__(self, events: Events, job: dict, content: bytes = b"uploaded audio") -> None:
        self.events = events
        self.jobs = [job]
        self.content = content
        self.download_error: Exception | None = None
        self.upload_error: Exception | None = None
        self.results: list = []
        self.fails: list[tuple[str, bool, str | None]] = []
        self.downloaded_to: list[Path] = []

    def next_job(self, types):
        assert "transcribe_audio" in types
        return JobEnvelope.model_validate(self.jobs.pop(0)) if self.jobs else None

    def post_stage(self, job_id, stage):
        self.events.append(f"stage:{stage}")

    def download_file(self, url, dest):
        self.events.append("download")
        assert url == AUDIO_URL  # the raw string from the payload
        if self.download_error:
            raise self.download_error
        dest.write_bytes(self.content)
        self.downloaded_to.append(dest)
        return dest

    def audio_job_upload_url(self, job_id):
        self.events.append("upload_url")
        return UploadTarget(url=PUT_URL, headers={"Content-Type": "audio/mp4"}, key=KEY)

    def upload_file(self, url, headers, path):
        self.events.append("upload")
        assert (url, dict(headers)) == (PUT_URL, {"Content-Type": "audio/mp4"})
        assert path.read_bytes().startswith(b"m4a:")
        if self.upload_error:
            raise self.upload_error

    def post_result(self, job_id, result):
        self.events.append("result")
        self.results.append(result)

    def post_fail(self, job_id, error, retryable, code=None):
        self.events.append("fail")
        self.fails.append((error, retryable, code))


class EventConverter(FakeConverter):
    def __init__(self, events: Events, **kwargs) -> None:
        super().__init__(**kwargs)
        self.events = events

    def probe_duration(self, source):
        self.events.append("probe")
        return super().probe_duration(source)

    def to_asr_wav(self, source, work_dir):
        self.events.append("asr_wav")
        return super().to_asr_wav(source, work_dir)

    def to_playback_m4a(self, source, work_dir):
        self.events.append("m4a")
        return super().to_playback_m4a(source, work_dir)


class CountingTranscriber(LanguageTranscriber):
    def __init__(self, events: Events) -> None:
        super().__init__()
        self.events = events

    def transcribe(self, audio_path):
        self.events.append("transcribe")
        return super().transcribe(audio_path)


class Harness:
    def __init__(
        self,
        tmp_path: Path,
        job: dict | None = None,
        *,
        content: bytes = b"uploaded audio",
        durations: dict[str, float] | None = None,
        unreadable: tuple[str, ...] = (),
        **config,
    ) -> None:
        self.tmp_path = tmp_path
        self.events = Events()
        self.client = AudioClient(self.events, job or audio_job(), content)
        self.converter = EventConverter(self.events, durations=durations, unreadable=unreadable)
        self.steps = PipelineSteps(
            downloader=NoDownloader(),
            transcriber=CountingTranscriber(self.events),
            aligner=ContentAligner(),
            ner=FakeNer(),
            llm=FakeLlm(),
            analyzer=FakeAnalyzer(),
            zipf=lambda word: 2.0,
            converter=self.converter,
        )
        self.config = WorkerConfig.model_validate({"dailyVideoLimit": 5, **config})

    def run(self):
        return Runner(
            self.client,
            self.steps,
            self.config,
            state_dir=self.tmp_path / "state",
            audio_root=self.tmp_path / "audio",
            sleep=lambda s: None,
            delay=True,
        ).run_once()

    def work_left(self) -> list[Path]:
        root = self.tmp_path / "audio"
        return list(root.rglob("*")) if root.exists() else []


def assert_no_secret_in_logs(caplog):
    text = "\n".join(r.getMessage() for r in caplog.records)
    for secret in SECRETS:
        assert secret not in text


def test_success_runs_every_stage_in_order_and_posts_audio_fields(tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    h = Harness(tmp_path)
    h.run()
    assert h.events == [
        "stage:downloading",
        "download",
        "stage:checking",
        "probe",
        "asr_wav",
        "stage:transcribing",
        "transcribe",
        "stage:aligning",
        "stage:splitting",
        "stage:translating",
        "stage:vocabulary",
        "stage:uploading_audio",
        "m4a",
        "upload_url",
        "upload",
        "result",
    ]
    (result,) = h.client.results
    body = result.model_dump(mode="json", exclude_unset=True)
    assert body["audioKey"] == KEY
    assert body["durationS"] == pytest.approx(192.0)
    assert body["title"] == "My upload"
    assert [s["text"] for s in body["segments"]] == ["Hello there.", "I am twenty years old."]
    assert h.client.downloaded_to[0].parent.parent == tmp_path / "audio"  # inside the work folder
    assert h.work_left() == []
    assert_no_secret_in_logs(caplog)


def test_too_long_fails_with_too_long_and_no_transcription(tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    h = Harness(tmp_path, durations={"original": 1801.0})
    h.run()
    assert h.client.results == []
    (error, retryable, code) = h.client.fails[0]
    assert (retryable, code) == (False, "too_long")
    assert "max 30 min" in error
    assert "transcribe" not in h.events and "asr_wav" not in h.events and "upload" not in h.events
    assert h.work_left() == []
    assert_no_secret_in_logs(caplog)


def test_ffprobe_error_fails_with_not_audio(tmp_path):
    h = Harness(tmp_path, unreadable=("original",))
    h.run()
    (_, retryable, code) = h.client.fails[0]
    assert (retryable, code) == (False, "not_audio")
    assert "transcribe" not in h.events
    assert h.work_left() == []


def test_no_speech_fails_with_no_speech(tmp_path):
    h = Harness(tmp_path, content=b"quiet " + SILENT)
    h.run()
    assert h.client.fails[0][1:] == (False, "no_speech")
    assert "upload" not in h.events
    assert h.work_left() == []


def test_not_english_fails_with_not_english(tmp_path):
    from test_importer import FRENCH

    h = Harness(tmp_path, content=b"bonjour " + FRENCH)
    h.run()
    assert h.client.fails[0][1:] == (False, "not_english")
    assert "transcribe" not in h.events


@pytest.mark.parametrize(
    "error",
    [StorageUnavailable("cannot reach the audio store: ConnectError"), ApiError("refused (403)", 403)],
)
def test_download_failure_is_retryable_with_download_failed(tmp_path, caplog, error):
    caplog.set_level(logging.DEBUG)
    h = Harness(tmp_path)
    h.client.download_error = error
    h.run()
    (message, retryable, code) = h.client.fails[0]
    assert (retryable, code) == (True, "download_failed")
    assert all(secret not in message for secret in SECRETS)
    assert h.work_left() == []
    assert_no_secret_in_logs(caplog)


@pytest.mark.parametrize("error", [StorageFull("full", 413), StorageUnavailable("down")])
def test_upload_failure_fails_the_job_retryable_and_posts_no_result(tmp_path, error):
    h = Harness(tmp_path)
    h.client.upload_error = error
    h.run()
    assert h.client.results == []
    assert h.client.fails[0][1] is True
    assert h.work_left() == []


def test_invalid_payload_fails_without_the_url_in_the_message(tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    h = Harness(tmp_path, audio_job(limits={}))  # limits.maxDurationS missing
    h.run()
    (message, retryable, _) = h.client.fails[0]
    assert retryable is False
    assert all(secret not in message for secret in SECRETS)
    assert "download" not in h.events
    assert_no_secret_in_logs(caplog)


def test_no_random_delay_for_audio_jobs(tmp_path):
    sleeps: list[float] = []
    h = Harness(tmp_path, randomDelayMaxS=600)
    Runner(
        h.client,
        h.steps,
        h.config,
        state_dir=tmp_path / "state",
        audio_root=tmp_path / "audio",
        sleep=sleeps.append,
    ).run_once()
    assert sleeps == []
    assert len(h.client.results) == 1


def test_unexpected_error_deletes_the_work_folder(tmp_path):
    h = Harness(tmp_path)

    def broken(source, work_dir):
        raise RuntimeError("encoder crashed")

    h.converter.to_playback_m4a = broken
    h.run()
    assert h.client.fails[0][1] is True
    assert h.work_left() == []


def test_pipeline_error_from_the_converter_is_mapped(tmp_path):
    h = Harness(tmp_path)

    def broken(source, work_dir):
        raise PipelineError("ffmpeg (asr wav) failed: bad", retryable=False)

    h.converter.to_asr_wav = broken
    h.run()
    assert h.client.fails[0] == ("ffmpeg (asr wav) failed: bad", False, None)


# ---- listening quiz (spec 007, T021) --------------------------------------------------------


def test_the_quiz_settings_of_an_upload_add_the_quiz_to_the_result(tmp_path):
    h = Harness(tmp_path, audio_job(quiz={**QUIZ_SETTINGS, "minDurationS": 0}))
    h.run()
    assert h.client.fails == []
    assert h.client.results[0].quiz.questions
    assert h.events.index("stage:writing_quiz") < h.events.index("stage:uploading_audio")


@pytest.mark.parametrize("quiz", [{"enabled": True}, "on", None])
def test_invalid_quiz_settings_do_not_fail_an_upload(tmp_path, quiz):
    h = Harness(tmp_path, audio_job(quiz=quiz))
    h.run()
    assert h.client.fails == []
    assert "quiz" not in h.client.results[0].model_dump(exclude_unset=True)
