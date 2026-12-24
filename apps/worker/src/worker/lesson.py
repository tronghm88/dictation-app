"""Build lesson data from one local audio file (spec 002 T019).

Everything after the audio is on disk: transcribe → align → drop a hallucinated tail →
segment → proper nouns → translate → vocabulary → CEFR level estimate (spec 004 R12, when
asked) → listening quiz (spec 007 R2, when asked) → `TranscribeResult`. Used by `Runner` for
YouTube jobs; the audio-file import and `transcribe_audio` jobs reuse it (spec 002).

Runs locally only: audio and transcripts never leave the worker (constitution Principle I).
"""

from __future__ import annotations

import logging
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from worker import __version__
from worker.config import AsrSettings, SegmentationSettings, WorkerConfig
from worker.models.ingest import (
    LevelEstimate,
    LevelEstimateSettings,
    QuizResult,
    QuizSettings,
    Segment,
    TranscribeResult,
    Word,
)
from worker.pipeline.align import SAMPLE_RATE, Aligner, SampleLoader, finalize_words, low_confidence_indexes
from worker.pipeline.boundary import trim_sentence_ends
from worker.pipeline.convert import Converter
from worker.pipeline.download import Downloader
from worker.pipeline.errors import PipelineError
from worker.pipeline.level import estimate_level
from worker.pipeline.level_metrics import compute_metrics
from worker.pipeline.list_source import Lister
from worker.pipeline.phrases import PhraseAnalyzer
from worker.pipeline.proper_nouns import ProperNounExtractor, extract_all
from worker.pipeline.quiz import build_quiz_report
from worker.pipeline.segment import SegmentSpan, split_sentences, tight_boundaries
from worker.pipeline.tail import drop_hallucinated_tail
from worker.pipeline.transcribe import Transcriber
from worker.pipeline.translate import LlmClient, translate_sentences
from worker.pipeline.vocab import Analyzer, Zipf, extract_vocab, wordfreq_zipf

PIPELINE_VERSION = f"worker-{__version__}"

log = logging.getLogger(__name__)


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
    # ffprobe / ffmpeg for audio files (spec 002); None when only YouTube jobs run
    converter: Converter | None = None
    # yt-dlp flat listing of a playlist or channel (spec 006 R3); None: listing jobs fail retryable
    lister: Lister | None = None
    # audio samples for trimming the silence at the end of tight sentences (pipeline/boundary.py);
    # None: sentences keep the end alignment gave them
    samples: SampleLoader | None = None


StageHook = Callable[[str], None]


def build_lesson(
    audio_path: Path,
    duration_s: float | None,
    title: str | None,
    seg_settings: SegmentationSettings,
    asr_settings: AsrSettings,
    steps: PipelineSteps,
    config: WorkerConfig,
    log_prefix: str,
    on_stage: StageHook | None = None,
    level: LevelEstimateSettings | None = None,
    quiz: QuizSettings | None = None,
) -> TranscribeResult:
    """Lesson data for the audio at `audio_path`. `steps.downloader` is not used.

    Raises `PipelineError` (not retryable, code `no_speech`) when no speech is recognised.
    `log_prefix` starts every log line, for example `job <id>`. `on_stage` is called with the
    job stage names of spec 004 data-model §3 (`transcribing` … `estimating_level`) as each step
    starts. With `level.enabled`, the level step runs after vocabulary; it never fails the lesson
    (no valid estimate → the result has no `levelEstimate`). With `quiz.enabled`, the listening
    quiz is written last, for the estimated level or B1; it never fails the lesson either (the
    result then has no `quiz`, and the api asks for it later with a `create_quiz` job).
    """

    def stage(name: str) -> None:
        if on_stage is not None:
            on_stage(name)

    started = time.monotonic()
    log.info("%s: transcribe (%.0f s audio)", log_prefix, duration_s or 0.0)
    stage("transcribing")
    asr = steps.transcriber.transcribe(audio_path)
    log.info("%s: align", log_prefix)
    stage("aligning")
    aligned = steps.aligner.align(asr, audio_path)
    seg_config = seg_settings.to_config()
    all_words = finalize_words(aligned)
    words = drop_hallucinated_tail(
        all_words, duration_s, seg_config, min_mean_score=asr_settings.tailMinMeanScore
    )
    if len(words) < len(all_words):
        dropped = " ".join(w.w for w in all_words[len(words) :])[:200]
        log.info(
            "%s: dropped %d trailing words (no audio support): %s",
            log_prefix,
            len(all_words) - len(words),
            dropped,
        )
    if not words:
        raise PipelineError("no speech was recognised in the audio", retryable=False, code="no_speech")

    stage("splitting")
    phrases = steps.phrases.analyze([w.w for w in words]) if steps.phrases else None
    spans = split_sentences(words, seg_config, phrases)
    words, spans = trim_ends(audio_path, words, spans, seg_settings, steps, log_prefix)
    tight = tight_boundaries(spans, seg_settings.tightGapS)
    if tight:
        # Only positions and gaps: transcript text is never logged.
        examples = ", ".join(f"#{b.idx} {b.gap:.3f} s" for b in tight[:5])
        log.warning(
            "%s: %d of %d sentence boundaries are tight (< %.2f s), %d overlap: %s",
            log_prefix,
            len(tight),
            len(spans) - 1,
            seg_settings.tightGapS,
            sum(1 for b in tight if b.overlap),
            examples,
        )
    texts = [s.text for s in spans]
    log.info("%s: proper nouns and translation (%d sentences)", log_prefix, len(texts))
    stage("translating")
    proper_nouns = extract_all(steps.ner, texts)
    translations = translate_sentences(texts, steps.llm, config.translationBatchSize)
    log.info("%s: vocabulary", log_prefix)
    stage("vocabulary")
    vocab = extract_vocab(
        texts,
        steps.analyzer,
        steps.llm,
        zipf=steps.zipf,
        level=config.vocabLevel,
        batch_size=config.vocabBatchSize,
        max_per_sentence=config.vocabMaxPerSentence,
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
    estimate = None
    if level is not None and level.enabled:
        stage("estimating_level")
        estimate = run_level_step(words, segments, level, steps.llm, config, log_prefix)
    lesson_duration = max(duration_s or 0.0, words[-1].end)
    questions = None
    if quiz is not None and quiz.enabled:
        stage("writing_quiz")
        level_name = estimate.level.root if estimate else None
        questions = run_quiz_step(segments, level_name, lesson_duration, quiz, steps.llm, config, log_prefix)
    log.info(
        "%s: %d words, %d sentences, %d translated, %d vocabulary items, level %s, %.0f s",
        log_prefix,
        len(words),
        len(segments),
        sum(1 for t in translations if t is not None),
        len(vocab),
        estimate.level.root if estimate else "-",
        time.monotonic() - started,
    )
    result = TranscribeResult(
        pipelineVersion=PIPELINE_VERSION,
        title=title,
        durationS=lesson_duration,
        words=words,
        segments=segments,
        vocabItems=vocab,
    )
    if estimate is not None:
        # Set only when made: results are sent with exclude_unset, so no `levelEstimate: null`.
        result.levelEstimate = estimate
    if questions is not None:
        result.quiz = questions
    return result


def trim_ends(
    audio_path: Path,
    words: list[Word],
    spans: list[SegmentSpan],
    seg_settings: SegmentationSettings,
    steps: PipelineSteps,
    log_prefix: str,
) -> tuple[list[Word], list[SegmentSpan]]:
    """Cut the pause alignment gave to the last word of tight sentences. Never raises."""
    config = seg_settings.to_end_trim_config()
    if steps.samples is None or config.max_gap_s <= 0 or len(spans) < 2:
        return words, spans
    try:
        samples = steps.samples(audio_path)
        new_words, new_spans = trim_sentence_ends(words, spans, samples, SAMPLE_RATE, config)
    except Exception as exc:  # a better end is optional: the lesson must not fail for it
        log.warning("%s: sentence ends not trimmed: %s", log_prefix, type(exc).__name__)
        return words, spans
    trimmed = [
        round(old.end - new.end, 3) for old, new in zip(spans, new_spans, strict=True) if new.end < old.end
    ]
    if trimmed:
        log.info(
            "%s: trimmed the end of %d of %d sentences (mean %.2f s, max %.2f s)",
            log_prefix,
            len(trimmed),
            len(spans),
            sum(trimmed) / len(trimmed),
            max(trimmed),
        )
    return new_words, new_spans


def run_level_step(
    words: list[Word],
    segments: list[Segment],
    settings: LevelEstimateSettings,
    llm: LlmClient,
    config: WorkerConfig,
    log_prefix: str,
) -> LevelEstimate | None:
    """Level estimate of a built lesson (spec 004 R12). Never raises: any error → None."""
    log.info("%s: level estimate (%d run(s))", log_prefix, settings.runs)
    try:
        return estimate_level(
            llm,
            [s.text for s in segments],
            compute_metrics(words, segments),
            runs=settings.runs,
            max_words=settings.maxWords,
            model=config.llmModel,
            log_prefix=log_prefix,
        )
    except Exception as exc:  # the level step never fails the lesson (FR-040)
        log.warning("%s: level estimate failed: %s", log_prefix, type(exc).__name__)
        return None


def run_quiz_step(
    segments: list[Segment],
    level: str | None,
    duration_s: float,
    settings: QuizSettings,
    llm: LlmClient,
    config: WorkerConfig,
    log_prefix: str,
) -> QuizResult | None:
    """The listening quiz of a built lesson (spec 007 R2). Never raises. None when it could not
    be made (any error, or the model did not work); an empty quiz means the lesson has none."""
    try:
        build = build_quiz_report(segments, level, duration_s, settings, llm, config.llmModel, log_prefix)
    except Exception as exc:  # the quiz never fails the lesson (FR-014); the message may hold text
        log.warning("%s: quiz failed: %s", log_prefix, type(exc).__name__)
        return None
    if build.model_failed:
        log.warning("%s: quiz not made: the model did not answer", log_prefix)
        return None
    return build.quiz
