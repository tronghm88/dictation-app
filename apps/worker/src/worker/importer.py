"""`worker import-audio <folder>`: turn audio files into library lessons (spec 002 US1, R1;
spec 004 R11). Contract: specs/002-audio-file-dictation/contracts/import-audio-cli.md.

Per run:
1. List the folder's top-level files (`scan_folder`); a missing, unreadable or empty folder
   stops with exit 3 and nothing changed.
2. Take the run lock shared with `run-once` (one ASR + one LLM model in memory); held → exit 5.
3. Fingerprint every audio file (streamed SHA-256 of the original bytes; the file is only read).
4. `lookup`: which fingerprints already have a library lesson, plus the server settings.
   `403 not_library_device` stops before the first file (spec 004 contracts/setup-cli.md).
5. One file at a time, in name order: ffprobe length → too long? → ASR WAV → language check →
   `build_lesson` (with the level estimate, spec 004 R12, and the listening quiz when the lookup
   answer has enabled `quiz` settings, spec 007 R2) → playback M4A → upload-url →
   upload → `PUT` lesson. The work folder is deleted in `finally`. A failed file never stops
   the run, except: the device token is rejected (exit 1), or the api / audio store becomes
   unreachable (exit 4, the rest are "not processed").
   The level settings come from the lookup answer (`levelEstimate`, the api's LEVEL_ESTIMATE_*);
   an older api without them → the R15 defaults (`level.DEFAULT_SETTINGS`: on, 1 run, 6,000
   words). The file line shows the level when one was made.

Category (spec 006 research R1): after the lookup (the library-device check) and before the
first file, the choice is resolved against `GET /ingest/library/categories`: `--category-id`, or
`--category NAME` (letter case and outer spaces ignored; a new name needs `--create-category`),
or, at a terminal, a numbered list. With no choice and no terminal the run stops with exit 2 and
nothing changed. The resolved id goes with every lesson (`categoryId`); a new name goes as
`category` + `createCategory`. Files that are already imported keep their category.

The daily counter of `run-once` (`state.json`) is not touched (spec 002 FR-012). Upload URLs,
tokens and transcripts are never printed or logged.
"""

from __future__ import annotations

import difflib
import hashlib
import logging
import shutil
import tempfile
import time
import unicodedata
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal, Protocol

from worker.api_client import (
    ApiError,
    ApiUnavailable,
    Conflict,
    Forbidden,
    NotRegistered,
    StorageFull,
    StorageUnavailable,
    StoredLesson,
    Unauthorized,
    UploadTarget,
)
from worker.config import AsrSettings, SegmentationSettings, WorkerConfig, job_settings
from worker.lesson import PipelineSteps, build_lesson
from worker.models.ingest import (
    AudioLessonIn,
    AudioLookupResponse,
    LevelEstimateSettings,
    LibraryCategoriesResponse,
    QuizSettings,
)
from worker.pipeline.convert import Converter
from worker.pipeline.errors import PipelineError
from worker.pipeline.level import DEFAULT_SETTINGS as DEFAULT_LEVEL_SETTINGS
from worker.pipeline.transcribe import check_english
from worker.runner import hold_run_lock

log = logging.getLogger(__name__)

# Exit codes (contracts/import-audio-cli.md)
EXIT_OK = 0
EXIT_API = 1
EXIT_SETTINGS = 2
EXIT_FOLDER = 3
EXIT_FAILED = 4
EXIT_LOCKED = 5
EXIT_INTERRUPTED = 130

NOT_LIBRARY_DEVICE = "not_library_device"
NOT_LIBRARY_MESSAGE = (
    "This worker is not allowed to add to the library. Ask the operator to run device:library."
)

# Reasons (spec 002 data-model §3)
ALREADY_IMPORTED = "already imported"
NOT_SUPPORTED = "not a supported audio file"
NO_SPEECH = "no speech found"
NOT_ENGLISH = "not English"
CANNOT_READ = "cannot read file"
STORAGE_FULL = "storage full"
STORAGE_UNAVAILABLE = "storage unavailable"
API_UNAVAILABLE = "api unavailable"

MAX_TITLE = 200
MAX_SOURCE_NAME = 255
MAX_REASON = 200
HASH_CHUNK = 1024 * 1024

Outcome = Literal["imported", "would import", "skipped", "failed", "not processed"]


# Category choice (spec 006 contracts/worker-cli.md)
UNKNOWN_CATEGORY_ID = 'No category with this id. Run "worker categories" to see the ids.'
NO_CATEGORY_CHOSEN = "Choose a category for this import (--category-id or --category)."
PICKER_PROMPT = "Chọn chủ đề (số): "
PICKER_NONE = "Không có chủ đề"


@dataclass(frozen=True)
class CategoryRequest:
    """What the operator asked for: an id, a name (with or without the create flag), or, from
    the picker, no category at all."""

    category_id: str | None = None
    name: str | None = None
    create: bool = False
    none: bool = False

    @classmethod
    def no_category(cls) -> CategoryRequest:
        return cls(none=True)


@dataclass(frozen=True)
class ResolvedCategory:
    """The category the lessons of this run get: an existing id, a new name, or none."""

    category_id: str | None = None
    name: str | None = None
    create: bool = False


class CategoryError(Exception):
    """The category choice cannot be used; the run stops before the first file."""

    def __init__(self, exit_code: int, message: str) -> None:
        super().__init__(message)
        self.exit_code = exit_code


def _fold(name: str) -> str:
    return unicodedata.normalize("NFC", name).strip().casefold()


def resolve_category(
    request: CategoryRequest | None,
    list_categories: Callable[[], LibraryCategoriesResponse],
    *,
    ask: Callable[[str], str] | None,
    out: Callable[[str], None],
) -> ResolvedCategory:
    """Turns the operator's choice into the category of this run (spec 006 research R1).
    Raises `CategoryError` (exit 2, or 130 on Ctrl-C in the picker); api errors pass through."""
    if request is not None and request.none:
        return ResolvedCategory()
    if request is None and ask is None:
        raise CategoryError(EXIT_SETTINGS, NO_CATEGORY_CHOSEN)
    items = list_categories().items
    if request is None:
        assert ask is not None
        return _pick(items, ask, out)
    if request.category_id is not None:
        for item in items:
            if str(item.id) == request.category_id.strip().lower():
                return ResolvedCategory(category_id=str(item.id), name=item.name)
        raise CategoryError(EXIT_SETTINGS, UNKNOWN_CATEGORY_ID)
    name = unicodedata.normalize("NFC", request.name or "").strip()
    for item in items:
        if _fold(item.name) == _fold(name):
            return ResolvedCategory(category_id=str(item.id), name=item.name)
    if request.create:
        return ResolvedCategory(name=name, create=True)
    by_fold = {_fold(item.name): item.name for item in items}
    close = [by_fold[f] for f in difflib.get_close_matches(_fold(name), list(by_fold), n=3, cutoff=0.6)]
    hint = f" Did you mean: {', '.join(close)}?" if close else ""
    raise CategoryError(
        EXIT_SETTINGS, f'No category named "{name}".{hint} Add --create-category to create it.'
    )


def _pick(items, ask: Callable[[str], str], out: Callable[[str], None]) -> ResolvedCategory:
    out(f"  0. {PICKER_NONE}")
    for number, item in enumerate(items, start=1):
        out(f"  {number}. {item.name} ({item.lessonCount})")
    while True:
        try:
            answer = ask(PICKER_PROMPT).strip()
        except (KeyboardInterrupt, EOFError):
            raise CategoryError(EXIT_INTERRUPTED, "Stopped by the user. Nothing was changed.") from None
        if answer.isdigit() and 0 <= int(answer) <= len(items):
            if int(answer) == 0:
                return ResolvedCategory()
            item = items[int(answer) - 1]
            return ResolvedCategory(category_id=str(item.id), name=item.name)


def _category_fields(chosen: ResolvedCategory) -> dict[str, object]:
    """`AudioLessonIn` fields of the resolved category (spec 006 contracts/ingest-api-delta.md §2)."""
    if chosen.category_id:
        return {"categoryId": chosen.category_id}
    if chosen.create and chosen.name:
        return {"category": chosen.name, "createCategory": True}
    return {}


class FolderError(Exception):
    """The folder is missing, cannot be read, or has no supported audio file (exit 3)."""


# ---- folder scan and fingerprint ---------------------------------------------------------


@dataclass(frozen=True)
class ScannedFile:
    path: Path
    supported: bool

    @property
    def name(self) -> str:
        return self.path.name


def scan_folder(folder: Path, extensions: Sequence[str]) -> list[ScannedFile]:
    """Top-level files of `folder`, sorted by name. `supported` is True for the configured
    extensions (case-insensitive). Sub-folders and hidden files (`.DS_Store`) are left out."""
    allowed = {e.lower() for e in extensions}
    if not folder.exists():
        raise FolderError(f"Folder not found: {folder}")
    if not folder.is_dir():
        raise FolderError(f"Not a folder: {folder}")
    try:
        children = list(folder.iterdir())
    except OSError as exc:
        raise FolderError(f"Cannot read the folder {folder}: {exc.strerror or type(exc).__name__}") from exc
    files = [
        ScannedFile(path=p, supported=p.suffix.lower() in allowed)
        for p in children
        if not p.name.startswith(".") and p.is_file()
    ]
    files.sort(key=lambda f: f.name)  # plain name order, as in the contract example
    if not any(f.supported for f in files):
        raise FolderError(f"No supported audio file in {folder} (extensions: {', '.join(sorted(allowed))})")
    return files


def fingerprint(path: Path) -> str:
    """Lower-case hex SHA-256 of the file bytes, read in chunks. The file is only read."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(HASH_CHUNK):
            digest.update(chunk)
    return digest.hexdigest()


# ---- summary -----------------------------------------------------------------------------


@dataclass
class FileOutcome:
    name: str
    outcome: Outcome
    reason: str | None = None
    sha256: str | None = None
    lesson_id: str | None = None
    duration_s: float | None = None
    sentences: int | None = None
    level: str | None = None  # estimated CEFR level, when made (spec 004 contracts/setup-cli.md)
    seconds: float = 0.0

    def describe(self) -> str:
        if self.outcome == "imported":
            level = f", level {self.level}, estimate" if self.level else ""
            return f"imported ({format_duration(self.duration_s or 0)}, {self.sentences} sentences{level})"
        if self.outcome == "would import":
            return f"would import ({format_duration(self.duration_s or 0)})"
        if self.reason:
            return f"{self.outcome}: {self.reason}"
        return self.outcome


@dataclass
class ImportSummary:
    folder: Path
    dry_run: bool = False
    category: str | None = None  # name of the resolved library category, None = no category
    files: list[FileOutcome] = field(default_factory=list)
    exit_code: int = EXIT_OK
    error: str | None = None  # stop message for stderr (exit 1, 3, 5, or a stop mid-run)
    elapsed_s: float = 0.0

    def count(self, outcome: Outcome) -> int:
        return sum(1 for f in self.files if f.outcome == outcome)

    def lines(self) -> list[str]:
        first = "Would import" if self.dry_run else "Imported"
        done = self.count("would import") if self.dry_run else self.count("imported")
        lines = [
            f"{first} {done}, skipped {self.count('skipped')}, failed {self.count('failed')} "
            f"(in {format_duration(self.elapsed_s, long=True)})."
        ]
        failed = [f for f in self.files if f.outcome == "failed"]
        if failed:
            lines.append("Failed:")
            lines.extend(f"  {f.name} — {f.reason}" for f in failed)
        not_processed = [f for f in self.files if f.outcome == "not processed"]
        if not_processed:
            lines.append("Not processed:")
            lines.extend(f"  {f.name}" for f in not_processed)
        return lines


def format_duration(seconds: float, long: bool = False) -> str:
    """`3m12s`; with `long`, `1h04m` from one hour on."""
    total = max(0, int(round(seconds)))
    hours, rest = divmod(total, 3600)
    minutes, secs = divmod(rest, 60)
    if long and hours:
        return f"{hours}h{minutes:02d}m"
    return f"{hours * 60 + minutes}m{secs:02d}s"


# ---- importer ----------------------------------------------------------------------------


class AudioIngest(Protocol):
    def audio_lookup(self, sha256s: Sequence[str]) -> AudioLookupResponse: ...
    def library_categories(self) -> LibraryCategoriesResponse: ...

    def audio_upload_url(self, sha256: str, size_bytes: int) -> UploadTarget: ...

    def upload_file(self, url: str, headers: Mapping[str, str], path: Path) -> None: ...

    def put_audio_lesson(self, sha256: str, lesson: AudioLessonIn) -> StoredLesson: ...


class _Stop(Exception):
    """Ends the run: the current file gets `current` (None = not processed), the rest are
    listed as not processed."""

    def __init__(self, exit_code: int, message: str, current: FileOutcome | None = None) -> None:
        super().__init__(message)
        self.exit_code = exit_code
        self.current = current


@dataclass
class _RunContext:
    imported: set[str]
    seg: SegmentationSettings
    asr: AsrSettings
    max_duration_s: float
    max_bytes: int
    dry_run: bool
    category: ResolvedCategory = field(default_factory=ResolvedCategory)
    level: LevelEstimateSettings = field(default_factory=lambda: DEFAULT_LEVEL_SETTINGS)
    quiz: QuizSettings | None = None  # None: the api did not ask for quizzes
    seen: dict[str, FileOutcome] = field(default_factory=dict)


class Importer:
    def __init__(
        self,
        client: AudioIngest,
        steps: PipelineSteps,
        config: WorkerConfig,
        *,
        state_dir: Path,
        work_root: Path | None = None,
        out: Callable[[str], None] = print,
        clock: Callable[[], float] = time.monotonic,
        ask: Callable[[str], str] | None = None,
    ) -> None:
        """`ask`: reads an answer at a terminal (the category picker); None = no terminal."""
        self.client = client
        self._ask = ask
        self.steps = steps
        self.config = config
        self.state_dir = state_dir
        self.work_root = work_root
        self._out = out
        self._clock = clock

    def run(
        self, folder: Path, *, dry_run: bool = False, category: CategoryRequest | None = None
    ) -> ImportSummary:
        started = self._clock()
        summary = ImportSummary(folder=folder, dry_run=dry_run)
        self._category_request = category
        try:
            entries = scan_folder(folder, self.config.audioExtensions)
        except FolderError as exc:
            summary.exit_code, summary.error = EXIT_FOLDER, f"{exc}. Nothing was changed."
            return summary
        if dry_run:  # reads only: no models, no uploads, so no lock
            self._run_files(entries, summary)
        else:
            with hold_run_lock(self.state_dir) as acquired:
                if not acquired:
                    summary.exit_code = EXIT_LOCKED
                    summary.error = "Another worker run is active. Nothing was changed."
                    return summary
                self._run_files(entries, summary)
        summary.elapsed_s = self._clock() - started
        if summary.files:
            for line in summary.lines():
                self._report(line)
        return summary

    # -- the run --

    def _run_files(self, entries: list[ScannedFile], summary: ImportSummary) -> None:
        hashes: dict[Path, str] = {}
        unreadable: set[Path] = set()
        for entry in entries:
            if entry.supported:
                try:
                    hashes[entry.path] = fingerprint(entry.path)
                except OSError:
                    unreadable.add(entry.path)

        ctx = self._start(list(hashes.values()), summary) if hashes else None
        if hashes and ctx is None:
            return  # lookup or category refused or failed; summary.error is set
        if ctx is not None:
            chosen = ctx.category
            if chosen.create:
                self._report(f'Category: "{chosen.name}" (new, created with the first stored lesson)')
            elif chosen.category_id:
                self._report(f'Category: "{chosen.name}" ({chosen.category_id})')

        total = len(entries)
        stop: _Stop | None = None
        for index, entry in enumerate(entries, start=1):
            if stop is not None:
                summary.files.append(FileOutcome(entry.name, "not processed", sha256=hashes.get(entry.path)))
                continue
            began = self._clock()
            try:
                if not entry.supported:
                    outcome = FileOutcome(entry.name, "skipped", NOT_SUPPORTED)
                elif entry.path in unreadable or ctx is None:
                    outcome = FileOutcome(entry.name, "failed", CANNOT_READ)
                else:
                    outcome = self._one_file(entry.path, hashes[entry.path], ctx)
            except _Stop as exc:
                stop = exc
                outcome = exc.current or FileOutcome(
                    entry.name, "not processed", sha256=hashes.get(entry.path)
                )
            except KeyboardInterrupt:
                stop = _Stop(EXIT_INTERRUPTED, "Stopped by the user. Files finished before are kept.")
                outcome = FileOutcome(entry.name, "not processed", sha256=hashes.get(entry.path))
            outcome.seconds = self._clock() - began
            summary.files.append(outcome)
            if outcome.outcome != "not processed":
                self._report(f"[{index}/{total}] {entry.name} … {outcome.describe()}")

        if stop is not None:
            summary.exit_code, summary.error = stop.exit_code, str(stop)
        elif summary.count("failed"):
            summary.exit_code = EXIT_FAILED

    def _start(self, sha256s: list[str], summary: ImportSummary) -> _RunContext | None:
        try:
            lookup = self.client.audio_lookup(sha256s)
        except Forbidden as exc:
            summary.exit_code = EXIT_API
            summary.error = (
                NOT_LIBRARY_MESSAGE if exc.code == NOT_LIBRARY_DEVICE else f"Refused by the api: {exc}"
            )
            return None
        except (Unauthorized, NotRegistered) as exc:
            summary.exit_code, summary.error = EXIT_API, f"{exc}. Run `worker register` again."
            return None
        except ApiError as exc:
            summary.exit_code, summary.error = EXIT_API, f"Cannot start the import: {exc}"
            return None
        try:
            chosen = resolve_category(
                self._category_request, self.client.library_categories, ask=self._ask, out=self._report
            )
        except CategoryError as exc:
            summary.exit_code, summary.error = exc.exit_code, str(exc)
            return None
        except Forbidden as exc:
            summary.exit_code = EXIT_API
            summary.error = (
                NOT_LIBRARY_MESSAGE if exc.code == NOT_LIBRARY_DEVICE else f"Refused by the api: {exc}"
            )
            return None
        except (Unauthorized, NotRegistered) as exc:
            summary.exit_code, summary.error = EXIT_API, f"{exc}. Run `worker register` again."
            return None
        except ApiError as exc:
            summary.exit_code, summary.error = EXIT_API, f"Cannot read the categories: {exc}"
            return None
        summary.category = chosen.name
        payload_config = {"segmentation": lookup.config.segmentation, "asr": lookup.config.asr}
        seg, asr, fallback = job_settings(self.config, payload_config)
        if fallback:
            log.warning("import: invalid server settings in the lookup answer; using the worker config")
        return _RunContext(
            imported={item.sha256.root for item in lookup.imported},
            seg=seg,
            asr=asr,
            max_duration_s=lookup.limits.maxDurationS,
            max_bytes=lookup.config.audio.maxBytes,
            dry_run=summary.dry_run,
            category=chosen,
            level=lookup.levelEstimate or DEFAULT_LEVEL_SETTINGS,
            quiz=lookup.quiz,
        )

    def _one_file(self, path: Path, sha: str, ctx: _RunContext) -> FileOutcome:
        name = path.name
        if sha in ctx.imported:
            return FileOutcome(name, "skipped", ALREADY_IMPORTED, sha256=sha)
        first = ctx.seen.get(sha)
        if first is not None:
            same = first.outcome in ("imported", "would import") or first.reason == ALREADY_IMPORTED
            return FileOutcome(
                name, "skipped", ALREADY_IMPORTED if same else f"same file as {first.name}", sha256=sha
            )

        outcome = FileOutcome(name, "failed", sha256=sha)
        ctx.seen[sha] = outcome  # filled in below; later duplicates read the final outcome
        converter = self.steps.converter
        if converter is None:
            raise RuntimeError("no audio converter configured (PipelineSteps.converter)")
        work_dir = (
            None if ctx.dry_run else Path(tempfile.mkdtemp(prefix="dictation-import-", dir=self._work_root()))
        )
        try:
            self._process(path, sha, ctx, converter, work_dir, outcome)
        except PipelineError as exc:
            outcome.outcome, outcome.reason = "failed", _pipeline_reason(exc)
        except Conflict:  # upload-url 409 already_imported
            outcome.outcome, outcome.reason = "skipped", ALREADY_IMPORTED
        except StorageFull:
            outcome.outcome, outcome.reason = "failed", STORAGE_FULL
        except StorageUnavailable as exc:
            log.error("import %s: %s", name, exc)
            outcome.outcome, outcome.reason = "failed", STORAGE_UNAVAILABLE
            raise _Stop(
                EXIT_FAILED, "The audio store cannot be reached; the import stopped.", outcome
            ) from None
        except ApiUnavailable as exc:
            log.error("import %s: %s", name, exc)
            outcome.outcome, outcome.reason = "failed", API_UNAVAILABLE
            raise _Stop(EXIT_FAILED, "The api cannot be reached; the import stopped.", outcome) from None
        except (Unauthorized, NotRegistered) as exc:
            raise _Stop(EXIT_API, f"{exc}. Run `worker register` again.") from None
        except Forbidden as exc:
            message = NOT_LIBRARY_MESSAGE if exc.code == NOT_LIBRARY_DEVICE else f"Refused by the api: {exc}"
            raise _Stop(EXIT_API, message) from None
        except ApiError as exc:
            outcome.outcome, outcome.reason = "failed", _short(f"rejected by the api: {exc}")
        except OSError as exc:
            log.warning("import %s: cannot read: %s", name, type(exc).__name__)
            outcome.outcome, outcome.reason = "failed", CANNOT_READ
        except Exception as exc:
            log.exception("import %s: unexpected error", name)
            outcome.outcome, outcome.reason = "failed", _short(f"{type(exc).__name__}: {exc}")
        finally:
            if work_dir is not None:
                shutil.rmtree(work_dir, ignore_errors=True)
        return outcome

    def _process(
        self,
        path: Path,
        sha: str,
        ctx: _RunContext,
        converter: Converter,
        work_dir: Path | None,
        outcome: FileOutcome,
    ) -> None:
        """Fills `outcome` on success or skip; raises on failure (mapped by `_one_file`)."""
        duration = converter.probe_duration(path)
        outcome.duration_s = duration
        if duration > ctx.max_duration_s:
            outcome.outcome = "skipped"
            outcome.reason = f"too long (max {ctx.max_duration_s / 60:g} min)"
            return
        if ctx.dry_run or work_dir is None:
            outcome.outcome = "would import"
            return

        prefix = f"file {path.name}"
        asr_wav = converter.to_asr_wav(path, work_dir)
        # The real transcriber (MlxWhisperTranscriber) also implements LanguageDetector.
        check_english(self.steps.transcriber, asr_wav, self.config.audioLanguageCheck)
        title = clean_text(path.stem, MAX_TITLE) or clean_text(path.name, MAX_TITLE) or "Audio"
        result = build_lesson(
            asr_wav,
            duration,
            title,
            ctx.seg,
            ctx.asr,
            self.steps,
            self.config,
            prefix,
            level=ctx.level,
            quiz=ctx.quiz,
        )

        playback = converter.to_playback_m4a(path, work_dir)
        size = playback.stat().st_size
        if size > ctx.max_bytes:
            outcome.reason = (
                f"playback file too large ({size / 1_000_000:.1f} MB, max {ctx.max_bytes / 1_000_000:.0f} MB)"
            )
            return
        target = self.client.audio_upload_url(sha, size)
        log.info("%s: upload the playback file (%d bytes)", prefix, size)
        self.client.upload_file(target.url, target.headers, playback)
        lesson = AudioLessonIn.model_validate(
            {
                "title": title,
                "sourceName": clean_text(path.name, MAX_SOURCE_NAME) or title,
                "audioKey": target.key,
                **_category_fields(ctx.category),
                "result": result,
            }
        )
        stored = self.client.put_audio_lesson(sha, lesson)
        if not stored.created:
            outcome.outcome, outcome.reason, outcome.lesson_id = "skipped", ALREADY_IMPORTED, stored.video_id
            return
        outcome.outcome = "imported"
        outcome.lesson_id = stored.video_id
        outcome.sentences = len(result.segments)
        outcome.level = result.levelEstimate.level.root if result.levelEstimate else None

    # -- helpers --

    def _work_root(self) -> Path | None:
        if self.work_root is not None:
            self.work_root.mkdir(parents=True, exist_ok=True)
        return self.work_root

    def _report(self, line: str) -> None:
        self._out(line)
        log.info("import: %s", line)


def clean_text(value: str, limit: int) -> str:
    """Remove control characters, trim, and cut to `limit` characters."""
    text = "".join(ch for ch in value if unicodedata.category(ch)[0] != "C")
    return text.strip()[:limit].strip()


def _pipeline_reason(exc: PipelineError) -> str:
    if exc.code == "no_speech":
        return NO_SPEECH
    if exc.code == "not_english":
        return NOT_ENGLISH
    if exc.code == "not_audio":
        return CANNOT_READ
    return _short(str(exc))


def _short(text: str) -> str:
    return text[:MAX_REASON]
