"""`worker run-once`: one scheduled cycle (PRD §7, FR-016, FR-017, Principle VI).

1. Take a file lock so two runs never overlap (launchd may start a run while one is active).
2. Stop if this machine already took `dailyVideoLimit` jobs today (local day), or when the api
   answers that its global daily job cap is used up (spec 004 R7).
3. Claim jobs one at a time. For each job:
   - `transcribe` (YouTube): random delay → metadata and length check → download → shared
     lesson pipeline (`build_lesson`) → `POST result` (or `POST fail`).
   - `transcribe_audio` (a learner's upload, spec 002 US5 / 004 R10): download the original from
     the presigned `audioUrl` → `ffprobe` length check → ASR WAV → language check → lesson
     pipeline → playback M4A → upload through `audio-upload-url` → `POST result` with
     `audioKey`.
   - `estimate_level` (admin re-estimate, spec 004 FR-044): the payload has the sentences and
     the metrics computed by the api → level prompt → `POST result` with `{ levelEstimate }`
     only; no valid answer → `POST fail` (not retryable).
   - `enrich_sentences` (sentences changed in the lesson editor, spec 005 R7): the payload has
     `[{segmentId, text}]` → translation and vocabulary steps on those texts only → `POST result`
     with `{ sentences: [{ segmentId, translationVi, vocab }] }`. Invalid payload → `POST fail`
     (not retryable).
   - `create_quiz` (listening quiz of a ready lesson, spec 007 R2): the payload has the
     sentences, the level and the quiz settings → `build_quiz` → `POST result` with `{ quiz }`.
     Invalid payload → `POST fail` (not retryable); model not working → `POST fail` (retryable).
   `transcribe*` jobs run the level step after vocabulary when the payload's
   `levelEstimate.enabled` is true, and then write the listening quiz when `quiz.enabled` is
   true (both: absent or invalid → off); neither ever fails the lesson.
   Each step is reported with `POST stage` (best effort, spec 004 R8).
4. The job's work folder is deleted in a `finally` block on success and on every failure.

A claimed job counts towards the daily limit even when it fails (it may have touched YouTube).
Presigned URLs are bearer credentials: they are never logged.

`list_youtube_source` (spec 006 R3): list a playlist or channel with one flat yt-dlp call →
`POST result` with `{ title, items, truncated }`.

YouTube cool-down (spec 006 R6): a `youtube_limited` failure is sent with that code; the api answers
with `cooldownUntil`, kept in `state.json`. Until then the worker asks only for job types that do
not touch YouTube.

`worker serve` (spec 006 research R2) uses `run_cycle`: one claim and one job under the run lock,
with the outcome as a `CycleResult`. A stop signal raises `WorkerStopping` inside the job: the job
is given back with `POST fail` code `worker_stopped` (the api does not count the attempt), its work
folder is deleted, and the exception goes on to `serve`.
"""

from __future__ import annotations

import fcntl
import json
import logging
import random
import shutil
import tempfile
import time
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, date, datetime
from enum import Enum
from pathlib import Path
from typing import Any, Protocol

from pydantic import ValidationError

from worker.api_client import (
    ApiError,
    ApiUnavailable,
    Conflict,
    DailyCapReached,
    NotRegistered,
    StorageFull,
    StorageUnavailable,
    Unauthorized,
    UploadTarget,
    ValidationRejected,
)
from worker.config import WorkerConfig, job_settings
from worker.lesson import PIPELINE_VERSION, PipelineSteps, build_lesson
from worker.models.ingest import (
    AudioKey,
    CreateQuizPayload,
    CreateQuizResult,
    EnrichSentencesPayload,
    EnrichSentencesResult,
    EstimateLevelPayload,
    EstimateLevelResult,
    JobEnvelope,
    JobLimits,
    LevelEstimateSettings,
    ListYoutubeSourceResult,
    QuizSettings,
    TranscribeAudioPayload,
    TranscribeResult,
)
from worker.pipeline.download import check_length, validate_youtube_id
from worker.pipeline.errors import PipelineError
from worker.pipeline.level import estimate_level
from worker.pipeline.quiz import build_quiz_report, parse_settings
from worker.pipeline.transcribe import check_english
from worker.pipeline.translate import translate_sentences
from worker.pipeline.vocab import extract_vocab

__all__ = [
    "JOB_TYPES",
    "CycleResult",
    "WorkerStopping",
    "PIPELINE_VERSION",
    "DailyCounter",
    "JobSource",
    "PipelineSteps",
    "RunSummary",
    "Runner",
    "hold_run_lock",
]

JobResult = (
    TranscribeResult
    | EstimateLevelResult
    | EnrichSentencesResult
    | ListYoutubeSourceResult
    | CreateQuizResult
)

JOB_TYPES = (
    "transcribe",
    "transcribe_audio",
    "estimate_level",
    "enrich_sentences",
    "list_youtube_source",
    "create_quiz",
)
# types that contact YouTube: not asked for during a cool-down (spec 006 R6)
YOUTUBE_JOB_TYPES = frozenset({"transcribe", "list_youtube_source"})
LOCK_FILE = "run.lock"
STATE_FILE = "state.json"
ORIGINAL_FILE = "original"

log = logging.getLogger(__name__)


STOPPED_MESSAGE = "The worker was stopped"


class WorkerStopping(BaseException):
    """Raised by the `serve` signal handler. A BaseException, so the pipeline's `except Exception`
    blocks never swallow it."""


class CycleResult(Enum):
    """Outcome of one `Runner.run_cycle` (spec 006 research R2)."""

    JOB_DONE = "job_done"
    NO_JOB = "no_job"
    LIMIT_REACHED = "limit_reached"  # this machine's dailyVideoLimit
    CAP_REACHED = "cap_reached"  # the api's WORKER_DAILY_JOB_CAP
    LOCK_BUSY = "lock_busy"  # a manual run-once or import-audio holds the run lock
    API_UNREACHABLE = "api_unreachable"
    UNAUTHORIZED = "unauthorized"


class JobSource(Protocol):
    def next_job(self, types: Sequence[str]) -> JobEnvelope | None: ...

    def post_result(self, job_id: str, result: TranscribeResult) -> None: ...

    def post_level_result(self, job_id: str, result: EstimateLevelResult) -> None: ...

    def post_enrich_result(self, job_id: str, result: EnrichSentencesResult) -> None: ...

    def post_list_result(self, job_id: str, result: ListYoutubeSourceResult) -> None: ...

    def post_quiz_result(self, job_id: str, result: CreateQuizResult) -> None: ...

    def post_fail(
        self, job_id: str, error: str, retryable: bool, code: str | None = None
    ) -> datetime | None: ...

    def post_stage(self, job_id: str, stage: str) -> None: ...

    def download_file(self, url: str, dest: Path) -> Path: ...

    def audio_job_upload_url(self, job_id: str) -> UploadTarget: ...

    def upload_file(self, url: str, headers: Mapping[str, str], path: Path) -> None: ...


@dataclass
class RunSummary:
    processed: int = 0
    skipped: str | None = None
    cap_reached: bool = False


@contextmanager
def hold_run_lock(state_dir: Path) -> Iterator[bool]:
    """Non-blocking exclusive lock. Yields False when another run holds it."""
    state_dir.mkdir(parents=True, exist_ok=True)
    with open(state_dir / LOCK_FILE, "a", encoding="utf-8") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            yield False
            return
        try:
            yield True
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)


class DailyCounter:
    """Transcribe jobs claimed on the current local day, kept in a small JSON file."""

    def __init__(self, path: Path, today: Callable[[], date]) -> None:
        self.path = path
        self.today = today

    def _read(self) -> dict[str, Any]:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    def _write(self, data: dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data) + "\n", encoding="utf-8")
        tmp.replace(self.path)

    def count(self) -> int:
        data = self._read()
        if data.get("date") != self.today().isoformat():
            return 0
        value = data.get("transcribeJobs")
        return value if isinstance(value, int) and value >= 0 else 0

    def increment(self) -> None:
        data = self._read()
        data.update({"date": self.today().isoformat(), "transcribeJobs": self.count() + 1})
        self._write(data)

    # -- YouTube cool-down end (spec 006 R6), kept in the same file --

    def cooldown_until(self) -> datetime | None:
        value = self._read().get("cooldownUntil")
        if not isinstance(value, str):
            return None
        try:
            moment = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
        return moment if moment.tzinfo else None

    def set_cooldown_until(self, until: datetime) -> None:
        data = self._read()
        data["cooldownUntil"] = until.astimezone(UTC).isoformat().replace("+00:00", "Z")
        self._write(data)


class Runner:
    def __init__(
        self,
        client: JobSource,
        steps: PipelineSteps,
        config: WorkerConfig,
        *,
        state_dir: Path,
        audio_root: Path | None = None,
        sleep: Callable[[float], None] = time.sleep,
        rng: random.Random | None = None,
        today: Callable[[], date] = date.today,
        delay: bool = True,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self.client = client
        self.steps = steps
        self.config = config
        self.state_dir = state_dir
        self.audio_root = audio_root
        self._sleep = sleep
        self._rng = rng or random.Random()
        self.counter = DailyCounter(state_dir / STATE_FILE, today)
        self.delay = delay
        self._now = now
        # what `serve` writes to status.json (spec 006 R2); `on_status` is called on each change
        self.current_job_id: str | None = None
        self.current_job_type: str | None = None
        self.current_stage: str | None = None
        self.on_status: Callable[[], None] | None = None
        # True while the job's pipeline runs: the only time a stop signal may raise inside a job
        # (not while a result is posted, so a finished job is never given back)
        self.in_pipeline = False

    def cooldown_until(self) -> datetime | None:
        """End of this device's YouTube cool-down, or None when there is none now."""
        until = self.counter.cooldown_until()
        return until if until is not None and until > self._now() else None

    def job_types(self) -> tuple[str, ...]:
        if self.cooldown_until() is None:
            return JOB_TYPES
        return tuple(t for t in JOB_TYPES if t not in YOUTUBE_JOB_TYPES)

    def run_cycle(self) -> CycleResult:
        """One claim and at most one job under the run lock (spec 006 research R2). The lock is
        let go after the job, so a manual `import-audio` can run between cycles."""
        with hold_run_lock(self.state_dir) as acquired:
            if not acquired:
                return CycleResult.LOCK_BUSY
            limit = self.config.dailyVideoLimit
            if limit is not None and self.counter.count() >= limit:
                return CycleResult.LIMIT_REACHED
            try:
                job = self.client.next_job(self.job_types())
            except DailyCapReached:
                return CycleResult.CAP_REACHED
            except (Unauthorized, NotRegistered):
                return CycleResult.UNAUTHORIZED
            except ApiUnavailable:
                return CycleResult.API_UNREACHABLE
            if job is None:
                return CycleResult.NO_JOB
            self.counter.increment()
            try:
                ok = self._process(job)
            except (Unauthorized, NotRegistered):
                return CycleResult.UNAUTHORIZED
            return CycleResult.JOB_DONE if ok else CycleResult.API_UNREACHABLE

    def _set_current(self, job_id: str | None, job_type: str | None, stage: str | None) -> None:
        self.current_job_id, self.current_job_type, self.current_stage = job_id, job_type, stage
        if self.on_status is not None:
            try:
                self.on_status()
            except Exception as exc:  # status is best effort; it never fails a job
                log.warning("status not written: %s", type(exc).__name__)

    def run_once(self) -> RunSummary:
        with hold_run_lock(self.state_dir) as acquired:
            if not acquired:
                log.info("another run is active; exiting")
                return RunSummary(skipped="another run is active")
            return self._run()

    def _run(self) -> RunSummary:
        limit = self.config.dailyVideoLimit
        done = self.counter.count()
        if limit is not None and done >= limit:
            log.info("daily limit reached (%d of %d); exiting", done, limit)
            return RunSummary(skipped="daily limit reached")
        summary = RunSummary()
        while limit is None or done + summary.processed < limit:
            try:
                job = self.client.next_job(self.job_types())
            except DailyCapReached:
                log.info("the api daily job cap is reached; ending the run")
                summary.cap_reached = True
                break
            if job is None:
                log.info("no queued job")
                break
            self.counter.increment()
            summary.processed += 1
            if not self._process(job):
                break
        log.info("run finished: %d job(s) processed in this run", summary.processed)
        return summary

    # -- one job --

    def _process(self, job: JobEnvelope) -> bool:
        """Run one job. Returns False when the api cannot be reached (stop this run)."""
        job_id = str(job.jobId)
        log.info("job %s: start (%s, attempt %d)", job_id, job.type, job.attempt)
        if self.audio_root is not None:
            self.audio_root.mkdir(parents=True, exist_ok=True)
        work_dir = Path(tempfile.mkdtemp(prefix="dictation-job-", dir=self.audio_root))
        self._set_current(job_id, job.type, None)
        try:
            try:
                self.in_pipeline = True
                try:
                    result = self._build_result(job_id, job, work_dir)
                finally:
                    self.in_pipeline = False
            except WorkerStopping:
                # spec 006 R2: give the job back; the api does not count the attempt
                log.info("job %s: worker stopping; giving the job back", job_id)
                self._post_fail(job_id, STOPPED_MESSAGE, True, "worker_stopped")
                raise
            except PipelineError as exc:
                log.warning(
                    "job %s: failed (retryable=%s, code=%s): %s", job_id, exc.retryable, exc.code, exc
                )
                return self._post_fail(job_id, str(exc), exc.retryable, exc.code)
            except Unauthorized:
                raise
            except Exception as exc:
                log.exception("job %s: unexpected error", job_id)
                return self._post_fail(job_id, f"{type(exc).__name__}: {exc}", True)
            return self._post_result(job_id, result)
        finally:
            shutil.rmtree(work_dir, ignore_errors=True)
            log.info("job %s: audio deleted", job_id)
            self._set_current(None, None, None)

    def _build_result(self, job_id: str, job: JobEnvelope, work_dir: Path) -> JobResult:
        if job.type == "transcribe":
            return self._build_youtube_result(job_id, job, work_dir)
        if job.type == "transcribe_audio":
            return self._build_audio_result(job_id, job, work_dir)
        if job.type == "estimate_level":
            return self._build_level_result(job_id, job)
        if job.type == "enrich_sentences":
            return self._build_enrich_result(job_id, job)
        if job.type == "list_youtube_source":
            return self._build_list_result(job_id, job)
        if job.type == "create_quiz":
            return self._build_quiz_result(job_id, job)
        raise PipelineError(f"job type {job.type} is not supported by this worker", retryable=True)

    def _build_youtube_result(self, job_id: str, job: JobEnvelope, work_dir: Path) -> TranscribeResult:
        youtube_id = validate_youtube_id(job.payload.get("youtubeId"))
        seg_settings, asr_settings, fallback = job_settings(self.config, job.payload.get("config"))
        if fallback:
            log.warning("job %s: invalid config in the job payload; using the worker config", job_id)

        if self.delay and self.config.randomDelayMaxS > 0:
            wait = self._rng.uniform(0, self.config.randomDelayMaxS)
            log.info("job %s: random delay %.0f s before download", job_id, wait)
            self._sleep(wait)

        log.info("job %s: download", job_id)
        stage = self._stage_hook(job_id)
        audio = self.steps.downloader.download(
            youtube_id,
            work_dir,
            max_duration_s=_max_duration(job.payload.get("limits")),
            on_stage=stage,
        )
        return build_lesson(
            audio.path,
            audio.duration_s,
            audio.title,
            seg_settings,
            asr_settings,
            self.steps,
            self.config,
            f"job {job_id}",
            on_stage=stage,
            level=_level_settings(job_id, job.payload.get("levelEstimate")),
            quiz=_quiz_settings(job_id, job.payload.get("quiz")),
        )

    def _build_audio_result(self, job_id: str, job: JobEnvelope, work_dir: Path) -> TranscribeResult:
        # `quiz` is checked on its own: invalid settings mean off, not a failed lesson.
        quiz = _quiz_settings(job_id, job.payload.get("quiz"))
        try:
            payload = TranscribeAudioPayload.model_validate(
                {key: value for key, value in job.payload.items() if key != "quiz"}
            )
        except ValidationError:
            # The error text would contain the presigned URL: do not include it.
            raise PipelineError("invalid transcribe_audio job payload", retryable=False) from None
        # The raw string: re-encoding a presigned URL can break its signature.
        audio_url = str(job.payload["audioUrl"])
        converter = self.steps.converter
        if converter is None:
            raise PipelineError("this worker has no audio converter configured", retryable=True)
        seg_settings, asr_settings, fallback = job_settings(self.config, payload.config)
        if fallback:
            log.warning("job %s: invalid config in the job payload; using the worker config", job_id)
        stage = self._stage_hook(job_id)

        stage("downloading")
        log.info("job %s: download the uploaded audio", job_id)
        try:
            original = self.client.download_file(audio_url, work_dir / ORIGINAL_FILE)
        except Unauthorized:
            raise
        except ApiError as exc:
            raise PipelineError(
                f"cannot download the uploaded audio: {exc}", retryable=True, code="download_failed"
            ) from None

        stage("checking")
        duration = converter.probe_duration(original)
        check_length(duration, payload.limits.maxDurationS)
        asr_wav = converter.to_asr_wav(original, work_dir)
        # The real transcriber (MlxWhisperTranscriber) also implements LanguageDetector.
        check_english(self.steps.transcriber, asr_wav, self.config.audioLanguageCheck)

        result = build_lesson(
            asr_wav,
            duration,
            payload.title,
            seg_settings,
            asr_settings,
            self.steps,
            self.config,
            f"job {job_id}",
            on_stage=stage,
            level=payload.levelEstimate,
            quiz=quiz,
        )

        stage("uploading_audio")
        log.info("job %s: upload the playback file", job_id)
        playback = converter.to_playback_m4a(original, work_dir)
        target = self.client.audio_job_upload_url(job_id)
        try:
            self.client.upload_file(target.url, target.headers, playback)
        except StorageFull:
            raise PipelineError("storage full", retryable=True) from None
        except StorageUnavailable:
            raise PipelineError("storage unavailable", retryable=True) from None
        except ApiError as exc:
            raise PipelineError(f"upload refused: {exc}", retryable=True) from None
        result.audioKey = AudioKey(target.key)
        return result

    def _build_list_result(self, job_id: str, job: JobEnvelope) -> ListYoutubeSourceResult:
        lister = self.steps.lister
        if lister is None:
            raise PipelineError("this worker has no playlist lister configured", retryable=True)
        log.info("job %s: list %s", job_id, job.payload.get("sourceKind"))
        result = lister.list_source(job.payload)
        log.info("job %s: %d item(s) listed (truncated=%s)", job_id, len(result.items), result.truncated)
        return result

    def _build_quiz_result(self, job_id: str, job: JobEnvelope) -> CreateQuizResult:
        """The quiz of a ready lesson from its stored sentences (spec 007 R2). Error texts never
        carry the cause: it could hold lesson text or questions."""
        try:
            payload = CreateQuizPayload.model_validate(job.payload)
        except ValidationError:
            raise PipelineError("invalid create_quiz job payload", retryable=False) from None
        settings = parse_settings(job.payload.get("quiz"))
        if settings is None:
            raise PipelineError("quiz creation is off in the create_quiz payload", retryable=False)
        self._stage_hook(job_id)("writing_quiz")
        log.info("job %s: quiz (%d sentences)", job_id, len(payload.sentences))
        try:
            build = build_quiz_report(
                payload.sentences,
                payload.level,
                payload.durationS,
                settings,
                self.steps.llm,
                self.config.llmModel,
                f"job {job_id}",
            )
        except Exception as exc:
            raise PipelineError(f"quiz creation failed: {type(exc).__name__}", retryable=True) from None
        if build.model_failed:
            raise PipelineError("quiz creation failed: the model did not answer", retryable=True)
        return CreateQuizResult(quiz=build.quiz)

    def _build_level_result(self, job_id: str, job: JobEnvelope) -> EstimateLevelResult:
        try:
            payload = EstimateLevelPayload.model_validate(job.payload)
        except ValidationError:
            # The error text would contain transcript text: do not include it.
            raise PipelineError("invalid estimate_level job payload", retryable=False) from None
        self._stage_hook(job_id)("estimating_level")
        log.info("job %s: level estimate (%d sentences)", job_id, len(payload.sentences))
        estimate = estimate_level(
            self.steps.llm,
            payload.sentences,
            payload.metrics,
            runs=payload.levelEstimate.runs,
            max_words=payload.levelEstimate.maxWords,
            model=self.config.llmModel,
            log_prefix=f"job {job_id}",
        )
        if estimate is None:
            raise PipelineError("the model gave no valid level estimate", retryable=False)
        return EstimateLevelResult(levelEstimate=estimate)

    def _build_enrich_result(self, job_id: str, job: JobEnvelope) -> EnrichSentencesResult:
        """Translation and vocabulary of edited sentences (spec 005 R7). Same steps as a new
        lesson; word positions are those of each sentence's own text. A failed step gives
        `translationVi: null` / no vocabulary for its sentences; it never fails the job."""
        try:
            payload = EnrichSentencesPayload.model_validate(job.payload)
        except ValidationError:
            # The error text would contain transcript text: do not include it.
            raise PipelineError("invalid enrich_sentences job payload", retryable=False) from None
        texts = [s.text for s in payload.sentences]
        stage = self._stage_hook(job_id)
        stage("translating")
        log.info("job %s: translate %d sentence(s)", job_id, len(texts))
        translations = translate_sentences(texts, self.steps.llm, self.config.translationBatchSize)
        stage("vocabulary")
        log.info("job %s: vocabulary", job_id)
        vocab = extract_vocab(
            texts,
            self.steps.analyzer,
            self.steps.llm,
            zipf=self.steps.zipf,
            level=self.config.vocabLevel,
            batch_size=self.config.vocabBatchSize,
            max_per_sentence=self.config.vocabMaxPerSentence,
        )
        per_sentence: list[list[dict[str, Any]]] = [[] for _ in texts]
        for item in vocab:
            # every field set (cefr may be null): results are sent with exclude_unset
            per_sentence[item.segmentIdx].append(item.model_dump(mode="json", exclude={"segmentIdx"}))
        log.info(
            "job %s: %d of %d sentence(s) translated, %d vocabulary item(s)",
            job_id,
            sum(1 for t in translations if t is not None),
            len(texts),
            len(vocab),
        )
        return EnrichSentencesResult.model_validate(
            {
                "sentences": [
                    {
                        "segmentId": str(s.segmentId),
                        "translationVi": translations[i],
                        "vocab": per_sentence[i],
                    }
                    for i, s in enumerate(payload.sentences)
                ]
            }
        )

    def _stage_hook(self, job_id: str) -> Callable[[str], None]:
        def stage(name: str) -> None:
            self._set_current(self.current_job_id, self.current_job_type, name)
            # Best effort (spec 004 R8): a failed stage call never fails the job.
            try:
                self.client.post_stage(job_id, name)
            except Exception as exc:
                log.warning("job %s: stage %s not reported: %s", job_id, name, type(exc).__name__)

        return stage

    # -- api calls; Unauthorized stops the whole run (the cli reports it) --

    def _post_result(self, job_id: str, result: JobResult) -> bool:
        try:
            if isinstance(result, EstimateLevelResult):
                self.client.post_level_result(job_id, result)
            elif isinstance(result, EnrichSentencesResult):
                self.client.post_enrich_result(job_id, result)
            elif isinstance(result, ListYoutubeSourceResult):
                self.client.post_list_result(job_id, result)
            elif isinstance(result, CreateQuizResult):
                self.client.post_quiz_result(job_id, result)
            else:
                self.client.post_result(job_id, result)
        except Unauthorized:
            raise
        except ApiUnavailable as exc:
            log.error("job %s: cannot post the result, api unavailable: %s", job_id, exc)
            return False
        except Conflict as exc:
            log.warning("job %s: result not accepted, job no longer held by this device: %s", job_id, exc)
        except ValidationRejected as exc:
            log.error("job %s: result rejected by the api: %s", job_id, exc)
        except ApiError as exc:
            log.error("job %s: result post failed: %s", job_id, exc)
        else:
            log.info("job %s: result stored", job_id)
        return True

    def _post_fail(self, job_id: str, error: str, retryable: bool, code: str | None = None) -> bool:
        try:
            until = self.client.post_fail(job_id, error, retryable, code)
        except Unauthorized:
            raise
        except ApiUnavailable as exc:
            log.error("job %s: cannot report the failure, api unavailable: %s", job_id, exc)
            return False
        except ApiError as exc:
            log.error("job %s: fail post rejected: %s", job_id, exc)
        else:
            if code == "youtube_limited" and isinstance(until, datetime):
                self.counter.set_cooldown_until(until)
                log.warning("YouTube limits this machine; no YouTube job until %s", until.isoformat())
        return True


def _level_settings(job_id: str, value: Any) -> LevelEstimateSettings | None:
    """`levelEstimate` of a `transcribe` payload; None (step off) when missing or invalid."""
    if value is None:
        return None
    try:
        return LevelEstimateSettings.model_validate(value)
    except ValidationError:
        log.warning("job %s: invalid levelEstimate settings in the job payload; level step off", job_id)
        return None


def _quiz_settings(job_id: str, value: Any) -> QuizSettings | None:
    """`quiz` of a `transcribe*` payload; None (no quiz) when missing, invalid or disabled."""
    settings = parse_settings(value)
    if settings is None and value is not None:
        log.info("job %s: quiz off (settings disabled or invalid)", job_id)
    return settings


def _max_duration(limits: Any) -> float | None:
    """`limits.maxDurationS` from a job payload; None when missing or invalid."""
    try:
        return JobLimits.model_validate(limits).maxDurationS
    except ValidationError:
        return None
