"""`worker run-once`: one scheduled cycle (PRD §7, FR-016, FR-017, Principle VI).

1. Take a file lock so two runs never overlap (launchd may start a run while one is active).
2. Stop if this machine already took `dailyVideoLimit` transcribe jobs today (local day).
3. Claim jobs one at a time; for each job: random delay → download → transcribe → align →
   segment → proper nouns → translate → vocabulary → `POST result` (or `POST fail`).
4. The job's audio folder is deleted in a `finally` block on success and on every failure.

A claimed job counts towards the daily limit even when it fails (it may have touched YouTube).
"""

from __future__ import annotations

import fcntl
import json
import logging
import random
import shutil
import tempfile
import time
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Protocol

from worker import __version__
from worker.api_client import ApiError, ApiUnavailable, Conflict, Unauthorized, ValidationRejected
from worker.config import WorkerConfig, job_settings
from worker.models.ingest import JobEnvelope, Segment, TranscribeResult
from worker.pipeline.align import Aligner, finalize_words, low_confidence_indexes
from worker.pipeline.download import Downloader, validate_youtube_id
from worker.pipeline.errors import PipelineError
from worker.pipeline.phrases import PhraseAnalyzer
from worker.pipeline.proper_nouns import ProperNounExtractor, extract_all
from worker.pipeline.segment import split_sentences, tight_boundaries
from worker.pipeline.tail import drop_hallucinated_tail
from worker.pipeline.transcribe import Transcriber
from worker.pipeline.translate import LlmClient, translate_sentences
from worker.pipeline.vocab import Analyzer, Zipf, extract_vocab, wordfreq_zipf

PIPELINE_VERSION = f"worker-{__version__}"
JOB_TYPES = ("transcribe",)
LOCK_FILE = "run.lock"
STATE_FILE = "state.json"

log = logging.getLogger(__name__)


class JobSource(Protocol):
    def next_job(self, types: Sequence[str]) -> JobEnvelope | None: ...

    def post_result(self, job_id: str, result: TranscribeResult) -> None: ...

    def post_fail(self, job_id: str, error: str, retryable: bool) -> None: ...


@dataclass
class PipelineSteps:
    downloader: Downloader
    transcriber: Transcriber
    aligner: Aligner
    ner: ProperNounExtractor
    llm: LlmClient
    analyzer: Analyzer
    zipf: Zipf = wordfreq_zipf
    # None: long sentences are cut without the parser (#20261211-165505)
    phrases: PhraseAnalyzer | None = None


@dataclass
class RunSummary:
    processed: int = 0
    skipped: str | None = None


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

    def count(self) -> int:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return 0
        if not isinstance(data, dict) or data.get("date") != self.today().isoformat():
            return 0
        value = data.get("transcribeJobs")
        return value if isinstance(value, int) and value >= 0 else 0

    def increment(self) -> None:
        data = {"date": self.today().isoformat(), "transcribeJobs": self.count() + 1}
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data) + "\n", encoding="utf-8")
        tmp.replace(self.path)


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

    def run_once(self) -> RunSummary:
        with hold_run_lock(self.state_dir) as acquired:
            if not acquired:
                log.info("another run is active; exiting")
                return RunSummary(skipped="another run is active")
            return self._run()

    def _run(self) -> RunSummary:
        limit = self.config.dailyVideoLimit
        done = self.counter.count()
        if done >= limit:
            log.info("daily limit reached (%d of %d); exiting", done, limit)
            return RunSummary(skipped="daily limit reached")
        summary = RunSummary()
        while done + summary.processed < limit:
            job = self.client.next_job(JOB_TYPES)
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
        log.info("job %s: start (attempt %d)", job_id, job.attempt)
        if self.audio_root is not None:
            self.audio_root.mkdir(parents=True, exist_ok=True)
        work_dir = Path(tempfile.mkdtemp(prefix="dictation-job-", dir=self.audio_root))
        try:
            try:
                result = self._build_result(job_id, job, work_dir)
            except PipelineError as exc:
                log.warning("job %s: failed (retryable=%s): %s", job_id, exc.retryable, exc)
                return self._post_fail(job_id, str(exc), exc.retryable)
            except Exception as exc:
                log.exception("job %s: unexpected error", job_id)
                return self._post_fail(job_id, f"{type(exc).__name__}: {exc}", True)
            return self._post_result(job_id, result)
        finally:
            shutil.rmtree(work_dir, ignore_errors=True)
            log.info("job %s: audio deleted", job_id)

    def _build_result(self, job_id: str, job: JobEnvelope, work_dir: Path) -> TranscribeResult:
        youtube_id = validate_youtube_id(job.payload.get("youtubeId"))
        seg_settings, asr_settings, fallback = job_settings(self.config, job.payload.get("config"))
        if fallback:
            log.warning("job %s: invalid config in the job payload; using the worker config", job_id)

        if self.delay and self.config.randomDelayMaxS > 0:
            wait = self._rng.uniform(0, self.config.randomDelayMaxS)
            log.info("job %s: random delay %.0f s before download", job_id, wait)
            self._sleep(wait)

        started = time.monotonic()
        log.info("job %s: download", job_id)
        audio = self.steps.downloader.download(youtube_id, work_dir)
        log.info("job %s: transcribe (%.0f s audio)", job_id, audio.duration_s or 0.0)
        asr = self.steps.transcriber.transcribe(audio.path)
        log.info("job %s: align", job_id)
        aligned = self.steps.aligner.align(asr, audio.path)
        seg_config = seg_settings.to_config()
        all_words = finalize_words(aligned)
        words = drop_hallucinated_tail(
            all_words, audio.duration_s, seg_config, min_mean_score=asr_settings.tailMinMeanScore
        )
        if len(words) < len(all_words):
            dropped = " ".join(w.w for w in all_words[len(words) :])[:200]
            log.info(
                "job %s: dropped %d trailing words (no audio support): %s",
                job_id,
                len(all_words) - len(words),
                dropped,
            )
        if not words:
            raise PipelineError("no speech was recognised in the audio", retryable=False)

        phrases = self.steps.phrases.analyze([w.w for w in words]) if self.steps.phrases else None
        spans = split_sentences(words, seg_config, phrases)
        tight = tight_boundaries(spans, seg_settings.tightGapS)
        if tight:
            examples = ", ".join(f'#{b.idx} {b.gap:.3f} s "{b.before} | {b.after}"' for b in tight[:5])
            log.warning(
                "job %s: %d of %d sentence boundaries are tight (< %.2f s), %d overlap: %s",
                job_id,
                len(tight),
                len(spans) - 1,
                seg_settings.tightGapS,
                sum(1 for b in tight if b.overlap),
                examples,
            )
        texts = [s.text for s in spans]
        log.info("job %s: proper nouns and translation (%d sentences)", job_id, len(texts))
        proper_nouns = extract_all(self.steps.ner, texts)
        translations = translate_sentences(texts, self.steps.llm, self.config.translationBatchSize)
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

        segments = [
            Segment(
                idx=i,
                start=span.start,
                end=span.end,
                text=span.text,
                translationVi=translations[i],
                wordFrom=span.word_from,
                wordTo=span.word_to,
                speechRate=span.speech_rate,
                lowConfidenceWordIdx=low_confidence_indexes(
                    words, span.word_from, span.word_to, asr_settings.lowConfidenceScore
                ),
                properNouns=proper_nouns[i],
            )
            for i, span in enumerate(spans)
        ]
        log.info(
            "job %s: %d words, %d sentences, %d translated, %d vocabulary items, %.0f s",
            job_id,
            len(words),
            len(segments),
            sum(1 for t in translations if t is not None),
            len(vocab),
            time.monotonic() - started,
        )
        return TranscribeResult(
            pipelineVersion=PIPELINE_VERSION,
            title=audio.title,
            durationS=max(audio.duration_s or 0.0, words[-1].end),
            words=words,
            segments=segments,
            vocabItems=vocab,
        )

    # -- api calls; Unauthorized stops the whole run (the cli reports it) --

    def _post_result(self, job_id: str, result: TranscribeResult) -> bool:
        try:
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

    def _post_fail(self, job_id: str, error: str, retryable: bool) -> bool:
        try:
            self.client.post_fail(job_id, error, retryable)
        except Unauthorized:
            raise
        except ApiUnavailable as exc:
            log.error("job %s: cannot report the failure, api unavailable: %s", job_id, exc)
            return False
        except ApiError as exc:
            log.error("job %s: fail post rejected: %s", job_id, exc)
        return True
