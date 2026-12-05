"""HTTP client for the ingest API (contracts/ingest-api.md).

- Every request sends `X-Ingest-Contract: 1`.
- Job calls send `Authorization: Bearer <device token>`; the token comes from a `TokenStore`
  (macOS Keychain in production). The token is never logged or written to a file.
- Network errors, 5xx and 429 are retried with exponential backoff; other 4xx are not.
"""

from __future__ import annotations

import time
from collections.abc import Callable, Sequence
from typing import Any, Protocol

import httpx
from pydantic import BaseModel, ConfigDict

from worker.models.ingest import JobEnvelope, JobFail, JobsNextRequest, TranscribeResult

CONTRACT_VERSION = "1"
KEYCHAIN_SERVICE = "dictation-worker"
KEYCHAIN_ACCOUNT = "device-token"
MAX_ERROR_LENGTH = 2000


# ---- errors -----------------------------------------------------------------------------


class ApiError(Exception):
    """An error response from the api. `problem` holds the RFC 9457 body when present."""

    def __init__(self, message: str, status: int | None = None, problem: dict[str, Any] | None = None):
        super().__init__(message)
        self.status = status
        self.problem = problem or {}


class ApiUnavailable(ApiError):
    """The api could not be reached, or kept failing (5xx/429), after all retries."""


class Unauthorized(ApiError):
    """401: the device token is missing, invalid or revoked. Register the worker again."""


class Conflict(ApiError):
    """409: the job is not held by this device or is not `processing`."""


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
        body = JobsNextRequest.model_validate({"types": list(types)})
        response = self._request("POST", "/api/ingest/jobs/next", json=_dump(body))
        if response.status_code == 204:
            return None
        self._raise_for_status(response)
        return JobEnvelope.model_validate(response.json())

    def post_result(self, job_id: str, result: TranscribeResult | dict[str, Any]) -> None:
        model = result if isinstance(result, TranscribeResult) else TranscribeResult.model_validate(result)
        response = self._request("POST", f"/api/ingest/jobs/{job_id}/result", json=_dump(model))
        self._raise_for_status(response)

    def post_fail(self, job_id: str, error: str, retryable: bool) -> None:
        body = JobFail(error=(error or "unknown error")[:MAX_ERROR_LENGTH], retryable=retryable)
        response = self._request("POST", f"/api/ingest/jobs/{job_id}/fail", json=_dump(body))
        self._raise_for_status(response)

    # -- internals --

    def _headers(self, auth: bool) -> dict[str, str]:
        headers = {"X-Ingest-Contract": CONTRACT_VERSION, "Accept": "application/json"}
        if auth:
            token = self.token_store.get()
            if not token:
                raise NotRegistered("no device token stored; run `worker register` first")
            headers["Authorization"] = f"Bearer {token}"
        return headers

    def _request(self, method: str, path: str, *, json: Any = None, auth: bool = True) -> httpx.Response:
        headers = self._headers(auth)
        url = self.base_url + path
        attempt = 0
        while True:
            try:
                response = self._http.request(method, url, json=json, headers=headers)
            except httpx.TransportError as exc:
                if attempt >= self.max_retries:
                    raise ApiUnavailable(f"cannot reach the api: {type(exc).__name__}") from exc
            else:
                if not _is_retryable(response.status_code):
                    return response
                if attempt >= self.max_retries:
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
        if status == 409:
            raise Conflict(message, status, problem)
        if status == 422:
            raise ValidationRejected(message, status, problem)
        raise ApiError(message, status, problem)


def _is_retryable(status: int) -> bool:
    return status == 429 or status >= 500


def _problem(response: httpx.Response) -> dict[str, Any]:
    try:
        data = response.json()
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _dump(model: BaseModel) -> Any:
    # exclude_unset keeps explicit nulls (e.g. translationVi: null) but omits optional fields
    # that were never set, so the body matches the JSON Schema exactly.
    return model.model_dump(mode="json", exclude_unset=True)
