import json
import logging

import httpx
import pytest
import respx
from quiz_fakes import SETTINGS as QUIZ_SETTINGS

from worker.api_client import (
    ApiClient,
    ApiError,
    ApiUnavailable,
    Conflict,
    DailyCapReached,
    DeviceCodeExpired,
    Forbidden,
    InMemoryTokenStore,
    NotRegistered,
    StorageFull,
    StorageUnavailable,
    StoredLesson,
    Unauthorized,
    ValidationRejected,
)
from worker.cli import main
from worker.models.ingest import AudioLessonIn, CreateQuizResult, JobEnvelope, TranscribeResult

BASE = "http://api.test"
TOKEN = "secret-device-token"
JOB_ID = "0b6f3c1e-9a7d-4b8e-8f00-2b7c1d9e4a11"


class FakeSleep:
    def __init__(self) -> None:
        self.calls: list[float] = []

    def __call__(self, seconds: float) -> None:
        self.calls.append(seconds)


def make_client(token: str | None = TOKEN, **kwargs) -> tuple[ApiClient, FakeSleep]:
    sleep = FakeSleep()
    store = InMemoryTokenStore(token)
    return ApiClient(BASE, store, sleep=sleep, **kwargs), sleep


def transcribe_result() -> dict:
    return {
        "pipelineVersion": "1.0.0",
        "title": None,
        "durationS": 1.0,
        "words": [{"w": "Hi", "start": 0.0, "end": 0.3, "score": 0.9}],
        "segments": [
            {
                "idx": 0,
                "start": 0.0,
                "end": 0.3,
                "text": "Hi",
                "translationVi": None,
                "wordFrom": 0,
                "wordTo": 0,
                "speechRate": 3.0,
            }
        ],
        "vocabItems": [],
    }


# ---- headers and job calls -------------------------------------------------------------


@respx.mock
def test_sends_bearer_token_and_contract_header():
    route = respx.post(f"{BASE}/api/ingest/jobs/next").mock(return_value=httpx.Response(204))
    client, _ = make_client()
    client.next_job(["transcribe"])
    request = route.calls.last.request
    assert request.headers["Authorization"] == f"Bearer {TOKEN}"
    assert request.headers["X-Ingest-Contract"] == "1"
    assert json.loads(request.content) == {"types": ["transcribe"]}


@respx.mock
def test_next_job_204_returns_none():
    respx.post(f"{BASE}/api/ingest/jobs/next").mock(return_value=httpx.Response(204))
    client, _ = make_client()
    assert client.next_job(["transcribe"]) is None


@respx.mock
def test_next_job_200_returns_envelope():
    body = {"jobId": JOB_ID, "type": "transcribe", "attempt": 1, "payload": {"youtubeId": "abc"}}
    respx.post(f"{BASE}/api/ingest/jobs/next").mock(return_value=httpx.Response(200, json=body))
    client, _ = make_client()
    job = client.next_job(["transcribe"])
    assert isinstance(job, JobEnvelope)
    assert str(job.jobId) == JOB_ID


@respx.mock
def test_retries_on_503_then_succeeds():
    route = respx.post(f"{BASE}/api/ingest/jobs/next").mock(
        side_effect=[httpx.Response(503), httpx.Response(503), httpx.Response(204)]
    )
    client, sleep = make_client(max_retries=3, backoff_base=0.1)
    assert client.next_job(["transcribe"]) is None
    assert route.call_count == 3
    assert sleep.calls == [0.1, 0.2]


@respx.mock
def test_retries_on_429_and_network_error():
    route = respx.post(f"{BASE}/api/ingest/jobs/next").mock(
        side_effect=[httpx.ConnectError("down"), httpx.Response(429), httpx.Response(204)]
    )
    client, sleep = make_client(max_retries=3, backoff_base=0.1)
    assert client.next_job(["transcribe"]) is None
    assert route.call_count == 3
    assert len(sleep.calls) == 2


@respx.mock
def test_gives_up_after_max_retries():
    route = respx.post(f"{BASE}/api/ingest/jobs/next").mock(return_value=httpx.Response(500))
    client, _ = make_client(max_retries=2, backoff_base=0.1)
    with pytest.raises(ApiUnavailable):
        client.next_job(["transcribe"])
    assert route.call_count == 3


@respx.mock
def test_network_error_after_max_retries_raises_api_unavailable():
    respx.post(f"{BASE}/api/ingest/jobs/next").mock(side_effect=httpx.ConnectError("down"))
    client, _ = make_client(max_retries=1, backoff_base=0.1)
    with pytest.raises(ApiUnavailable):
        client.next_job(["transcribe"])


@respx.mock
def test_no_retry_on_422():
    problem = {"type": "about:blank", "title": "Unprocessable", "status": 422, "detail": "bad words"}
    route = respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/result").mock(
        return_value=httpx.Response(422, json=problem)
    )
    client, sleep = make_client()
    with pytest.raises(ValidationRejected) as exc:
        client.post_result(JOB_ID, transcribe_result())
    assert route.call_count == 1
    assert sleep.calls == []
    assert exc.value.status == 422
    assert exc.value.problem["detail"] == "bad words"


@respx.mock
def test_401_raises_unauthorized():
    route = respx.post(f"{BASE}/api/ingest/jobs/next").mock(return_value=httpx.Response(401))
    client, _ = make_client()
    with pytest.raises(Unauthorized):
        client.next_job(["transcribe"])
    assert route.call_count == 1


@respx.mock
def test_409_raises_conflict():
    respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/fail").mock(return_value=httpx.Response(409))
    client, _ = make_client()
    with pytest.raises(Conflict):
        client.post_fail(JOB_ID, "boom", retryable=True)


@respx.mock
def test_post_result_sends_validated_body():
    route = respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/result").mock(return_value=httpx.Response(204))
    client, _ = make_client()
    client.post_result(JOB_ID, TranscribeResult.model_validate(transcribe_result()))
    assert json.loads(route.calls.last.request.content) == transcribe_result()


@respx.mock
def test_post_level_result_sends_only_the_level_estimate():
    estimate = {
        "level": "B1",
        "confidence": "low",
        "reasons": ["Lý do."],
        "hardWords": [],
        "metrics": {"wpm": 120.0, "meanWords": 8.5, "unclearShare": 0.1, "words": 900},
        "promptVersion": "level-v1",
        "model": "m",
    }
    route = respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/result").mock(return_value=httpx.Response(204))
    client, _ = make_client()
    client.post_level_result(JOB_ID, {"levelEstimate": estimate})
    assert json.loads(route.calls.last.request.content) == {"levelEstimate": estimate}


@respx.mock
def test_post_enrich_result_sends_the_sentences_to_the_result_endpoint():
    result = {
        "sentences": [
            {"segmentId": "0b6f3c1e-9a7d-4b8e-8f00-2b7c1d9e4a11", "translationVi": None, "vocab": []},
        ]
    }
    route = respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/result").mock(return_value=httpx.Response(204))
    client, _ = make_client()
    client.post_enrich_result(JOB_ID, result)
    assert json.loads(route.calls.last.request.content) == result


@respx.mock
def test_post_fail_sends_body():
    route = respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/fail").mock(return_value=httpx.Response(204))
    client, _ = make_client()
    client.post_fail(JOB_ID, "video is private", retryable=False)
    assert json.loads(route.calls.last.request.content) == {"error": "video is private", "retryable": False}


def test_post_fail_truncates_long_error():
    client, _ = make_client()
    with respx.mock:
        route = respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/fail").mock(return_value=httpx.Response(204))
        client.post_fail(JOB_ID, "x" * 5000, retryable=True)
    assert len(json.loads(route.calls.last.request.content)["error"]) == 2000


def test_job_call_without_token_raises_not_registered():
    client, _ = make_client(token=None)
    with pytest.raises(NotRegistered):
        client.next_job(["transcribe"])


def test_token_not_in_repr():
    client, _ = make_client()
    assert TOKEN not in repr(client)
    assert TOKEN not in repr(client.token_store)


# ---- device flow ------------------------------------------------------------------------


@respx.mock
def test_device_start_has_no_bearer_but_contract_header():
    body = {
        "deviceCode": "dc-1",
        "userCode": "ABCD-EFGH",
        "verificationUrl": "http://web.test/settings/workers",
        "expiresIn": 600,
        "interval": 5,
    }
    route = respx.post(f"{BASE}/api/auth/device/start").mock(return_value=httpx.Response(200, json=body))
    client, _ = make_client(token=None)
    start = client.device_start("Mac mini")
    assert start.userCode == "ABCD-EFGH"
    request = route.calls.last.request
    assert "Authorization" not in request.headers
    assert request.headers["X-Ingest-Contract"] == "1"
    assert json.loads(request.content) == {"deviceName": "Mac mini"}


@respx.mock
def test_device_poll_428_428_200():
    route = respx.post(f"{BASE}/api/auth/device/token").mock(
        side_effect=[
            httpx.Response(428, json={"title": "authorization_pending"}),
            httpx.Response(428, json={"title": "authorization_pending"}),
            httpx.Response(200, json={"deviceToken": "new-token"}),
        ]
    )
    client, sleep = make_client(token=None)
    token = client.device_poll_token("dc-1", interval=5, expires_in=600)
    assert token == "new-token"
    assert route.call_count == 3
    assert sleep.calls == [5, 5]
    assert json.loads(route.calls.last.request.content) == {"deviceCode": "dc-1"}


@respx.mock
def test_device_poll_410_raises_expired():
    respx.post(f"{BASE}/api/auth/device/token").mock(return_value=httpx.Response(410))
    client, _ = make_client(token=None)
    with pytest.raises(DeviceCodeExpired):
        client.device_poll_token("dc-1", interval=5, expires_in=600)


@respx.mock
def test_device_poll_stops_after_expires_in():
    respx.post(f"{BASE}/api/auth/device/token").mock(return_value=httpx.Response(428))
    client, sleep = make_client(token=None)
    with pytest.raises(DeviceCodeExpired):
        client.device_poll_token("dc-1", interval=5, expires_in=12)
    # fake clock advances with fake sleep: polls at t=0, 5, 10, then t=15 > 12 stops
    assert sleep.calls == [5, 5, 5]


# ---- CLI register -----------------------------------------------------------------------


@respx.mock
def test_register_command_end_to_end(capsys, tmp_path):
    respx.post(f"{BASE}/api/auth/device/start").mock(
        return_value=httpx.Response(
            200,
            json={
                "deviceCode": "dc-1",
                "userCode": "ABCD-EFGH",
                "verificationUrl": "http://web.test/settings/workers",
                "expiresIn": 600,
                "interval": 1,
            },
        )
    )
    respx.post(f"{BASE}/api/auth/device/token").mock(
        side_effect=[httpx.Response(428), httpx.Response(200, json={"deviceToken": "new-token"})]
    )
    store = InMemoryTokenStore()
    code = main(
        ["register", "--api", BASE + "/", "--name", "Mac mini"],
        token_store=store,
        sleep=FakeSleep(),
        config_dir=tmp_path,
    )
    out = capsys.readouterr().out
    assert code == 0
    assert store.get() == "new-token"
    assert "ABCD-EFGH" in out
    assert "http://web.test/settings/workers" in out
    assert "new-token" not in out
    # only the non-secret api url is saved to the config file
    saved = (tmp_path / "config.json").read_text()
    assert json.loads(saved) == {"apiUrl": BASE}
    assert "new-token" not in saved


@respx.mock
def test_register_command_expired_code(capsys, tmp_path):
    respx.post(f"{BASE}/api/auth/device/start").mock(
        return_value=httpx.Response(
            200,
            json={
                "deviceCode": "dc-1",
                "userCode": "ABCD-EFGH",
                "verificationUrl": "http://web.test/settings/workers",
                "expiresIn": 600,
                "interval": 1,
            },
        )
    )
    respx.post(f"{BASE}/api/auth/device/token").mock(return_value=httpx.Response(410))
    store = InMemoryTokenStore()
    code = main(
        ["register", "--api", BASE, "--name", "Mac mini"],
        token_store=store,
        sleep=FakeSleep(),
        config_dir=tmp_path,
    )
    assert code == 1
    assert store.get() is None
    assert "expired" in capsys.readouterr().err.lower()


# ---- 004 US2: cap header, stage, fail code (T038) ---------------------------------------


@respx.mock
def test_next_job_204_with_cap_header_raises_daily_cap_reached():
    respx.post(f"{BASE}/api/ingest/jobs/next").mock(
        return_value=httpx.Response(204, headers={"X-Daily-Cap-Reached": "1"})
    )
    client, _ = make_client()
    with pytest.raises(DailyCapReached):
        client.next_job(["transcribe", "transcribe_audio"])


@respx.mock
def test_post_fail_sends_code_when_given():
    route = respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/fail").mock(return_value=httpx.Response(204))
    client, _ = make_client()
    client.post_fail(JOB_ID, "too long (45 min, max 30 min)", retryable=False, code="too_long")
    assert json.loads(route.calls.last.request.content) == {
        "error": "too long (45 min, max 30 min)",
        "retryable": False,
        "code": "too_long",
    }


@respx.mock
def test_post_stage_sends_the_stage():
    route = respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/stage").mock(return_value=httpx.Response(204))
    client, _ = make_client()
    client.post_stage(JOB_ID, "downloading")
    assert json.loads(route.calls.last.request.content) == {"stage": "downloading"}
    assert route.calls.last.request.headers["Authorization"] == f"Bearer {TOKEN}"


@respx.mock
def test_post_stage_retries_once_only():
    route = respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/stage").mock(return_value=httpx.Response(503))
    client, sleep = make_client()
    with pytest.raises(ApiUnavailable):
        client.post_stage(JOB_ID, "transcribing")
    assert route.call_count == 2 and len(sleep.calls) == 1


def test_post_stage_rejects_an_unknown_stage():
    client, _ = make_client()
    with pytest.raises(ValueError):
        client.post_stage(JOB_ID, "dancing")


# ---- 002 US1: audio lesson calls (T027) -------------------------------------------------

SHA = "a" * 64
SHA2 = "b" * 64
KEY = "audio/0b6f3c1e-9a7d-4b8e-8f00-2b7c1d9e4a11.m4a"
SIGNATURE = "X-Amz-Signature=deadbeefcafe"
STORE_URL = f"https://store.test/storage/v1/s3/lessons/{KEY}?X-Amz-Credential=abc&{SIGNATURE}"
VIDEO_ID = "5d1c2b3a-0000-4000-8000-000000000001"


def lookup_body(imported: list[str] | None = None) -> dict:
    return {
        "imported": [{"sha256": s, "videoId": VIDEO_ID, "title": "Episode 1"} for s in imported or []],
        "config": {
            "segmentation": {"pauseS": 0.6, "maxWords": 30, "maxSeconds": 15},
            "asr": {"lowConfidenceScore": 0.5},
            "audio": {"maxBytes": 52428800},
        },
        "limits": {"maxDurationS": 5400},
    }


def upload_url_body() -> dict:
    return {
        "url": STORE_URL,
        "method": "PUT",
        "headers": {"Content-Type": "audio/mp4"},
        "key": KEY,
        "expiresAt": "2026-12-13T10:15:00Z",
    }


@respx.mock
def test_audio_lookup_sends_fingerprints_and_parses_answer():
    route = respx.post(f"{BASE}/api/ingest/audio-lessons/lookup").mock(
        return_value=httpx.Response(200, json=lookup_body([SHA]))
    )
    client, _ = make_client()
    answer = client.audio_lookup([SHA, SHA2, SHA])
    assert json.loads(route.calls.last.request.content) == {"sha256": [SHA, SHA2]}
    assert route.calls.last.request.headers["Authorization"] == f"Bearer {TOKEN}"
    assert [i.sha256.root for i in answer.imported] == [SHA]
    assert answer.limits.maxDurationS == 5400
    assert answer.config.audio.maxBytes == 52428800


@respx.mock
def test_audio_lookup_asks_in_batches_of_1000():
    many = [f"{i:064x}" for i in range(1500)]
    route = respx.post(f"{BASE}/api/ingest/audio-lessons/lookup").mock(
        side_effect=[
            httpx.Response(200, json=lookup_body([many[0]])),
            httpx.Response(200, json=lookup_body([many[1200]])),
        ]
    )
    client, _ = make_client()
    answer = client.audio_lookup(many)
    assert route.call_count == 2
    assert len(json.loads(route.calls[0].request.content)["sha256"]) == 1000
    assert len(json.loads(route.calls[1].request.content)["sha256"]) == 500
    assert {i.sha256.root for i in answer.imported} == {many[0], many[1200]}


@respx.mock
def test_audio_lookup_403_not_library_device_raises_forbidden_with_code():
    respx.post(f"{BASE}/api/ingest/audio-lessons/lookup").mock(
        return_value=httpx.Response(403, json={"title": "Forbidden", "code": "not_library_device"})
    )
    client, _ = make_client()
    with pytest.raises(Forbidden) as err:
        client.audio_lookup([SHA])
    assert err.value.code == "not_library_device"


@respx.mock
def test_audio_upload_url_returns_the_raw_url_headers_and_key():
    route = respx.post(f"{BASE}/api/ingest/audio-lessons/upload-url").mock(
        return_value=httpx.Response(200, json=upload_url_body())
    )
    client, _ = make_client()
    target = client.audio_upload_url(SHA, 2345678)
    assert json.loads(route.calls.last.request.content) == {
        "sha256": SHA,
        "sizeBytes": 2345678,
        "contentType": "audio/mp4",
    }
    assert target.url == STORE_URL  # not re-encoded: the signature must stay valid
    assert target.headers == {"Content-Type": "audio/mp4"}
    assert target.key == KEY
    assert SIGNATURE not in repr(target)


@respx.mock
def test_audio_upload_url_409_already_imported_raises_conflict():
    respx.post(f"{BASE}/api/ingest/audio-lessons/upload-url").mock(
        return_value=httpx.Response(409, json={"code": "already_imported", "videoId": VIDEO_ID})
    )
    client, _ = make_client()
    with pytest.raises(Conflict) as err:
        client.audio_upload_url(SHA, 10)
    assert err.value.code == "already_imported"


@pytest.fixture
def playback(tmp_path):
    path = tmp_path / "playback.m4a"
    path.write_bytes(b"m4a-bytes" * 100_000)  # 900 kB: several chunks
    return path


def assert_url_not_logged(caplog):
    text = "\n".join(r.getMessage() for r in caplog.records)
    assert STORE_URL not in text
    assert SIGNATURE not in text


@respx.mock
def test_upload_file_puts_the_body_with_the_given_headers(playback, caplog):
    caplog.set_level(logging.DEBUG)
    route = respx.put(STORE_URL).mock(return_value=httpx.Response(200))
    client, _ = make_client()
    client.upload_file(STORE_URL, {"Content-Type": "audio/mp4"}, playback)
    request = route.calls.last.request
    assert request.content == playback.read_bytes()
    assert request.headers["Content-Type"] == "audio/mp4"
    assert request.headers["Content-Length"] == str(playback.stat().st_size)
    assert "Authorization" not in request.headers  # the device token never goes to the store
    assert "X-Ingest-Contract" not in request.headers
    assert any("HTTP Request" in r.getMessage() for r in caplog.records)  # httpx did log the call
    assert_url_not_logged(caplog)


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(413, text="<Error><Code>EntityTooLarge</Code></Error>"),
        httpx.Response(507),
        httpx.Response(400, text="<Error><Code>QuotaExceeded</Code><Message>quota</Message></Error>"),
    ],
)
def test_upload_file_storage_full(playback, caplog, response):
    caplog.set_level(logging.DEBUG)
    client, _ = make_client()
    with respx.mock:
        respx.put(STORE_URL).mock(return_value=response)
        with pytest.raises(StorageFull) as err:
            client.upload_file(STORE_URL, {"Content-Type": "audio/mp4"}, playback)
    assert STORE_URL not in str(err.value)
    assert_url_not_logged(caplog)


def test_upload_file_network_error_is_storage_unavailable_after_retries(playback, caplog):
    caplog.set_level(logging.DEBUG)
    client, sleep = make_client(max_retries=2)
    with respx.mock:
        route = respx.put(STORE_URL).mock(side_effect=httpx.ConnectError("boom"))
        with pytest.raises(StorageUnavailable) as err:
            client.upload_file(STORE_URL, {"Content-Type": "audio/mp4"}, playback)
    assert route.call_count == 3 and len(sleep.calls) == 2
    assert STORE_URL not in str(err.value) and err.value.__cause__ is None
    assert_url_not_logged(caplog)


def test_upload_file_retries_a_5xx_then_succeeds(playback):
    client, _ = make_client()
    with respx.mock:
        route = respx.put(STORE_URL).mock(side_effect=[httpx.Response(503), httpx.Response(200)])
        client.upload_file(STORE_URL, {"Content-Type": "audio/mp4"}, playback)
    assert route.call_count == 2
    assert route.calls.last.request.content == playback.read_bytes()  # the body is sent again in full


def test_upload_file_expired_link_is_an_api_error_without_the_url(playback):
    client, _ = make_client()
    with respx.mock:
        respx.put(STORE_URL).mock(return_value=httpx.Response(403, text="<Code>ExpiredToken</Code>"))
        with pytest.raises(ApiError) as err:
            client.upload_file(STORE_URL, {"Content-Type": "audio/mp4"}, playback)
    assert not isinstance(err.value, StorageFull | StorageUnavailable)
    assert STORE_URL not in str(err.value)


def lesson_body() -> dict:
    return {
        "title": "Episode 12 - Daily Routines",
        "sourceName": "Episode 12 - Daily Routines.mp3",
        "audioKey": KEY,
        "result": transcribe_result(),
    }


@pytest.mark.parametrize("status, created", [(201, True), (200, False)])
def test_put_audio_lesson_handles_201_and_200(status, created):
    client, _ = make_client()
    with respx.mock:
        route = respx.put(f"{BASE}/api/ingest/audio-lessons/{SHA}").mock(
            return_value=httpx.Response(status, json={"videoId": VIDEO_ID, "created": created})
        )
        stored = client.put_audio_lesson(SHA, AudioLessonIn.model_validate(lesson_body()))
    assert stored == StoredLesson(video_id=VIDEO_ID, created=created)
    assert json.loads(route.calls.last.request.content) == lesson_body()
    assert route.calls.last.request.headers["X-Ingest-Contract"] == "1"


def test_put_audio_lesson_rejects_a_bad_fingerprint_before_sending():
    client, _ = make_client()
    with pytest.raises(ValueError):
        client.put_audio_lesson("../../etc", AudioLessonIn.model_validate(lesson_body()))


# ---- 002 US5: transcribe_audio job calls (T069) -----------------------------------------


@respx.mock
def test_audio_job_upload_url():
    respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/audio-upload-url").mock(
        return_value=httpx.Response(200, json={"url": STORE_URL, "key": KEY, "expiresIn": 900})
    )
    client, _ = make_client()
    target = client.audio_job_upload_url(JOB_ID)
    assert (target.url, target.key, target.headers) == (STORE_URL, KEY, {"Content-Type": "audio/mp4"})


def test_download_file_streams_to_disk_without_logging_the_url(tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    client, _ = make_client()
    with respx.mock:
        route = respx.get(STORE_URL).mock(return_value=httpx.Response(200, content=b"original-audio"))
        path = client.download_file(STORE_URL, tmp_path / "original")
    assert path.read_bytes() == b"original-audio"
    assert "Authorization" not in route.calls.last.request.headers
    assert_url_not_logged(caplog)


def test_download_file_network_error_is_storage_unavailable(tmp_path):
    client, _ = make_client(max_retries=1)
    with respx.mock:
        respx.get(STORE_URL).mock(side_effect=httpx.ConnectError("boom"))
        with pytest.raises(StorageUnavailable) as err:
            client.download_file(STORE_URL, tmp_path / "original")
    assert STORE_URL not in str(err.value)
    assert not (tmp_path / "original").exists()


# ---- spec 006: cool-down answer and the listing result ----------------------------------


@respx.mock
def test_post_fail_returns_the_cooldown_end_when_the_api_gives_one():
    respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/fail").mock(
        return_value=httpx.Response(200, json={"cooldownUntil": "2026-12-24T09:00:00Z"})
    )
    client, _ = make_client()
    until = client.post_fail(JOB_ID, "429", retryable=True, code="youtube_limited")
    assert until is not None and until.isoformat() == "2026-12-24T09:00:00+00:00"


@respx.mock
def test_post_fail_returns_none_on_204_or_a_bad_body():
    route = respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/fail")
    client, _ = make_client()
    route.mock(return_value=httpx.Response(204))
    assert client.post_fail(JOB_ID, "x", retryable=True) is None
    route.mock(return_value=httpx.Response(200, json={"other": 1}))
    assert client.post_fail(JOB_ID, "x", retryable=True, code="youtube_limited") is None


@respx.mock
def test_post_list_result_sends_the_items():
    from worker.models.ingest import ListYoutubeSourceResult

    result = ListYoutubeSourceResult.model_validate(
        {
            "title": "A list",
            "truncated": False,
            "items": [
                {
                    "youtubeId": "aaaaaaaaaaa",
                    "title": None,
                    "durationS": 60.0,
                    "liveStatus": None,
                    "availability": None,
                }
            ],
        }
    )
    route = respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/result").mock(return_value=httpx.Response(204))
    client, _ = make_client()
    client.post_list_result(JOB_ID, result)
    body = json.loads(route.calls.last.request.content)
    assert body["items"][0]["title"] is None and body["items"][0]["liveStatus"] is None
    assert body["truncated"] is False


# ---- listening quiz (spec 007) -------------------------------------------------------------


def quiz_lookup_body(**extra) -> dict:
    return {
        "imported": [],
        "config": {"segmentation": {}, "asr": {}, "audio": {"maxBytes": 1000}},
        "limits": {"maxDurationS": 1800},
        **extra,
    }


@respx.mock
def test_audio_lookup_reads_the_quiz_settings():
    respx.post(f"{BASE}/api/ingest/audio-lessons/lookup").mock(
        return_value=httpx.Response(200, json=quiz_lookup_body(quiz=QUIZ_SETTINGS))
    )
    client, _ = make_client()
    assert client.audio_lookup(["a" * 64]).quiz.enabled is True


@pytest.mark.parametrize("quiz", [{"enabled": True}, "on", {**QUIZ_SETTINGS, "guessRuns": 99}])
@respx.mock
def test_audio_lookup_takes_invalid_quiz_settings_as_off(quiz):
    respx.post(f"{BASE}/api/ingest/audio-lessons/lookup").mock(
        return_value=httpx.Response(200, json=quiz_lookup_body(quiz=quiz))
    )
    client, _ = make_client()
    answer = client.audio_lookup(["a" * 64])
    assert answer.quiz is None
    assert answer.limits.maxDurationS == 1800


@respx.mock
def test_post_quiz_result_sends_the_quiz():
    route = respx.post(f"{BASE}/api/ingest/jobs/{JOB_ID}/result").mock(return_value=httpx.Response(204))
    client, _ = make_client()
    body = {"quiz": {"level": "B1", "promptVersion": "quiz-v1", "model": "m", "questions": []}}
    client.post_quiz_result(JOB_ID, CreateQuizResult.model_validate(body))
    assert json.loads(route.calls.last.request.content) == body
