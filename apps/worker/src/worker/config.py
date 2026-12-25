"""Non-secret worker settings.

The api base URL comes from the `DICTATION_API_URL` environment variable, or from
`~/Library/Application Support/dictation-worker/config.json` (written by `worker register`).
The device token is NEVER stored here; it lives in the macOS Keychain (see api_client).
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from worker.pipeline.boundary import EndTrimConfig
from worker.pipeline.segment import SegmentationConfig

ENV_API_URL = "DICTATION_API_URL"
DEFAULT_CONFIG_DIR = Path.home() / "Library" / "Application Support" / "dictation-worker"
CONFIG_FILE = "config.json"


@dataclass(frozen=True)
class Settings:
    api_url: str | None


def _config_path(config_dir: Path | None) -> Path:
    return (config_dir or DEFAULT_CONFIG_DIR) / CONFIG_FILE


def load_settings(config_dir: Path | None = None) -> Settings:
    env_url = os.environ.get(ENV_API_URL)
    if env_url:
        return Settings(api_url=env_url.rstrip("/"))
    path = _config_path(config_dir)
    if path.exists():
        data = json.loads(path.read_text(encoding="utf-8"))
        url = data.get("apiUrl")
        return Settings(api_url=url.rstrip("/") if isinstance(url, str) and url else None)
    return Settings(api_url=None)


def save_api_url(api_url: str, config_dir: Path | None = None) -> Path:
    """Save the api base URL (non-secret) so later commands can find it."""
    path = _config_path(config_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    data: dict[str, object] = {}
    if path.exists():
        data = json.loads(path.read_text(encoding="utf-8"))
    data["apiUrl"] = api_url.rstrip("/")
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    return path


# ---- pipeline settings (Principle VII) ----------------------------------------------------
#
# Read from the same non-secret config.json (keys in camelCase). Defaults for segmentation, ASR
# threshold and the daily limit match data-model.md §7. Model names have NO default where a
# spike decides them (asrModel: T012, llmModel: T013): `worker run-once` refuses to start
# until they are set. The api may send `segmentation` / `asr` in the job payload `config`;
# those values win over this file for that job (see `job_settings`).

DEFAULT_LOG_DIR = Path.home() / "Library" / "Logs" / "dictation-worker"


class SegmentationSettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    pauseS: float = Field(default=0.6, gt=0)
    # #20261211-165505: about 30 words or 15 s, so most spoken sentences stay whole (was 15 / 8)
    maxWords: int = Field(default=30, ge=1)
    maxSeconds: float = Field(default=15.0, gt=0)
    minWords: int = Field(default=3, ge=1)
    # #20261211-165505: among cuts of the same kind prefer one with this much silence;
    # boundaries with less silence than tightGapS are logged after splitting.
    cutPauseS: float = Field(default=0.15, ge=0)
    tightGapS: float = Field(default=0.08, ge=0)
    # pipeline/boundary.py: at a boundary with less silence than endTrimMaxGapS, the last word of
    # the sentence ends endTrimTailS after its last frame louder than endTrimSilenceDb below its
    # loudest frame (alignment gives the pause to that word). endTrimMaxGapS 0 turns it off.
    endTrimMaxGapS: float = Field(default=0.05, ge=0)
    endTrimSilenceDb: float = Field(default=-20.0, lt=0)
    endTrimTailS: float = Field(default=0.04, ge=0)
    endTrimMinWordS: float = Field(default=0.08, ge=0)
    connectors: list[str] | None = None  # None = built-in English list (pipeline/segment.py)
    noCutAfter: list[str] | None = None  # None = built-in English list (pipeline/segment.py)

    def to_config(self) -> SegmentationConfig:
        extra: dict[str, frozenset[str]] = {}
        if self.connectors is not None:
            extra["connectors"] = frozenset(c.lower() for c in self.connectors)
        if self.noCutAfter is not None:
            extra["no_cut_after"] = frozenset(c.lower() for c in self.noCutAfter)
        return SegmentationConfig(
            pause_s=self.pauseS,
            max_words=self.maxWords,
            max_seconds=self.maxSeconds,
            min_words=self.minWords,
            cut_pause_s=self.cutPauseS,
            **extra,
        )

    def to_end_trim_config(self) -> EndTrimConfig:
        return EndTrimConfig(
            max_gap_s=self.endTrimMaxGapS,
            silence_db=self.endTrimSilenceDb,
            tail_s=self.endTrimTailS,
            min_word_s=self.endTrimMinWordS,
        )


class AsrSettings(BaseModel):
    model_config = ConfigDict(extra="ignore")

    # Spike T012 (spikes/asr_align.md): on 1170 real words, 0.5 faded a word in 52 of 144
    # sentences; 0.3 (about the 2nd percentile of word scores) fades 18 of 143.
    lowConfidenceScore: float = Field(default=0.3, ge=0, le=1)
    # A trailing sentence whose mean word score is below this is dropped as a Whisper
    # hallucination (pipeline/tail.py). 0 turns the rule off.
    tailMinMeanScore: float = Field(default=0.3, ge=0, le=1)


class ServeSettings(BaseModel):
    """`worker serve` idle wait (spec 006 research R2): `pollMinS` after a job or at start,
    doubled after each empty answer up to `pollMaxS`. `pollMaxS` <= 120 keeps SC-003 (a new job
    starts within 2 minutes)."""

    model_config = ConfigDict(extra="ignore")

    pollMinS: float = Field(default=60.0, ge=10, le=3600)
    pollMaxS: float = Field(default=120.0, ge=10, le=3600)

    @model_validator(mode="after")
    def _check_order(self) -> ServeSettings:
        if self.pollMaxS < self.pollMinS:
            raise ValueError("serve.pollMaxS must be at least serve.pollMinS")
        return self


DEFAULT_AUDIO_EXTENSIONS = [".mp3", ".m4a", ".wav", ".aac", ".ogg", ".flac"]
_EXTENSION = re.compile(r"^\.[a-z0-9]{1,10}$")


class WorkerConfig(BaseModel):
    model_config = ConfigDict(extra="ignore")

    # Optional machine limit for claimed jobs per local day (spec 004 R7). Missing or `null` = no
    # machine limit: only the api cap (`WORKER_DAILY_JOB_CAP`) applies (fast 20261225-220000).
    # When both are set, the lower of the two applies.
    dailyVideoLimit: int | None = Field(default=None, ge=0)
    randomDelayMaxS: float = Field(default=600.0, ge=0)
    asrModel: str | None = None
    alignModel: str | None = None
    llmModel: str | None = None
    llmMaxTokens: int = Field(default=2048, ge=64)
    translationBatchSize: int = Field(default=10, ge=1, le=50)
    # Vocabulary (F-20): learner level for the word-frequency pre-filter (pipeline/vocab.py)
    vocabLevel: Literal["A1", "A2", "B1", "B2", "C1", "C2"] = "B1"
    vocabBatchSize: int = Field(default=10, ge=1, le=50)
    vocabMaxPerSentence: int = Field(default=6, ge=1, le=20)
    spacyModel: str = "en_core_web_sm"
    ytDlpPath: str = "yt-dlp"
    ffmpegPath: str = Field(default="ffmpeg", min_length=1)
    ffprobePath: str = Field(default="ffprobe", min_length=1)
    downloadTimeoutS: float = Field(default=1800.0, gt=0)
    # Audio files (spec 002 data-model §4): which files `import-audio` takes, and the playback
    # copy format (AAC in M4A, research R4). `audioLanguageCheck`: refuse non-English audio (R11).
    audioExtensions: list[str] = Field(default_factory=lambda: list(DEFAULT_AUDIO_EXTENSIONS), min_length=1)
    audioBitrateKbps: int = Field(default=64, ge=16, le=320)
    audioChannels: int = Field(default=1, ge=1, le=2)
    audioLanguageCheck: bool = True
    audioDir: str | None = None  # None = system temp folder
    logDir: str | None = None  # None = ~/Library/Logs/dictation-worker
    segmentation: SegmentationSettings = Field(default_factory=SegmentationSettings)
    asr: AsrSettings = Field(default_factory=AsrSettings)
    serve: ServeSettings = Field(default_factory=ServeSettings)
    # yt-dlp `--sleep-requests` while listing a playlist or channel (spec 006 research R3)
    listSleepRequestsS: float = Field(default=2.0, ge=0.5, le=30)

    @field_validator("audioExtensions")
    @classmethod
    def _check_extensions(cls, value: list[str]) -> list[str]:
        normalized: list[str] = []
        for item in value:
            ext = item.strip().lower()
            if not ext.startswith("."):
                ext = "." + ext
            if not _EXTENSION.fullmatch(ext):
                raise ValueError(f"invalid audio extension {item!r} (expected for example '.mp3')")
            if ext not in normalized:
                normalized.append(ext)
        return normalized

    def missing_required(self) -> list[str]:
        return [key for key in ("asrModel", "llmModel") if not getattr(self, key)]


def load_worker_config(config_dir: Path | None = None) -> WorkerConfig:
    path = _config_path(config_dir)
    data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    return WorkerConfig.model_validate(data)


def job_settings(base: WorkerConfig, payload_config: Any) -> tuple[SegmentationSettings, AsrSettings, bool]:
    """Effective settings for one job: payload `config` over worker config.

    Returns (segmentation, asr, used_fallback). Invalid payload values are ignored (the worker
    config is used) so a bad api value cannot block lesson preparation.
    """
    if not isinstance(payload_config, dict):
        return base.segmentation, base.asr, payload_config is not None
    try:
        seg = SegmentationSettings.model_validate(
            {**base.segmentation.model_dump(), **_section(payload_config, "segmentation")}
        )
        asr = AsrSettings.model_validate({**base.asr.model_dump(), **_section(payload_config, "asr")})
    except ValidationError:
        return base.segmentation, base.asr, True
    return seg, asr, False


def _section(data: dict[str, Any], key: str) -> dict[str, Any]:
    value = data.get(key)
    return value if isinstance(value, dict) else {}
