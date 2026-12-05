import json

import httpx
import pytest
import respx

from worker.api_client import (
    ApiClient,
    ApiUnavailable,
    Conflict,
    DeviceCodeExpired,
    InMemoryTokenStore,
    NotRegistered,
    Unauthorized,
    ValidationRejected,
)
from worker.cli import main
from worker.models.ingest import JobEnvelope, TranscribeResult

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
