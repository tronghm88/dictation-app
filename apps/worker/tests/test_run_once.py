"""T040: run-once orchestration — audio cleanup on every path (FR-017), daily limit N and
no parallel jobs (FR-016), result/fail mapping to the ingest contract."""

from __future__ import annotations

import json
import uuid
from datetime import date
from pathlib import Path

import pytest
from quiz_fakes import SETTINGS as QUIZ_SETTINGS
from quiz_fakes import FakeQuizLlm, is_quiz_prompt

from worker.api_client import ApiUnavailable, Conflict, DailyCapReached, ValidationRejected
from worker.config import WorkerConfig
from worker.models.ingest import EstimateLevelResult, JobEnvelope, TranscribeResult
from worker.pipeline.align import AlignedSegment, RawWord
from worker.pipeline.download import DownloadedAudio
from worker.pipeline.errors import PipelineError
from worker.pipeline.transcribe import AsrSegment
from worker.pipeline.vocab import TokenInfo
from worker.runner import CycleResult, PipelineSteps, Runner, hold_run_lock

TODAY = date(2026, 12, 8)


# ---- fakes -------------------------------------------------------------------------------


class FakeClient:
    def __init__(
        self,
        jobs: list[dict] | None = None,
        result_error: Exception | None = None,
        *,
        cap_after: int | None = None,
        stage_error: Exception | None = None,
    ) -> None:
        self.jobs = list(jobs or [])
        self.result_error = result_error
        self.cap_after = cap_after  # raise DailyCapReached after this many jobs were handed out
        self.stage_error = stage_error
        self.next_calls = 0
        self.handed_out = 0
        self.results: list[tuple[str, TranscribeResult]] = []
        self.level_results: list[tuple[str, EstimateLevelResult]] = []
        self.fails: list[tuple[str, str, bool]] = []
        self.fail_codes: list[str | None] = []
        self.stages: list[tuple[str, str]] = []
        self.types_asked: list[list[str]] = []
        self.cooldown_answer = None  # what post_fail returns (spec 006 cool-down)
        self.list_results: list = []
        self.quiz_results: list = []

    def next_job(self, types):
        self.types_asked.append(list(types))
        self.next_calls += 1
        if self.cap_after is not None and self.handed_out >= self.cap_after:
            raise DailyCapReached("cap", 204)
        # like the api: only a job of a type that was asked for
        index = next((i for i, j in enumerate(self.jobs) if j.get("type", "transcribe") in types), None)
        if index is None:
            return None
        self.handed_out += 1
        return JobEnvelope.model_validate(self.jobs.pop(index))

    def post_result(self, job_id, result):
        if self.result_error:
            raise self.result_error
        self.results.append((job_id, result))

    def post_level_result(self, job_id, result):
        if self.result_error:
            raise self.result_error
        self.level_results.append((job_id, result))

    def post_fail(self, job_id, error, retryable, code=None):
        self.fails.append((job_id, error, retryable))
        self.fail_codes.append(code)
        return self.cooldown_answer if code == "youtube_limited" else None

    def post_list_result(self, job_id, result):
        self.list_results.append((job_id, result))

    def post_quiz_result(self, job_id, result):
        if self.result_error:
            raise self.result_error
        self.quiz_results.append((job_id, result))

    def post_stage(self, job_id, stage):
        self.stages.append((job_id, stage))
        if self.stage_error:
            raise self.stage_error


class Tracker:
    """Shared state so fakes can check that only one job is active at a time."""

    def __init__(self) -> None:
        self.active = 0
        self.max_active = 0
        self.audio_paths: list[Path] = []


class FakeDownloader:
    def __init__(self, tracker: Tracker, error: Exception | None = None) -> None:
        self.tracker = tracker
        self.error = error
        self.max_durations: list[float | None] = []

    def download(
        self, youtube_id: str, dest_dir: Path, *, max_duration_s=None, on_stage=None
    ) -> DownloadedAudio:
        self.max_durations.append(max_duration_s)
        if on_stage:
            on_stage("checking")
            on_stage("downloading")
        self.tracker.active += 1
        self.tracker.max_active = max(self.tracker.max_active, self.tracker.active)
        path = dest_dir / "audio.wav"
        path.write_bytes(b"RIFF fake audio")
        self.tracker.audio_paths.append(path)
        if self.error:
            raise self.error
        return DownloadedAudio(path=path, title=f"Title {youtube_id}", duration_s=10.0)


class FakeTranscriber:
    def __init__(self, error: Exception | None = None) -> None:
        self.error = error

    def transcribe(self, audio_path: Path) -> list[AsrSegment]:
        assert audio_path.exists()
        if self.error:
            raise self.error
        return [AsrSegment(start=0.0, end=4.0, text="Hello there. I am 20 years old.")]


class FakeAligner:
    def __init__(self, tracker: Tracker, error: Exception | None = None, words: list[RawWord] | None = None):
        self.tracker = tracker
        self.error = error
        self.words = words

    def align(self, segments, audio_path: Path) -> list[AlignedSegment]:
        if self.error:
            self.tracker.active -= 1
            raise self.error
        words = self.words
        if words is None:
            words = [
                RawWord("Hello", 0.0, 0.4, 0.9),
                RawWord("there.", 0.5, 0.9, 0.2),
                RawWord("I", 1.0, 1.1, 0.9),
                RawWord("am", 1.2, 1.4, 0.9),
                RawWord("20", None, None, None),
                RawWord("years", 2.0, 2.4, 0.9),
                RawWord("old.", 2.5, 3.0, 0.9),
            ]
        self.tracker.active -= 1
        return [AlignedSegment(start=0.0, end=4.0, words=words)]


class FakeNer:
    def extract(self, texts: list[str]) -> list[list[str]]:
        return [["Hello"] if "Hello" in t else [] for t in texts]


class FakeLlm:
    def __init__(self, error: Exception | None = None, level_answer: str | Exception | None = None) -> None:
        self.error = error
        # answer to the level prompt (spec 004 R12); None: the level prompt is not expected
        self.level_answer = level_answer
        self.level_prompts: list[str] = []
        self.quiz = FakeQuizLlm()  # answers the listening-quiz prompts (spec 007)

    def complete(self, prompt: str, max_tokens: int | None = None) -> str:
        if self.error:
            raise self.error
        if is_quiz_prompt(prompt):
            return self.quiz.complete(prompt, max_tokens)
        if "Estimate the CEFR level" in prompt:
            self.level_prompts.append(prompt)
            if self.level_answer is None:
                raise ValueError("no level answer configured")
            if isinstance(self.level_answer, Exception):
                raise self.level_answer
            return self.level_answer
        items = json.loads(prompt[prompt.index("[{") : prompt.rindex("}]") + 2])
        if all("candidates" in it for it in items):  # vocabulary prompt
            return json.dumps(
                [
                    {
                        "idx": it["idx"],
                        "text": "years old",
                        "lemma": "years old",
                        "type": "collocation",
                        "pos": "ADJ",
                        "meaningEn": "of a given age",
                        "meaningVi": "tuổi",
                        "cefr": "A1",
                    }
                    for it in items
                    if "years old" in it["en"]
                ]
            )
        return json.dumps([{"idx": it["idx"], "vi": "dịch"} for it in items])


class FakeAnalyzer:
    def analyze(self, texts: list[str]) -> list[list[TokenInfo]]:
        return [
            [TokenInfo(w, w.lower(), "NOUN", False, w.isalpha(), False) for w in t.split()] for t in texts
        ]


def job(youtube_id: str = "dQw4w9WgXcQ", config: dict | None = None) -> dict:
    payload: dict = {"youtubeId": youtube_id}
    if config is not None:
        payload["config"] = config
    return {"jobId": str(uuid.uuid4()), "type": "transcribe", "attempt": 1, "payload": payload}


class Harness:
    def __init__(
        self, tmp_path: Path, *, jobs=None, limit: int | None = 1, delay_max: float = 0.0, **errors
    ) -> None:
        self.tmp_path = tmp_path
        self.tracker = Tracker()
        self.client = FakeClient(jobs if jobs is not None else [job()], errors.get("result_error"))
        self.steps = PipelineSteps(
            downloader=FakeDownloader(self.tracker, errors.get("download_error")),
            transcriber=FakeTranscriber(errors.get("transcribe_error")),
            aligner=FakeAligner(self.tracker, errors.get("align_error"), errors.get("words")),
            ner=FakeNer(),
            llm=FakeLlm(errors.get("llm_error")),
            analyzer=FakeAnalyzer(),
            zipf=lambda word: 2.0,
        )
        self.config = WorkerConfig.model_validate({"dailyVideoLimit": limit, "randomDelayMaxS": delay_max})
        self.sleeps: list[float] = []
        self.today = TODAY

    def runner(self, delay: bool = True) -> Runner:
        return Runner(
            self.client,
            self.steps,
            self.config,
            state_dir=self.tmp_path / "state",
            audio_root=self.tmp_path / "audio",
            sleep=self.sleeps.append,
            today=lambda: self.today,
            delay=delay,
        )

    def audio_left(self) -> list[Path]:
        root = self.tmp_path / "audio"
        return [p for p in root.rglob("*")] if root.exists() else []


# ---- audio cleanup (FR-017) --------------------------------------------------------------


def test_success_posts_result_and_deletes_audio(tmp_path):
    h = Harness(tmp_path)
    summary = h.runner().run_once()
    assert summary.processed == 1
    assert len(h.client.results) == 1 and h.client.fails == []
    assert h.tracker.audio_paths and not any(p.exists() for p in h.tracker.audio_paths)
    assert h.audio_left() == []


@pytest.mark.parametrize(
    "errors, retryable",
    [
        ({"download_error": PipelineError("video is private", retryable=False)}, False),
        ({"download_error": PipelineError("network down", retryable=True)}, True),
        ({"transcribe_error": RuntimeError("metal out of memory")}, True),
        ({"align_error": RuntimeError("align failed")}, True),
    ],
)
def test_pipeline_failure_posts_fail_and_deletes_audio(tmp_path, errors, retryable):
    h = Harness(tmp_path, **errors)
    h.runner().run_once()
    assert h.client.results == []
    assert len(h.client.fails) == 1
    _, message, was_retryable = h.client.fails[0]
    assert message
    assert was_retryable is retryable
    assert not any(p.exists() for p in h.tracker.audio_paths)
    assert h.audio_left() == []


@pytest.mark.parametrize(
    "error",
    [
        ApiUnavailable("down"),
        Conflict("not held", 409),
        ValidationRejected("bad body", 422),
    ],
)
def test_result_post_error_still_deletes_audio(tmp_path, error):
    h = Harness(tmp_path, result_error=error)
    h.runner().run_once()
    assert not any(p.exists() for p in h.tracker.audio_paths)
    assert h.audio_left() == []
    # the api owns the job state after a result call; the worker does not also call /fail
    assert h.client.fails == []


def test_unexpected_interrupt_still_deletes_audio(tmp_path):
    h = Harness(tmp_path, transcribe_error=KeyboardInterrupt())
    with pytest.raises(KeyboardInterrupt):
        h.runner().run_once()
    assert not any(p.exists() for p in h.tracker.audio_paths)
    assert h.audio_left() == []


def test_translation_failure_does_not_fail_the_job(tmp_path):
    h = Harness(tmp_path, llm_error=RuntimeError("llm crashed"))
    h.runner().run_once()
    assert h.client.fails == []
    (_, result) = h.client.results[0]
    assert all(s.translationVi is None for s in result.segments)
    body = result.model_dump(mode="json", exclude_unset=True)
    assert all("translationVi" in s and s["translationVi"] is None for s in body["segments"])


def test_translation_failure_also_gives_no_vocabulary_but_the_result_is_posted(tmp_path):
    h = Harness(tmp_path, llm_error=RuntimeError("llm crashed"))
    h.runner().run_once()
    (_, result) = h.client.results[0]
    assert result.vocabItems == []


def test_result_has_validated_vocabulary_with_word_positions_in_the_sentence(tmp_path):
    # T095: vocabulary step runs after translation; positions are words of the segment text
    h = Harness(tmp_path)
    h.runner().run_once()
    (_, result) = h.client.results[0]
    assert [(v.segmentIdx, v.text, v.type, v.wordFrom, v.wordTo, v.meaningVi) for v in result.vocabItems] == [
        (1, "years old", "collocation", 3, 4, "tuổi")
    ]


def test_no_words_is_a_non_retryable_failure(tmp_path):
    h = Harness(tmp_path, words=[])
    h.runner().run_once()
    assert h.client.results == []
    assert h.client.fails[0][2] is False
    assert h.audio_left() == []


def test_invalid_youtube_id_in_payload_is_non_retryable(tmp_path):
    h = Harness(tmp_path, jobs=[{**job(), "payload": {"youtubeId": "../../etc"}}])
    h.runner().run_once()
    assert h.client.fails and h.client.fails[0][2] is False
    assert h.tracker.audio_paths == []


# ---- result content ----------------------------------------------------------------------


def test_result_has_words_segments_translations_and_low_confidence(tmp_path):
    h = Harness(tmp_path)
    h.runner().run_once()
    (_, result) = h.client.results[0]
    assert result.title == "Title dQw4w9WgXcQ"
    assert result.durationS == 10.0
    assert [w.w for w in result.words][4] == "20" and result.words[4].interpolated
    texts = [s.text for s in result.segments]
    assert texts == ["Hello there.", "I am 20 years old."]
    first = result.segments[0]
    assert (first.idx, first.wordFrom, first.wordTo) == (0, 0, 1)
    assert [i.root for i in first.lowConfidenceWordIdx] == [1]  # "there." score 0.2 < 0.3 (default)
    assert [p.root for p in first.properNouns] == ["Hello"]
    assert first.translationVi == "dịch"
    assert result.pipelineVersion


def test_segmentation_config_from_job_payload_wins_over_worker_config(tmp_path):
    h = Harness(tmp_path, jobs=[job(config={"segmentation": {"maxWords": 2, "minWords": 1}})])
    h.runner().run_once()
    (_, result) = h.client.results[0]
    assert all(s.wordTo - s.wordFrom + 1 <= 2 for s in result.segments)


def test_low_confidence_threshold_from_job_payload(tmp_path):
    h = Harness(tmp_path, jobs=[job(config={"asr": {"lowConfidenceScore": 0.1}})])
    h.runner().run_once()
    (_, result) = h.client.results[0]
    assert all(not s.lowConfidenceWordIdx for s in result.segments)


def test_hallucinated_tail_is_dropped_before_segmentation(tmp_path):
    words = [
        RawWord("Hello", 0.0, 0.4, 0.9),
        RawWord("there.", 0.5, 0.9, 0.9),
        RawWord("How", 5.0, 5.2, 0.25),
        RawWord("are", 5.3, 5.4, 0.03),
        RawWord("you?", 5.5, 5.7, 0.1),
        RawWord("so", 10.2, 10.4, 0.9),  # starts after the 10 s audio
    ]
    h = Harness(tmp_path, words=words)
    h.runner().run_once()
    (_, result) = h.client.results[0]
    assert [w.w for w in result.words] == ["Hello", "there."]
    assert [s.text for s in result.segments] == ["Hello there."]
    assert result.durationS == 10.0


def test_tail_score_threshold_from_job_payload(tmp_path):
    words = [
        RawWord("Hello", 0.0, 0.4, 0.9),
        RawWord("there.", 0.5, 0.9, 0.9),
        RawWord("Bye.", 5.0, 5.2, 0.25),
    ]
    h = Harness(tmp_path, words=words, jobs=[job(config={"asr": {"tailMinMeanScore": 0.0}})])
    h.runner().run_once()
    (_, result) = h.client.results[0]
    assert [s.text for s in result.segments] == ["Hello there.", "Bye."]


def test_invalid_payload_config_falls_back_to_worker_config(tmp_path):
    h = Harness(tmp_path, jobs=[job(config={"segmentation": {"maxWords": "many"}})])
    h.runner().run_once()
    assert len(h.client.results) == 1


# ---- daily limit, random delay, one job at a time (FR-016) -----------------------------


def test_daily_limit_stops_after_n_jobs(tmp_path):
    h = Harness(tmp_path, jobs=[job(), job(), job()], limit=2)
    summary = h.runner().run_once()
    assert summary.processed == 2
    assert len(h.client.results) == 2
    assert len(h.client.jobs) == 1  # third job never claimed


def test_daily_limit_is_kept_across_runs_on_the_same_day(tmp_path):
    h = Harness(tmp_path, jobs=[job(), job()], limit=1)
    h.runner().run_once()
    calls = h.client.next_calls
    second = h.runner().run_once()
    assert second.processed == 0
    assert h.client.next_calls == calls  # did not even ask for a job


def test_daily_limit_resets_on_a_new_local_day(tmp_path):
    h = Harness(tmp_path, jobs=[job(), job()], limit=1)
    h.runner().run_once()
    h.today = date(2026, 12, 9)
    assert h.runner().run_once().processed == 1


def test_failed_job_counts_towards_the_daily_limit(tmp_path):
    h = Harness(tmp_path, jobs=[job(), job()], limit=1, transcribe_error=RuntimeError("x"))
    h.runner().run_once()
    assert h.runner().run_once().processed == 0


def test_zero_limit_claims_nothing(tmp_path):
    h = Harness(tmp_path, limit=0)
    h.runner().run_once()
    assert h.client.next_calls == 0


def test_empty_queue_does_not_count(tmp_path):
    h = Harness(tmp_path, jobs=[], limit=1)
    assert h.runner().run_once().processed == 0
    h.client.jobs = [job()]
    assert h.runner().run_once().processed == 1


def test_jobs_run_one_at_a_time(tmp_path):
    h = Harness(tmp_path, jobs=[job(), job(), job()], limit=3)
    h.runner().run_once()
    assert len(h.client.results) == 3
    assert h.tracker.max_active == 1


def test_second_run_while_one_is_active_does_nothing(tmp_path):
    h = Harness(tmp_path)
    with hold_run_lock(tmp_path / "state") as acquired:
        assert acquired
        summary = h.runner().run_once()
    assert summary.processed == 0
    assert summary.skipped == "another run is active"
    assert h.client.next_calls == 0


def test_random_delay_before_download(tmp_path):
    h = Harness(tmp_path, delay_max=600.0)
    h.runner().run_once()
    assert len(h.sleeps) == 1
    assert 0.0 <= h.sleeps[0] <= 600.0


def test_no_delay_option_skips_the_delay(tmp_path):
    h = Harness(tmp_path, delay_max=600.0)
    h.runner(delay=False).run_once()
    assert h.sleeps == []


def test_no_delay_when_queue_is_empty(tmp_path):
    h = Harness(tmp_path, jobs=[], delay_max=600.0)
    h.runner().run_once()
    assert h.sleeps == []


# ---- proper nouns and payload config helpers --------------------------------------------


def test_proper_nouns_are_trimmed_deduplicated_and_capped():
    from worker.pipeline.proper_nouns import clean_proper_nouns

    names = ["London.", "london", " Mr Smith ", "", "x" * 101] + [f"N{i}" for i in range(30)]
    cleaned = clean_proper_nouns(names)
    assert cleaned[:2] == ["London", "Mr Smith"]
    assert len(cleaned) == 20


def test_job_settings_merge_payload_over_worker_config():
    from worker.config import job_settings

    base = WorkerConfig.model_validate({"segmentation": {"pauseS": 0.8}})
    payload_config = {"segmentation": {"maxWords": 12}, "asr": {"lowConfidenceScore": 0.3}}
    seg, asr, fallback = job_settings(base, payload_config)
    assert (seg.pauseS, seg.maxWords, seg.maxSeconds, asr.lowConfidenceScore) == (0.8, 12, 15.0, 0.3)
    assert fallback is False
    assert job_settings(base, None)[2] is False
    assert job_settings(base, "nonsense")[2] is True


def test_quality_defaults_from_the_first_real_run():
    # spike T012 (asr_align.md): threshold measured on 1170 real words
    config = WorkerConfig()
    assert config.asr.lowConfidenceScore == 0.3
    assert config.asr.tailMinMeanScore == 0.3
    seg = config.segmentation.to_config()
    assert {"the", "a", "an", "of", "to", "in"} <= seg.no_cut_after


def test_boundary_settings_default_and_reach_the_segmentation_config():
    # #20261211-165505
    seg = WorkerConfig().segmentation
    assert (seg.cutPauseS, seg.tightGapS) == (0.15, 0.08)
    custom = WorkerConfig.model_validate({"segmentation": {"cutPauseS": 0.2}}).segmentation
    assert custom.to_config().cut_pause_s == 0.2


def test_tight_sentence_boundaries_are_logged_and_the_result_is_unchanged(tmp_path, caplog):
    # #20261211-165505: "there." ends at 0.9 s and "I" starts at 0.92 s
    words = [
        RawWord("Hello", 0.0, 0.4, 0.9),
        RawWord("there.", 0.5, 0.9, 0.9),
        RawWord("I", 0.92, 1.1, 0.9),
        RawWord("am", 1.2, 1.4, 0.9),
        RawWord("fine.", 1.5, 2.0, 0.9),
    ]
    h = Harness(tmp_path, words=words)
    with caplog.at_level("INFO", logger="worker.runner"):
        h.runner().run_once()
    (_, result) = h.client.results[0]
    assert [s.text for s in result.segments] == ["Hello there.", "I am fine."]
    assert result.segments[0].end == 0.9 and result.segments[1].start == 0.92
    warnings = [r.getMessage() for r in caplog.records if "tight" in r.getMessage()]
    assert len(warnings) == 1
    assert "1 of 1 sentence boundaries" in warnings[0] and "0 overlap" in warnings[0]
    assert "#0 0.020 s" in warnings[0]
    assert "there." not in warnings[0]  # transcript text is never logged


def test_no_boundary_warning_when_every_silence_is_long_enough(tmp_path, caplog):
    h = Harness(tmp_path)  # "there." ends at 0.9 s, "I" starts at 1.0 s
    with caplog.at_level("INFO", logger="worker.runner"):
        h.runner().run_once()
    assert not [r for r in caplog.records if "tight" in r.getMessage()]


def test_the_phrase_analyzer_sees_every_word_and_guides_the_cut(tmp_path):
    # #20261211-165505: with max 3 words "I am 20 years old." must be cut; the parser marks
    # "I | am" and "am | 20" as inside a phrase, so "I am 20" stays together
    from worker.pipeline.phrases import PhraseInfo

    class FakePhrases:
        def __init__(self) -> None:
            self.seen: list[list[str]] = []

        def analyze(self, words):
            self.seen.append(list(words))
            return PhraseInfo(inside=frozenset({2, 3}), clause_starts=frozenset())

    h = Harness(tmp_path, jobs=[job(config={"segmentation": {"maxWords": 3, "minWords": 1}})])
    h.steps.phrases = FakePhrases()
    h.runner().run_once()
    assert h.steps.phrases.seen == [["Hello", "there.", "I", "am", "20", "years", "old."]]
    (_, result) = h.client.results[0]
    assert [s.text for s in result.segments] == ["Hello there.", "I am 20", "years", "old."]


def test_longer_sentence_limits_by_default():
    # #20261211-165505: about 30 words or 15 s, so most spoken sentences stay whole
    seg = WorkerConfig().segmentation
    assert (seg.maxWords, seg.maxSeconds) == (30, 15.0)


def test_no_cut_after_words_from_config_are_lower_cased():
    seg = WorkerConfig.model_validate({"segmentation": {"noCutAfter": ["The", "OF"]}}).segmentation
    assert seg.to_config().no_cut_after == frozenset({"the", "of"})


# ---- 004 US2: length limit, api cap, stages, default limit (T038) ------------------------


def limited_job(max_duration_s: float) -> dict:
    data = job()
    data["payload"]["limits"] = {"maxDurationS": max_duration_s}
    return data


def test_job_limit_reaches_the_downloader(tmp_path):
    h = Harness(tmp_path, jobs=[limited_job(1800)])
    h.runner().run_once()
    assert h.steps.downloader.max_durations == [1800]
    assert len(h.client.results) == 1


def test_too_long_youtube_video_fails_with_code_too_long_before_download(tmp_path):
    import subprocess

    from worker.pipeline.download import YtDlpDownloader

    calls: list[list[str]] = []

    def tools(args, timeout):
        calls.append(list(args))
        assert "--skip-download" in args, "only the metadata call is allowed"
        return subprocess.CompletedProcess(list(args), 0, json.dumps({"title": "Long", "duration": 2700}), "")

    h = Harness(tmp_path, jobs=[limited_job(1800)])
    h.steps.downloader = YtDlpDownloader(runner=tools)
    h.runner().run_once()
    assert len(calls) == 1
    assert h.client.results == []
    assert h.client.fails[0][2] is False
    assert h.client.fail_codes == ["too_long"]
    assert h.audio_left() == []


def test_no_speech_fails_with_code_no_speech(tmp_path):
    h = Harness(tmp_path, words=[])
    h.runner().run_once()
    assert h.client.fail_codes == ["no_speech"]


def test_other_failures_send_no_code(tmp_path):
    h = Harness(tmp_path, download_error=PipelineError("network down", retryable=True))
    h.runner().run_once()
    assert h.client.fail_codes == [None]


def test_204_with_the_cap_header_ends_the_run(tmp_path):
    h = Harness(tmp_path, jobs=[job(), job(), job()], limit=5)
    h.client.cap_after = 1
    summary = h.runner().run_once()
    assert summary.processed == 1 and summary.cap_reached is True
    assert h.client.next_calls == 2  # no more claims after the cap answer
    assert len(h.client.jobs) == 2


def test_stage_calls_are_made_in_order(tmp_path):
    h = Harness(tmp_path)
    h.runner().run_once()
    job_ids = {job_id for job_id, _ in h.client.stages}
    assert len(job_ids) == 1
    assert [stage for _, stage in h.client.stages] == [
        "checking",
        "downloading",
        "transcribing",
        "aligning",
        "splitting",
        "translating",
        "vocabulary",
    ]


@pytest.mark.parametrize("error", [ApiUnavailable("down"), Conflict("not held", 409), RuntimeError("boom")])
def test_a_failing_stage_call_does_not_fail_the_job(tmp_path, error):
    h = Harness(tmp_path)
    h.client.stage_error = error
    h.runner().run_once()
    assert len(h.client.results) == 1 and h.client.fails == []
    assert len(h.client.stages) == 7


def test_daily_video_limit_default_is_no_limit():
    """fast 20261225-220000: only the api cap limits jobs unless the machine sets its own."""
    assert WorkerConfig().dailyVideoLimit is None
    assert WorkerConfig.model_validate({}).dailyVideoLimit is None


# ---- level estimate (spec 004 US7, T072) ---------------------------------------------------

LEVEL_ON = {"enabled": True, "runs": 1, "maxWords": 6000}
LEVEL_ANSWER = json.dumps(
    {
        "level": "A2",
        "confidence": "medium",
        "reasons": ["Câu ngắn, từ thông dụng."],
        "hardWords": ["years old"],
    },
    ensure_ascii=False,
)


def level_job(level: dict | None) -> dict:
    data = job()
    if level is not None:
        data["payload"]["levelEstimate"] = level
    return data


def sent_body(result) -> dict:
    # as the api client sends it (exclude_unset)
    return result.model_dump(mode="json", exclude_unset=True)


def test_level_step_runs_after_vocabulary_and_the_result_carries_the_estimate(tmp_path):
    h = Harness(tmp_path, jobs=[level_job(LEVEL_ON)])
    h.steps.llm.level_answer = LEVEL_ANSWER
    h.config = WorkerConfig.model_validate({"dailyVideoLimit": 1, "llmModel": "test-model"})
    h.runner().run_once()
    stages = [stage for _, stage in h.client.stages]
    assert stages[-2:] == ["vocabulary", "estimating_level"]
    assert len(h.steps.llm.level_prompts) == 1
    assert "Hello there." in h.steps.llm.level_prompts[0]
    assert h.client.fails == []
    body = sent_body(h.client.results[0][1])
    assert body["levelEstimate"] == {
        "level": "A2",
        "confidence": "medium",
        "reasons": ["Câu ngắn, từ thông dụng."],
        "hardWords": ["years old"],
        "metrics": {"wpm": 140.0, "meanWords": 3.5, "unclearShare": 0.5, "words": 7},
        "promptVersion": "level-v1",
        "model": "test-model",
    }


def test_level_runs_come_from_the_payload(tmp_path):
    h = Harness(tmp_path, jobs=[level_job({"enabled": True, "runs": 3, "maxWords": 6000})])
    h.steps.llm.level_answer = LEVEL_ANSWER
    h.runner().run_once()
    assert len(h.steps.llm.level_prompts) == 3
    assert sent_body(h.client.results[0][1])["levelEstimate"]["level"] == "A2"


@pytest.mark.parametrize("level", [None, {"enabled": False, "runs": 1, "maxWords": 6000}, {"enabled": "x"}])
def test_level_step_off_when_disabled_absent_or_invalid(tmp_path, level):
    h = Harness(tmp_path, jobs=[level_job(level)])
    h.steps.llm.level_answer = LEVEL_ANSWER
    h.runner().run_once()
    assert h.steps.llm.level_prompts == []
    assert "estimating_level" not in [stage for _, stage in h.client.stages]
    assert h.client.fails == []
    assert "levelEstimate" not in sent_body(h.client.results[0][1])


@pytest.mark.parametrize(
    "level_answer",
    [
        RuntimeError("metal out of memory"),
        "not JSON",
        LEVEL_ANSWER.replace('"level": "', '"level": "D'),  # level outside A1–C2
    ],
)
def test_a_level_error_or_invalid_answer_still_stores_the_lesson(tmp_path, level_answer):
    h = Harness(tmp_path, jobs=[level_job(LEVEL_ON)])
    h.steps.llm.level_answer = level_answer
    h.runner().run_once()
    assert h.client.fails == []
    assert len(h.client.results) == 1
    assert "levelEstimate" not in sent_body(h.client.results[0][1])


def test_an_unexpected_error_in_the_level_step_still_stores_the_lesson(tmp_path, monkeypatch):
    import worker.lesson

    def boom(*args, **kwargs):
        raise RuntimeError("bug")

    monkeypatch.setattr(worker.lesson, "estimate_level", boom)
    h = Harness(tmp_path, jobs=[level_job(LEVEL_ON)])
    h.runner().run_once()
    assert h.client.fails == [] and len(h.client.results) == 1
    assert "levelEstimate" not in sent_body(h.client.results[0][1])


def estimate_job(payload: dict | None = None) -> dict:
    if payload is None:
        payload = {
            "sentences": ["Hello there.", "I am 20 years old."],
            "metrics": {"wpm": 120.0, "meanWords": 3.5, "unclearShare": 0.0, "words": 7},
            "levelEstimate": {"runs": 1, "maxWords": 6000},
        }
    return {"jobId": str(uuid.uuid4()), "type": "estimate_level", "attempt": 1, "payload": payload}


def test_estimate_level_job_posts_only_the_level_estimate(tmp_path):
    h = Harness(tmp_path, jobs=[estimate_job()])
    h.steps.llm.level_answer = LEVEL_ANSWER
    h.config = WorkerConfig.model_validate({"dailyVideoLimit": 1, "llmModel": "test-model"})
    summary = h.runner().run_once()
    assert summary.processed == 1
    assert h.client.results == [] and h.client.fails == []
    assert h.tracker.audio_paths == []  # nothing downloaded
    (job_id, result) = h.client.level_results[0]
    body = sent_body(result)
    assert list(body) == ["levelEstimate"]
    assert body["levelEstimate"]["level"] == "A2"
    assert body["levelEstimate"]["metrics"] == {
        "wpm": 120.0,
        "meanWords": 3.5,
        "unclearShare": 0.0,
        "words": 7,
    }
    assert body["levelEstimate"]["model"] == "test-model"
    assert h.client.stages == [(job_id, "estimating_level")]
    assert "I am 20 years old." in h.steps.llm.level_prompts[0]
    assert h.audio_left() == []


@pytest.mark.parametrize("level_answer", ["not JSON", RuntimeError("metal")])
def test_estimate_level_job_without_a_valid_answer_fails_without_retry(tmp_path, level_answer):
    h = Harness(tmp_path, jobs=[estimate_job()])
    h.steps.llm.level_answer = level_answer
    h.runner().run_once()
    assert h.client.level_results == [] and h.client.results == []
    assert len(h.client.fails) == 1 and h.client.fails[0][2] is False


def test_estimate_level_job_with_an_invalid_payload_fails_without_retry(tmp_path):
    h = Harness(tmp_path, jobs=[estimate_job({"sentences": ["Hi."]})])
    h.runner().run_once()
    assert h.steps.llm.level_prompts == []
    assert h.client.fails[0][1] == "invalid estimate_level job payload"
    assert h.client.fails[0][2] is False


# ---- spec 006: job types, listing job, YouTube cool-down (T048, T059) --------------------

ALL_TYPES = [
    "transcribe",
    "transcribe_audio",
    "estimate_level",
    "enrich_sentences",
    "list_youtube_source",
    "create_quiz",
]
NO_YOUTUBE = ["transcribe_audio", "estimate_level", "enrich_sentences", "create_quiz"]


def test_asks_for_every_job_type_including_the_listing(tmp_path):
    h = Harness(tmp_path)
    h.runner().run_once()
    assert h.client.types_asked[0] == ALL_TYPES


def list_job(payload=None):
    return {
        "jobId": "0193a4c2-0000-7000-8000-0000000000f1",
        "type": "list_youtube_source",
        "attempt": 1,
        "payload": payload or {"sourceKind": "playlist", "sourceId": "PLabcdefghijKLMNOP", "maxItems": 5},
    }


class FakeLister:
    def __init__(self, error=None):
        self.error = error
        self.payloads = []

    def list_source(self, payload):
        from worker.models.ingest import ListYoutubeSourceResult

        self.payloads.append(payload)
        if self.error:
            raise self.error
        return ListYoutubeSourceResult(title="A list", truncated=False, items=[])


def test_a_listing_job_posts_the_list_result(tmp_path):
    h = Harness(tmp_path, jobs=[list_job()], limit=5)
    h.steps.lister = FakeLister()
    h.runner(delay=False).run_once()
    assert len(h.client.list_results) == 1 and h.client.fails == []
    assert h.steps.lister.payloads[0]["sourceKind"] == "playlist"


def test_a_listing_job_without_a_lister_fails_retryable(tmp_path):
    h = Harness(tmp_path, jobs=[list_job()], limit=5)
    h.runner(delay=False).run_once()
    assert h.client.fails[0][2] is True


def limited():
    return PipelineError("HTTP Error 429", retryable=True, code="youtube_limited")


def test_youtube_limited_stores_the_cooldown_and_asks_only_for_other_types(tmp_path):
    from datetime import UTC, datetime, timedelta

    h = Harness(tmp_path, jobs=[job(), job()], limit=5, download_error=limited())
    until = datetime.now(UTC) + timedelta(hours=24)
    h.client.cooldown_answer = until
    h.runner(delay=False).run_once()
    assert h.client.fail_codes == ["youtube_limited"]
    assert h.client.types_asked == [ALL_TYPES, NO_YOUTUBE]
    state = json.loads((tmp_path / "state" / "state.json").read_text(encoding="utf-8"))
    assert state["cooldownUntil"] == until.isoformat().replace("+00:00", "Z")
    # the daily counter keeps working next to it
    assert state["transcribeJobs"] == 1

    # a new run-once still honours it
    h.client.jobs = [job()]
    h.client.types_asked.clear()
    h.runner(delay=False).run_once()
    assert h.client.types_asked[0] == NO_YOUTUBE


def test_an_ended_cooldown_asks_for_everything_again(tmp_path):
    from datetime import UTC, datetime, timedelta

    h = Harness(tmp_path, jobs=[], limit=5)
    state = tmp_path / "state"
    state.mkdir()
    ended = (datetime.now(UTC) - timedelta(minutes=1)).isoformat().replace("+00:00", "Z")
    (state / "state.json").write_text(json.dumps({"cooldownUntil": ended}), encoding="utf-8")
    runner = h.runner(delay=False)
    runner.run_once()
    assert h.client.types_asked[0] == ALL_TYPES
    assert runner.cooldown_until() is None


def test_run_cycle_honours_the_cooldown_and_reports_it(tmp_path):
    from datetime import UTC, datetime, timedelta

    h = Harness(tmp_path, jobs=[job()], limit=5, download_error=limited())
    h.client.cooldown_answer = datetime.now(UTC) + timedelta(hours=1)
    runner = h.runner(delay=False)
    runner.run_cycle()
    runner.run_cycle()
    assert h.client.types_asked == [ALL_TYPES, NO_YOUTUBE]
    assert runner.cooldown_until() == h.client.cooldown_answer


# ---- listening quiz (spec 007, T021) ----------------------------------------------------

# the fake lesson is 10 s long, so the minimum length is turned off (4 questions)
QUIZ_ON = {**QUIZ_SETTINGS, "minDurationS": 0}


def quiz_transcribe_job(quiz) -> dict:
    data = level_job(None)
    data["payload"]["quiz"] = quiz
    return data


def quiz_job(**changes) -> dict:
    payload = {
        "level": "B2",
        "durationS": 300.0,
        "sentences": [
            {"idx": i, "start": i * 5.0, "end": i * 5.0 + 4, "text": f"Invented line {i} about a kite."}
            for i in range(60)
        ],
        "quiz": QUIZ_SETTINGS,
    }
    payload.update(changes)
    return {"jobId": str(uuid.uuid4()), "type": "create_quiz", "attempt": 1, "payload": payload}


def test_the_quiz_settings_of_a_transcribe_job_add_the_quiz_to_the_result(tmp_path):
    h = Harness(tmp_path, jobs=[quiz_transcribe_job(QUIZ_ON)])
    h.runner().run_once()
    body = sent_body(h.client.results[0][1])
    assert body["quiz"]["promptVersion"] == "quiz-v1"
    assert body["quiz"]["level"] == "B1"  # no level estimate in this job
    assert len(body["quiz"]["questions"]) == 4
    assert [stage for _, stage in h.client.stages][-2:] == ["vocabulary", "writing_quiz"]
    assert h.client.fails == []


@pytest.mark.parametrize(
    "quiz", [None, {**QUIZ_ON, "enabled": False}, {**QUIZ_ON, "maxWords": "many"}, {"enabled": True}, "on"]
)
def test_missing_or_invalid_quiz_settings_leave_the_job_as_before(tmp_path, quiz):
    h = Harness(tmp_path, jobs=[quiz_transcribe_job(quiz)])
    h.runner().run_once()
    assert "quiz" not in sent_body(h.client.results[0][1])
    assert h.steps.llm.quiz.token_limits == []
    assert "writing_quiz" not in [stage for _, stage in h.client.stages]
    assert h.client.fails == []


def test_a_create_quiz_job_posts_the_quiz_only(tmp_path):
    h = Harness(tmp_path, jobs=[quiz_job()])
    h.config = WorkerConfig.model_validate({"dailyVideoLimit": 1, "llmModel": "test-model"})
    h.runner().run_once()
    assert h.client.fails == [] and h.client.results == []
    job_id, result = h.client.quiz_results[0]
    body = sent_body(result)
    assert list(body) == ["quiz"]
    assert body["quiz"]["level"] == "B2"
    assert body["quiz"]["model"] == "test-model"
    assert len(body["quiz"]["questions"]) == 6
    assert h.client.stages == [(job_id, "writing_quiz")]
    assert h.audio_left() == []


def test_a_create_quiz_job_without_a_level_is_written_for_b1(tmp_path):
    h = Harness(tmp_path, jobs=[quiz_job(level=None)])
    h.runner().run_once()
    assert h.client.quiz_results[0][1].quiz.level.root == "B1"


def test_a_create_quiz_job_without_sentences_completes_with_no_questions(tmp_path):
    h = Harness(tmp_path, jobs=[quiz_job(sentences=[])])
    h.runner().run_once()
    assert h.client.quiz_results[0][1].quiz.questions == []
    assert h.client.fails == [] and h.steps.llm.quiz.token_limits == []


@pytest.mark.parametrize(
    "changes",
    [
        {"sentences": [{"idx": -1, "start": 0, "end": 1, "text": "secret kite line"}]},
        {"quiz": None},
        {"quiz": {**QUIZ_SETTINGS, "enabled": False}},
    ],
)
def test_an_invalid_or_switched_off_create_quiz_payload_fails_without_retry(tmp_path, changes, caplog):
    caplog.set_level("DEBUG")
    h = Harness(tmp_path, jobs=[quiz_job(**changes)])
    h.runner().run_once()
    ((_, error, retryable),) = h.client.fails
    assert retryable is False
    assert "kite" not in error and "kite" not in caplog.text
    assert h.client.quiz_results == []


def test_a_create_quiz_job_is_retried_when_the_model_does_not_work(tmp_path, caplog):
    caplog.set_level("DEBUG")
    h = Harness(tmp_path, jobs=[quiz_job()], llm_error=RuntimeError("secret kite line"))
    h.runner().run_once()
    ((_, error, retryable),) = h.client.fails
    assert retryable is True
    assert "kite" not in error and "kite" not in caplog.text
    assert h.client.quiz_results == []


def test_an_unexpected_quiz_error_is_retried_and_its_message_is_not_passed_on(tmp_path, caplog, monkeypatch):
    def broken(*args, **kwargs):
        raise ValueError("secret kite line")

    monkeypatch.setattr("worker.runner.build_quiz_report", broken)
    caplog.set_level("DEBUG")
    h = Harness(tmp_path, jobs=[quiz_job()])
    h.runner().run_once()
    ((_, error, retryable),) = h.client.fails
    assert retryable is True and "ValueError" in error
    assert "kite" not in error and "kite" not in caplog.text


# ---- fast 20261225-121500: "dailyVideoLimit": null means no machine limit --------------------


def test_daily_video_limit_null_means_no_limit(tmp_path):
    assert WorkerConfig.model_validate({"dailyVideoLimit": None}).dailyVideoLimit is None
    h = Harness(tmp_path, jobs=[job(), job(), job()], limit=None)
    assert h.runner().run_once().processed == 3
    h2 = Harness(tmp_path / "b", jobs=[job(), job()], limit=None)
    runner = h2.runner(delay=False)
    assert runner.run_cycle() is CycleResult.JOB_DONE
    assert runner.run_cycle() is CycleResult.JOB_DONE


def test_without_a_machine_limit_the_worker_claims_past_50_jobs(tmp_path):
    """fast 20261225-220000: no `dailyVideoLimit` key → only the api cap can stop the worker."""
    h = Harness(tmp_path, jobs=[job()])
    h.config = WorkerConfig.model_validate({"randomDelayMaxS": 0})
    runner = h.runner(delay=False)
    for _ in range(50):
        runner.counter.increment()
    assert runner.run_cycle() is CycleResult.JOB_DONE
