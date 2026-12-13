"""Build lesson data from one local audio file (spec 002 T019).

Everything after the audio is on disk: transcribe → align → drop a hallucinated tail →
segment → proper nouns → translate → vocabulary → `TranscribeResult`. Used by `Runner` for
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
from worker.models.ingest import Segment, TranscribeResult
from worker.pipeline.align import Aligner, finalize_words, low_confidence_indexes
from worker.pipeline.convert import Converter
from worker.pipeline.download import Downloader
from worker.pipeline.errors import PipelineError
from worker.pipeline.phrases import PhraseAnalyzer
from worker.pipeline.proper_nouns import ProperNounExtractor, extract_all
from worker.pipeline.segment import split_sentences, tight_boundaries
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
) -> TranscribeResult:
    """Lesson data for the audio at `audio_path`. `steps.downloader` is not used.

    Raises `PipelineError` (not retryable, code `no_speech`) when no speech is recognised.
    `log_prefix` starts every log line, for example `job <id>`. `on_stage` is called with the
    job stage names of spec 004 data-model §3 (`transcribing` … `vocabulary`) as each step starts.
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
    tight = tight_boundaries(spans, seg_settings.tightGapS)
    if tight:
        examples = ", ".join(f'#{b.idx} {b.gap:.3f} s "{b.before} | {b.after}"' for b in tight[:5])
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
    log.info(
        "%s: %d words, %d sentences, %d translated, %d vocabulary items, %.0f s",
        log_prefix,
        len(words),
        len(segments),
        sum(1 for t in translations if t is not None),
        len(vocab),
        time.monotonic() - started,
    )
    return TranscribeResult(
        pipelineVersion=PIPELINE_VERSION,
        title=title,
        durationS=max(duration_s or 0.0, words[-1].end),
        words=words,
        segments=segments,
        vocabItems=vocab,
    )
