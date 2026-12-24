"""HTTP client for the ingest API (contracts/ingest-api.md).

- Every request sends `X-Ingest-Contract: 1`.
- Job calls send `Authorization: Bearer <device token>`; the token comes from a `TokenStore`
  (macOS Keychain in production). The token is never logged or written to a file.
- Network errors, 5xx and 429 are retried with exponential backoff; other 4xx are not.
"""

from __future__ import annotations

import logging
import re
import time
from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Protocol

import httpx
from pydantic import BaseModel, ConfigDict, ValidationError

from worker.models.ingest import (
    AudioLessonIn,
    AudioLookupRequest,
    AudioLookupResponse,
    AudioUploadUrlRequest,
    AudioUploadUrlResponse,
    CreateQuizResult,
    EnrichSentencesResult,
    EstimateLevelResult,
    JobAudioUploadUrlResponse,
    JobEnvelope,
    JobFail,
    JobFailResponse,
    JobsNextRequest,
    JobStageRequest,
    LibraryCategoriesResponse,
    ListYoutubeSourceResult,
    QuizSettings,
    Sha256,
    TranscribeResult,
)

CONTRACT_VERSION = "1"
KEYCHAIN_SERVICE = "dictation-worker"
KEYCHAIN_ACCOUNT = "device-token"
MAX_ERROR_LENGTH = 2000
CAP_HEADER = "X-Daily-Cap-Reached"
AUDIO_MP4 = "audio/mp4"
LOOKUP_BATCH = 1000
CHUNK_BYTES = 256 * 1024

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class UploadTarget:
    """A presigned PUT. `url` is a bearer credential until it expires: never log or print it."""

    url: str
    headers: dict[str, str]
    key: str

    def __repr__(self) -> str:
        return f"UploadTarget(key={self.key!r})"


@dataclass(frozen=True)
class StoredLesson:
    video_id: str
    created: bool


# ---- errors -----------------------------------------------------------------------------


class ApiError(Exception):
    """An error response from the api. `problem` holds the RFC 9457 body when present."""

    def __init__(self, message: str, status: int | None = None, problem: dict[str, Any] | None = None):
        super().__init__(message)
        self.status = status
        self.problem = problem or {}

    @property
    def code(self) -> str | None:
        """The problem's machine-readable `code` (for example `not_library_device`)."""
        code = self.problem.get("code")
        return code if isinstance(code, str) else None


class ApiUnavailable(ApiError):
    """The api could not be reached, or kept failing (5xx/429), after all retries."""


class Unauthorized(ApiError):
    """401: the device token is missing, invalid or revoked. Register the worker again."""


class Forbidden(ApiError):
    """403: the device may not make this call (for example `not_library_device`)."""


class Conflict(ApiError):
    """409: the job is not held by this device or is not `processing`; for audio upload-url,
    `already_imported`."""


class DailyCapReached(ApiError):
    """`204` with `X-Daily-Cap-Reached: 1` on jobs/next: today's api job cap is used up."""


class StorageFull(ApiError):
    """The audio store refused the upload because it is full (413, 507 or a quota error)."""


class StorageUnavailable(ApiError):
    """The audio store could not be reached, or kept failing, after all retries."""


class ValidationRejected(ApiError):
    """422: the api rejected the body (schema or content validation)."""


class DeviceCodeExpired(ApiError):
    """410 from the device token endpoint, or `expiresIn` passed without confirmation."""


class NotRegistered(ApiError):
    """No device token is stored. Run `worker register` first."""


# ---- token storage ----------------------------------------------------------------------


class TokenStore(Protocol):
    def get(self) -> str | None: ...

    def set(self, token: str) -> None: ...

    def delete(self) -> None: ...


class KeychainTokenStore:
    """Stores the device token in the macOS Keychain via `keyring`."""

    def __init__(self, service: str = KEYCHAIN_SERVICE, account: str = KEYCHAIN_ACCOUNT) -> None:
        self.service = service
        self.account = account

    def get(self) -> str | None:
        import keyring

        return keyring.get_password(self.service, self.account)

    def set(self, token: str) -> None:
        import keyring

        keyring.set_password(self.service, self.account, token)

    def delete(self) -> None:
        import keyring
        from keyring.errors import PasswordDeleteError

        try:
            keyring.delete_password(self.service, self.account)
        except PasswordDeleteError:
            pass

    def __repr__(self) -> str:
        return f"KeychainTokenStore(service={self.service!r}, account={self.account!r})"


class InMemoryTokenStore:
    """Token store for tests. Keeps the token in memory only."""

    def __init__(self, token: str | None = None) -> None:
        self._token = token

    def get(self) -> str | None:
        return self._token

    def set(self, token: str) -> None:
        self._token = token

    def delete(self) -> None:
        self._token = None

    def __repr__(self) -> str:
        return f"InMemoryTokenStore(has_token={self._token is not None})"


# ---- device flow models (auth endpoints, not part of ingest.schema.json) -----------------


class DeviceStart(BaseModel):
    model_config = ConfigDict(extra="ignore")

    deviceCode: str
    userCode: str
    verificationUrl: str
    expiresIn: int
    interval: int


# ---- client -----------------------------------------------------------------------------


class ApiClient:
    def __init__(
        self,
        base_url: str,
        token_store: TokenStore,
        *,
        max_retries: int = 4,
        backoff_base: float = 1.0,
        backoff_max: float = 30.0,
        timeout: float = 30.0,
        sleep: Callable[[float], None] = time.sleep,
        http: httpx.Client | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.token_store = token_store
        self.max_retries = max_retries
        self.backoff_base = backoff_base
        self.backoff_max = backoff_max
        self._sleep = sleep
        self._http = http or httpx.Client(timeout=timeout)

    def __repr__(self) -> str:
        return f"ApiClient(base_url={self.base_url!r})"

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> ApiClient:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    # -- device flow --

    def device_start(self, name: str) -> DeviceStart:
        response = self._request("POST", "/api/auth/device/start", json={"deviceName": name}, auth=False)
        self._raise_for_status(response)
        return DeviceStart.model_validate(response.json())

    def device_poll_token(self, device_code: str, interval: int, expires_in: int) -> str:
        """Poll until the learner confirms the code. Returns the device token (sent only once)."""
        waited = 0.0
        interval = max(1, interval)
        while True:
            response = self._request(
                "POST", "/api/auth/device/token", json={"deviceCode": device_code}, auth=False
            )
            if response.status_code == 200:
                return str(response.json()["deviceToken"])
            if response.status_code == 410:
                raise DeviceCodeExpired("the device code expired", 410, _problem(response))
            if response.status_code != 428:
                self._raise_for_status(response)
                raise ApiError(f"unexpected status {response.status_code}", response.status_code)
            self._sleep(interval)
            waited += interval
            if waited > expires_in:
                raise DeviceCodeExpired("the device code expired before it was confirmed")

    # -- job calls --

    def next_job(self, types: Sequence[str]) -> JobEnvelope | None:
        """The next job, or None when the queue is empty. Raises `DailyCapReached` when the api
        answers `204` with `X-Daily-Cap-Reached: 1` (spec 004 R7)."""
        body = JobsNextRequest.model_validate({"types": list(types)})
        response = self._request("POST", "/api/ingest/jobs/next", json=_dump(body))
        if response.status_code == 204:
            if response.headers.get(CAP_HEADER, "").strip() == "1":
                raise DailyCapReached("the api daily job cap is reached", 204)
            return None
        self._raise_for_status(response)
        return JobEnvelope.model_validate(response.json())

    def post_result(self, job_id: str, result: TranscribeResult | dict[str, Any]) -> None:
        model = result if isinstance(result, TranscribeResult) else TranscribeResult.model_validate(result)
        response = self._request("POST", f"/api/ingest/jobs/{job_id}/result", json=_dump(model))
        self._raise_for_status(response)

    def post_level_result(self, job_id: str, result: EstimateLevelResult | dict[str, Any]) -> None:
        """Result of an `estimate_level` job: body `{ levelEstimate }` only (spec 004 R12)."""
        model = (
            result if isinstance(result, EstimateLevelResult) else EstimateLevelResult.model_validate(result)
        )
        response = self._request("POST", f"/api/ingest/jobs/{job_id}/result", json=_dump(model))
        self._raise_for_status(response)

    def post_enrich_result(self, job_id: str, result: EnrichSentencesResult | dict[str, Any]) -> None:
        """Result of an `enrich_sentences` job: body `{ sentences: [{ segmentId, translationVi,
        vocab }] }` (spec 005 R7, contracts/ingest-api-delta.md)."""
        model = (
            result
            if isinstance(result, EnrichSentencesResult)
            else EnrichSentencesResult.model_validate(result)
        )
        response = self._request("POST", f"/api/ingest/jobs/{job_id}/result", json=_dump(model))
        self._raise_for_status(response)

    def post_list_result(self, job_id: str, result: ListYoutubeSourceResult) -> None:
        """Result of a `list_youtube_source` job (spec 006 contracts/ingest-api-delta.md §3).
        Every field is sent, nulls included."""
        response = self._request(
            "POST", f"/api/ingest/jobs/{job_id}/result", json=result.model_dump(mode="json")
        )
        self._raise_for_status(response)

    def post_quiz_result(self, job_id: str, result: CreateQuizResult) -> None:
        """Result of a `create_quiz` job: body `{ quiz }` (spec 007 contracts/ingest-api-delta.md)."""
        response = self._request("POST", f"/api/ingest/jobs/{job_id}/result", json=_dump(result))
        self._raise_for_status(response)

    def post_fail(self, job_id: str, error: str, retryable: bool, code: str | None = None) -> datetime | None:
        """Returns the device cool-down end when the api starts one (`youtube_limited` answers
        `200 { cooldownUntil }`, spec 006 research R6); None otherwise."""
        fields: dict[str, Any] = {
            "error": (error or "unknown error")[:MAX_ERROR_LENGTH],
            "retryable": retryable,
        }
        if code is not None:
            fields["code"] = code
        body = JobFail.model_validate(fields)
        response = self._request("POST", f"/api/ingest/jobs/{job_id}/fail", json=_dump(body))
        self._raise_for_status(response)
        if response.status_code != 200 or not response.content:
            return None
        try:
            return JobFailResponse.model_validate(response.json()).cooldownUntil
        except (ValueError, ValidationError):
            return None

    def post_stage(self, job_id: str, stage: str) -> None:
        """Report the job's current step (spec 004 R8). One quick retry only: callers treat it
        as best effort and ignore errors."""
        body = JobStageRequest.model_validate({"stage": stage})
        response = self._request(
            "POST", f"/api/ingest/jobs/{job_id}/stage", json=_dump(body), retries=min(1, self.max_retries)
        )
        self._raise_for_status(response)

    def audio_job_upload_url(self, job_id: str) -> UploadTarget:
        """Presigned PUT for the playback M4A of a `transcribe_audio` job."""
        response = self._request("POST", f"/api/ingest/jobs/{job_id}/audio-upload-url")
        self._raise_for_status(response)
        data = response.json()
        parsed = JobAudioUploadUrlResponse.model_validate(data)
        # The raw URL string is used: re-encoding a presigned URL can break its signature.
        return UploadTarget(url=str(data["url"]), headers={"Content-Type": AUDIO_MP4}, key=parsed.key.root)

    # -- audio lessons (spec 002 contracts/ingest-audio-api.md; library writes, 004 R11) --

    def audio_lookup(self, sha256s: Sequence[str]) -> AudioLookupResponse:
        """Which fingerprints already have a library lesson, plus the server settings for this
        import. Asks in batches of 1000; `imported` is merged. 403 `not_library_device` →
        `Forbidden`."""
        unique = list(dict.fromkeys(sha256s))
        if not unique:
            raise ValueError("audio_lookup needs at least one fingerprint")
        merged: AudioLookupResponse | None = None
        for start in range(0, len(unique), LOOKUP_BATCH):
            body = AudioLookupRequest.model_validate({"sha256": unique[start : start + LOOKUP_BATCH]})
            response = self._request("POST", "/api/ingest/audio-lessons/lookup", json=_dump(body))
            self._raise_for_status(response)
            page = _lookup_answer(response.json())
            if merged is None:
                merged = page
            else:
                merged.imported.extend(page.imported)
        assert merged is not None
        return merged

    def library_categories(self) -> LibraryCategoriesResponse:
        """Library categories in position order (spec 006 research R1). Library devices only:
        403 `not_library_device` → `Forbidden`."""
        response = self._request("GET", "/api/ingest/library/categories")
        self._raise_for_status(response)
        return LibraryCategoriesResponse.model_validate(response.json())

    def audio_upload_url(self, sha256: str, size_bytes: int) -> UploadTarget:
        """Presigned PUT for the playback file. 409 `already_imported` → `Conflict`;
        422 (too large) → `ValidationRejected`."""
        body = AudioUploadUrlRequest.model_validate(
            {"sha256": sha256, "sizeBytes": size_bytes, "contentType": AUDIO_MP4}
        )
        response = self._request("POST", "/api/ingest/audio-lessons/upload-url", json=_dump(body))
        self._raise_for_status(response)
        data = response.json()
        parsed = AudioUploadUrlResponse.model_validate(data)
        headers = {str(k): str(v) for k, v in data["headers"].items()}
        return UploadTarget(url=str(data["url"]), headers=headers, key=parsed.key.root)

    def put_audio_lesson(self, sha256: str, lesson: AudioLessonIn | dict[str, Any]) -> StoredLesson:
        """Store the lesson after the upload. `201` → created, `200` → it already existed and
        nothing was written. Safe to repeat."""
        model = lesson if isinstance(lesson, AudioLessonIn) else AudioLessonIn.model_validate(lesson)
        Sha256.model_validate(sha256)  # it goes into the path
        response = self._request("PUT", f"/api/ingest/audio-lessons/{sha256}", json=_dump(model))
        self._raise_for_status(response)
        data = response.json()
        return StoredLesson(video_id=str(data["videoId"]), created=bool(data.get("created", False)))

    # -- presigned object store calls: no api headers; the URL is never logged ------------------

    def upload_file(self, url: str, headers: Mapping[str, str], path: Path) -> None:
        """Streamed PUT of `path` to a presigned URL with exactly `headers` (plus the length).

        413, 507 or a quota error body → `StorageFull`. A network error or 5xx/429 after all
        retries → `StorageUnavailable`. Another refusal (for example an expired link) →
        `ApiError`. Messages never contain the URL.
        """
        size = path.stat().st_size
        send_headers = {**headers, "Content-Length": str(size)}
        attempt = 0
        while True:
            try:
                response = self._http.put(url, content=_file_chunks(path), headers=send_headers)
            except httpx.TransportError as exc:
                if attempt >= self.max_retries:
                    raise StorageUnavailable(f"cannot reach the audio store: {type(exc).__name__}") from None
            else:
                status = response.status_code
                if status < 300:
                    return
                if status in (413, 507) or _is_quota_error(response.text):
                    raise StorageFull(f"the audio store is full (status {status})", status)
                if not _is_retryable(status):
                    raise ApiError(f"the audio store refused the upload (status {status})", status)
                if attempt >= self.max_retries:
                    raise StorageUnavailable(
                        f"the audio store returned {status} after {attempt + 1} attempts", status
                    )
            self._sleep(self._backoff(attempt))
            attempt += 1

    def download_file(self, url: str, dest: Path) -> Path:
        """Streamed GET from a presigned URL into `dest`. A network error or 5xx/429 after all
        retries → `StorageUnavailable`; another refusal → `ApiError`. Messages never contain
        the URL."""
        attempt = 0
        while True:
            try:
                with self._http.stream("GET", url) as response:
                    status = response.status_code
                    if status < 300:
                        with dest.open("wb") as out:
                            for chunk in response.iter_bytes(CHUNK_BYTES):
                                out.write(chunk)
                        return dest
            except httpx.TransportError as exc:
                dest.unlink(missing_ok=True)
                if attempt >= self.max_retries:
                    raise StorageUnavailable(f"cannot reach the audio store: {type(exc).__name__}") from None
            else:
                if not _is_retryable(status):
                    raise ApiError(f"the audio store refused the download (status {status})", status)
                if attempt >= self.max_retries:
                    raise StorageUnavailable(
                        f"the audio store returned {status} after {attempt + 1} attempts", status
                    )
            self._sleep(self._backoff(attempt))
            attempt += 1

    # -- internals --

    def _headers(self, auth: bool) -> dict[str, str]:
        headers = {"X-Ingest-Contract": CONTRACT_VERSION, "Accept": "application/json"}
        if auth:
            token = self.token_store.get()
            if not token:
                raise NotRegistered("no device token stored; run `worker register` first")
            headers["Authorization"] = f"Bearer {token}"
        return headers

    def _request(
        self, method: str, path: str, *, json: Any = None, auth: bool = True, retries: int | None = None
    ) -> httpx.Response:
        headers = self._headers(auth)
        url = self.base_url + path
        max_retries = self.max_retries if retries is None else retries
        attempt = 0
        while True:
            try:
                response = self._http.request(method, url, json=json, headers=headers)
            except httpx.TransportError as exc:
                if attempt >= max_retries:
                    raise ApiUnavailable(f"cannot reach the api: {type(exc).__name__}") from exc
            else:
                if not _is_retryable(response.status_code):
                    return response
                if attempt >= max_retries:
                    raise ApiUnavailable(
                        f"api returned {response.status_code} after {attempt + 1} attempts",
                        response.status_code,
                        _problem(response),
                    )
            self._sleep(self._backoff(attempt))
            attempt += 1

    def _backoff(self, attempt: int) -> float:
        return min(self.backoff_max, self.backoff_base * (2**attempt))

    @staticmethod
    def _raise_for_status(response: httpx.Response) -> None:
        status = response.status_code
        if status < 400:
            return
        problem = _problem(response)
        detail = problem.get("detail") or problem.get("title") or ""
        message = f"api returned {status}" + (f": {detail}" if detail else "")
        if status == 401:
            raise Unauthorized(message + " (device token invalid or revoked)", status, problem)
        if status == 403:
            raise Forbidden(message, status, problem)
        if status == 409:
            raise Conflict(message, status, problem)
        if status == 422:
            raise ValidationRejected(message, status, problem)
        raise ApiError(message, status, problem)


def _is_retryable(status: int) -> bool:
    return status == 429 or status >= 500


_QUOTA_ERROR = re.compile(r"quota|InsufficientStorage|EntityTooLarge|storage.{0,20}(full|limit)", re.I)


def _is_quota_error(body: str) -> bool:
    return bool(_QUOTA_ERROR.search(body[:4000]))


def _file_chunks(path: Path) -> Iterator[bytes]:
    with path.open("rb") as handle:
        while chunk := handle.read(CHUNK_BYTES):
            yield chunk


class _RedactPresignedUrls(logging.Filter):
    """httpx logs every request URL at INFO. A presigned URL is a bearer credential until it
    expires (contracts/ingest-audio-api.md), so URLs with a query string lose it in log records."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple) and any(isinstance(a, httpx.URL) and a.query for a in record.args):
            record.args = tuple(
                f"{a.scheme}://{a.host}/<redacted>" if isinstance(a, httpx.URL) and a.query else a
                for a in record.args
            )
        return True


logging.getLogger("httpx").addFilter(_RedactPresignedUrls())


def _problem(response: httpx.Response) -> dict[str, Any]:
    try:
        data = response.json()
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _lookup_answer(data: Any) -> AudioLookupResponse:
    """The lookup answer, with `quiz` checked on its own: invalid settings mean no quiz and
    must not stop the import (spec 007 contracts/ingest-api-delta.md)."""
    quiz = None
    if isinstance(data, dict) and "quiz" in data:
        data = dict(data)
        try:
            quiz = QuizSettings.model_validate(data.pop("quiz"))
        except ValidationError:
            log.warning("invalid quiz settings in the lookup answer; no quiz in this import")
    answer = AudioLookupResponse.model_validate(data)
    if quiz is not None:
        answer.quiz = quiz
    return answer


def _dump(model: BaseModel) -> Any:
    # exclude_unset keeps explicit nulls (e.g. translationVi: null) but omits optional fields
    # that were never set, so the body matches the JSON Schema exactly.
    return model.model_dump(mode="json", exclude_unset=True)
