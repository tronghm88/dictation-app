"""002 T024, T025, T028 and 004 T032: `worker import-audio` folder scan, fingerprint and run.

Fakes stand in for the api, ffmpeg/ffprobe and the AI steps (the steps are the fakes of
test_run_once.py), so no network, tool or model is needed.
"""

from __future__ import annotations

import hashlib
import json
import os
import uuid
from pathlib import Path

import pytest
from quiz_fakes import SETTINGS as QUIZ_SETTINGS
from test_run_once import FakeAnalyzer, FakeLlm, FakeNer, FakeTranscriber

from worker.api_client import (
    ApiUnavailable,
    Conflict,
    Forbidden,
    StorageFull,
    StorageUnavailable,
    StoredLesson,
    Unauthorized,
    UploadTarget,
)
from worker.config import WorkerConfig
from worker.importer import (
    EXIT_API,
    EXIT_FAILED,
    EXIT_FOLDER,
    EXIT_INTERRUPTED,
    EXIT_LOCKED,
    EXIT_OK,
    EXIT_SETTINGS,
    NOT_LIBRARY_MESSAGE,
    CategoryRequest,
    FileOutcome,
    FolderError,
    Importer,
    ImportSummary,
    fingerprint,
    format_duration,
    scan_folder,
)
from worker.lesson import PipelineSteps
from worker.models.ingest import AudioLookupResponse, LibraryCategoriesResponse
from worker.pipeline.align import AlignedSegment, RawWord
from worker.pipeline.errors import PipelineError
from worker.runner import STATE_FILE, hold_run_lock

EXTENSIONS = [".mp3", ".m4a", ".wav", ".aac", ".ogg", ".flac"]
SILENT = b"SILENT"  # file content marker: the fake aligner finds no words
FRENCH = b"FRENCH"  # file content marker: the fake language detector answers "fr"


BUSINESS_ID = "0193a4c2-0000-7000-8000-000000000001"
TRAVEL_ID = "0193a4c3-0000-7000-8000-000000000002"
CATEGORIES = [
    {"id": BUSINESS_ID, "name": "Business", "position": 1, "lessonCount": 12},
    {"id": TRAVEL_ID, "name": "Travel", "position": 2, "lessonCount": 0},
]


def sha(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


# ---- fakes -------------------------------------------------------------------------------


class FakeApi:
    def __init__(
        self,
        *,
        imported: tuple[str, ...] = (),
        max_duration_s: float = 5400,
        max_bytes: int = 52428800,
        lookup_error: Exception | None = None,
        upload_url_errors: dict[str, Exception] | None = None,
        upload_errors: dict[str, Exception] | None = None,
        put_errors: dict[str, Exception] | None = None,
        level_estimate: dict | None = None,
        categories: list[dict] | None = None,
        categories_error: Exception | None = None,
        quiz: dict | None = None,
    ) -> None:
        self.quiz = quiz
        self.level_estimate = level_estimate
        self.categories = CATEGORIES if categories is None else categories
        self.categories_error = categories_error
        self.imported = set(imported)
        self.max_duration_s = max_duration_s
        self.max_bytes = max_bytes
        self.lookup_error = lookup_error
        self.upload_url_errors = upload_url_errors or {}
        self.upload_errors = upload_errors or {}
        self.put_errors = put_errors or {}
        self.lookups: list[list[str]] = []
        self.upload_url_calls: list[tuple[str, int]] = []
        self.uploads: list[tuple[str, dict, bytes]] = []
        self.puts: list[tuple[str, dict]] = []
        self.calls: list[str] = []

    def audio_lookup(self, sha256s):
        self.calls.append("lookup")
        self.lookups.append(list(sha256s))
        if self.lookup_error:
            raise self.lookup_error
        return AudioLookupResponse.model_validate(
            {
                "imported": [
                    {"sha256": s, "videoId": str(uuid.uuid4()), "title": None}
                    for s in sha256s
                    if s in self.imported
                ],
                "config": {
                    "segmentation": {"pauseS": 0.6, "maxWords": 30, "maxSeconds": 15},
                    "asr": {"lowConfidenceScore": 0.5},
                    "audio": {"maxBytes": self.max_bytes},
                },
                "limits": {"maxDurationS": self.max_duration_s},
                **({"levelEstimate": self.level_estimate} if self.level_estimate else {}),
                **({"quiz": self.quiz} if self.quiz else {}),
            }
        )

    def library_categories(self):
        self.calls.append("categories")
        if self.categories_error:
            raise self.categories_error
        return LibraryCategoriesResponse.model_validate({"items": self.categories})

    def audio_upload_url(self, sha256, size_bytes):
        self.calls.append("upload_url")
        self.upload_url_calls.append((sha256, size_bytes))
        if sha256 in self.upload_url_errors:
            raise self.upload_url_errors[sha256]
        if sha256 in self.imported:  # stored earlier in this run, or by another machine
            raise Conflict("api returned 409", 409, {"code": "already_imported"})
        return UploadTarget(
            url=f"https://store.test/{sha256}?X-Amz-Signature=secret",
            headers={"Content-Type": "audio/mp4"},
            key=f"audio/{uuid.uuid4()}.m4a",
        )

    def upload_file(self, url, headers, path):
        self.calls.append("upload")
        digest = url.split("/")[-1].split("?")[0]
        if digest in self.upload_errors:
            raise self.upload_errors[digest]
        self.uploads.append((digest, dict(headers), path.read_bytes()))

    def put_audio_lesson(self, sha256, lesson):
        self.calls.append("put")
        if sha256 in self.put_errors:
            raise self.put_errors[sha256]
        self.puts.append((sha256, lesson.model_dump(mode="json", exclude_unset=True)))
        created = sha256 not in self.imported
        self.imported.add(sha256)
        return StoredLesson(video_id=str(uuid.uuid4()), created=created)


class FakeConverter:
    def __init__(self, durations: dict[str, float] | None = None, unreadable: tuple[str, ...] = ()) -> None:
        self.durations = durations or {}
        self.unreadable = set(unreadable)
        self.calls: list[tuple[str, str]] = []
        self.work_dirs: list[Path] = []

    def probe_duration(self, source: Path) -> float:
        self.calls.append(("probe", source.name))
        if source.name in self.unreadable:
            raise PipelineError("ffprobe failed: Invalid data", retryable=False, code="not_audio")
        return self.durations.get(source.name, 192.0)

    def to_asr_wav(self, source: Path, work_dir: Path) -> Path:
        self.calls.append(("asr", source.name))
        self.work_dirs.append(work_dir)
        out = work_dir / "asr.wav"
        out.write_bytes(source.read_bytes())
        return out

    def to_playback_m4a(self, source: Path, work_dir: Path) -> Path:
        self.calls.append(("m4a", source.name))
        out = work_dir / "playback.m4a"
        out.write_bytes(b"m4a:" + source.read_bytes())
        return out


class ContentAligner:
    """Words for every file, except files whose bytes contain SILENT."""

    def align(self, segments, audio_path: Path) -> list[AlignedSegment]:
        if SILENT in audio_path.read_bytes():
            return [AlignedSegment(start=0.0, end=4.0, words=[])]
        words = [
            RawWord("Hello", 0.0, 0.4, 0.9),
            RawWord("there.", 0.5, 0.9, 0.9),
            RawWord("I", 1.0, 1.1, 0.9),
            RawWord("am", 1.2, 1.4, 0.9),
            RawWord("twenty", 1.5, 1.9, 0.9),
            RawWord("years", 2.0, 2.4, 0.9),
            RawWord("old.", 2.5, 3.0, 0.9),
        ]
        return [AlignedSegment(start=0.0, end=4.0, words=words)]


class LanguageTranscriber(FakeTranscriber):
    def __init__(self) -> None:
        super().__init__()
        self.detected: list[str] = []

    def detect_language(self, audio_path: Path) -> str:
        self.detected.append(audio_path.name)
        return "fr" if FRENCH in audio_path.read_bytes() else "en"


class NoDownloader:
    def download(self, *args, **kwargs):
        raise AssertionError("the import never downloads")


class Clock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        self.now += 1.0
        return self.now


class Run:
    def __init__(
        self, tmp_path: Path, api: FakeApi | None = None, converter: FakeConverter | None = None, **config
    ) -> None:
        self.folder = tmp_path / "folder"
        self.folder.mkdir(parents=True, exist_ok=True)
        self.state_dir = tmp_path / "state"
        self.work_root = tmp_path / "work"
        self.api = api or FakeApi()
        self.converter = converter or FakeConverter()
        self.transcriber = LanguageTranscriber()
        self.steps = PipelineSteps(
            downloader=NoDownloader(),
            transcriber=self.transcriber,
            aligner=ContentAligner(),
            ner=FakeNer(),
            llm=FakeLlm(),
            analyzer=FakeAnalyzer(),
            zipf=lambda word: 2.0,
            converter=self.converter,
        )
        self.config = WorkerConfig.model_validate(config)
        self.lines: list[str] = []

    def add(self, name: str, content: bytes | None = None) -> Path:
        path = self.folder / name
        path.write_bytes(content if content is not None else name.encode() + b" audio")
        return path

    def importer(self, ask=None) -> Importer:
        return Importer(
            self.api,
            self.steps,
            self.config,
            state_dir=self.state_dir,
            work_root=self.work_root,
            out=self.lines.append,
            clock=Clock(),
            ask=ask,
        )

    def run(self, dry_run: bool = False, category=None, ask=None, **kwargs) -> ImportSummary:
        # Tests that are not about the category run as if the operator chose "no category".
        chosen = CategoryRequest.no_category() if category is None and ask is None else category
        return self.importer(ask).run(self.folder, dry_run=dry_run, category=chosen, **kwargs)

    def work_left(self) -> list[Path]:
        return list(self.work_root.rglob("*")) if self.work_root.exists() else []


def outcomes(summary: ImportSummary) -> list[tuple[str, str, str | None]]:
    return [(f.name, f.outcome, f.reason) for f in summary.files]


# ---- scan_folder (T024) --------------------------------------------------------------------


def test_scan_keeps_top_level_audio_case_insensitive_and_sorted(tmp_path):
    for name in ["b.MP3", "a.wav", "notes.txt", "C.Flac", ".DS_Store"]:
        (tmp_path / name).write_bytes(b"x")
    (tmp_path / "sub").mkdir()
    (tmp_path / "sub" / "deep.mp3").write_bytes(b"x")
    files = scan_folder(tmp_path, EXTENSIONS)
    assert [(f.name, f.supported) for f in files] == [
        ("C.Flac", True),
        ("a.wav", True),
        ("b.MP3", True),
        ("notes.txt", False),
    ]


def test_scan_uses_the_configured_extensions(tmp_path):
    (tmp_path / "a.mp3").write_bytes(b"x")
    (tmp_path / "b.opus").write_bytes(b"x")
    files = scan_folder(tmp_path, [".opus"])
    assert [(f.name, f.supported) for f in files] == [("a.mp3", False), ("b.opus", True)]


def test_scan_missing_folder(tmp_path):
    with pytest.raises(FolderError):
        scan_folder(tmp_path / "nope", EXTENSIONS)


def test_scan_a_file_instead_of_a_folder(tmp_path):
    (tmp_path / "a.mp3").write_bytes(b"x")
    with pytest.raises(FolderError):
        scan_folder(tmp_path / "a.mp3", EXTENSIONS)


def test_scan_empty_folder_or_no_audio(tmp_path):
    with pytest.raises(FolderError):
        scan_folder(tmp_path, EXTENSIONS)
    (tmp_path / "notes.txt").write_bytes(b"x")
    (tmp_path / "sub").mkdir()
    (tmp_path / "sub" / "a.mp3").write_bytes(b"x")
    with pytest.raises(FolderError):
        scan_folder(tmp_path, EXTENSIONS)


@pytest.mark.skipif(hasattr(os, "geteuid") and os.geteuid() == 0, reason="root can read anything")
def test_scan_unreadable_folder(tmp_path):
    folder = tmp_path / "locked"
    folder.mkdir()
    (folder / "a.mp3").write_bytes(b"x")
    folder.chmod(0)
    try:
        with pytest.raises(FolderError):
            scan_folder(folder, EXTENSIONS)
    finally:
        folder.chmod(0o755)


# ---- fingerprint (T025) --------------------------------------------------------------------


def test_fingerprint_is_the_sha256_of_the_bytes_and_leaves_the_file_unchanged(tmp_path):
    content = os.urandom(3 * 1024 * 1024 + 17)  # more than one read chunk
    path = tmp_path / "a.mp3"
    path.write_bytes(content)
    os.utime(path, ns=(1_700_000_000_000_000_000, 1_700_000_000_000_000_000))
    before = path.stat().st_mtime_ns
    assert fingerprint(path) == hashlib.sha256(content).hexdigest()
    assert path.stat().st_mtime_ns == before
    assert path.read_bytes() == content


# ---- Importer.run (T028) -------------------------------------------------------------------


def test_imports_new_files_and_reports_progress_and_summary(tmp_path):
    r = Run(tmp_path)
    r.add("Episode 01.mp3")
    r.add("cover.jpg")
    summary = r.run()
    assert summary.exit_code == EXIT_OK
    assert outcomes(summary) == [
        ("Episode 01.mp3", "imported", None),
        ("cover.jpg", "skipped", "not a supported audio file"),
    ]
    assert r.lines[0] == "[1/2] Episode 01.mp3 … imported (3m12s, 2 sentences)"
    assert r.lines[1] == "[2/2] cover.jpg … skipped: not a supported audio file"
    assert r.lines[2].startswith("Imported 1, skipped 1, failed 0 (in ")
    # the lesson body: title from the file name, the upload key, the lesson data
    (digest, body) = r.api.puts[0]
    assert digest == sha(b"Episode 01.mp3 audio")
    assert body["title"] == "Episode 01" and body["sourceName"] == "Episode 01.mp3"
    assert body["audioKey"].startswith("audio/")
    assert [s["text"] for s in body["result"]["segments"]] == ["Hello there.", "I am twenty years old."]
    # the playback file was uploaded with the given headers
    assert r.api.uploads[0][1] == {"Content-Type": "audio/mp4"}
    assert r.api.uploads[0][2] == b"m4a:Episode 01.mp3 audio"
    assert r.api.calls == ["lookup", "upload_url", "upload", "put"]


def test_the_server_settings_from_lookup_are_used(tmp_path):
    r = Run(tmp_path)
    r.api.max_duration_s = 120.0  # the fake file is 192 s long
    r.add("a.mp3")
    summary = r.run()
    assert outcomes(summary) == [("a.mp3", "skipped", "too long (max 2 min)")]


def test_already_imported_is_skipped(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3", b"one")
    r.api.imported.add(sha(b"one"))
    summary = r.run()
    assert outcomes(summary) == [("a.mp3", "skipped", "already imported")]
    assert summary.exit_code == EXIT_OK
    assert r.converter.calls == []  # not even probed


def test_too_long_is_skipped_with_max_minutes(tmp_path):
    r = Run(tmp_path, converter=FakeConverter(durations={"long.mp3": 5401.0}))
    r.add("long.mp3")
    summary = r.run()
    assert outcomes(summary) == [("long.mp3", "skipped", "too long (max 90 min)")]
    assert summary.exit_code == EXIT_OK
    assert ("asr", "long.mp3") not in r.converter.calls


def test_no_speech_fails_and_the_run_continues(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3", b"silence " + SILENT)
    r.add("b.mp3")
    summary = r.run()
    assert outcomes(summary) == [("a.mp3", "failed", "no speech found"), ("b.mp3", "imported", None)]
    assert summary.exit_code == EXIT_FAILED
    assert summary.lines()[1:] == ["Failed:", "  a.mp3 — no speech found"]


def test_not_english_fails_unless_the_check_is_off(tmp_path):
    r = Run(tmp_path)
    r.add("fr.mp3", b"bonjour " + FRENCH)
    assert outcomes(r.run()) == [("fr.mp3", "failed", "not English")]

    r2 = Run(tmp_path / "off", audioLanguageCheck=False)
    r2.add("fr.mp3", b"bonjour " + FRENCH)
    assert outcomes(r2.run()) == [("fr.mp3", "imported", None)]
    assert r2.transcriber.detected == []


def test_a_file_ffprobe_cannot_read_fails_as_cannot_read_file(tmp_path):
    r = Run(tmp_path, converter=FakeConverter(unreadable=("broken.mp3",)))
    r.add("broken.mp3")
    r.add("ok.mp3")
    summary = r.run()
    assert outcomes(summary) == [("broken.mp3", "failed", "cannot read file"), ("ok.mp3", "imported", None)]


def test_storage_full_fails_that_file_and_the_run_continues(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3", b"one")
    r.add("b.mp3", b"two")
    r.api.upload_errors[sha(b"one")] = StorageFull("full", 413)
    summary = r.run()
    assert outcomes(summary) == [("a.mp3", "failed", "storage full"), ("b.mp3", "imported", None)]
    assert summary.exit_code == EXIT_FAILED


@pytest.mark.parametrize(
    "where, error, reason",
    [
        ("upload", StorageUnavailable("cannot reach the audio store: ConnectError"), "storage unavailable"),
        ("put", ApiUnavailable("cannot reach the api: ConnectError"), "api unavailable"),
        ("upload_url", ApiUnavailable("api returned 503 after 5 attempts", 503), "api unavailable"),
    ],
)
def test_store_or_api_unreachable_mid_run_stops_with_exit_4(tmp_path, where, error, reason):
    r = Run(tmp_path)
    r.add("a.mp3", b"one")
    r.add("b.mp3", b"two")
    r.add("c.mp3", b"three")
    {"upload": r.api.upload_errors, "put": r.api.put_errors, "upload_url": r.api.upload_url_errors}[where][
        sha(b"two")
    ] = error
    summary = r.run()
    assert outcomes(summary) == [
        ("a.mp3", "imported", None),
        ("b.mp3", "failed", reason),
        ("c.mp3", "not processed", None),
    ]
    assert summary.exit_code == EXIT_FAILED
    assert summary.error and "stopped" in summary.error
    assert summary.lines()[-2:] == ["Not processed:", "  c.mp3"]
    assert ("probe", "c.mp3") not in r.converter.calls
    assert r.work_left() == []


def test_two_files_with_the_same_content_in_one_run(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3", b"same")
    r.add("copy of a.mp3", b"same")
    summary = r.run()
    assert outcomes(summary) == [
        ("a.mp3", "imported", None),
        ("copy of a.mp3", "skipped", "already imported"),
    ]
    assert [s for s, _ in r.api.upload_url_calls] == [sha(b"same")]  # the copy is not processed again
    assert len(r.api.puts) == 1


def test_upload_url_409_is_skipped_as_already_imported(tmp_path):
    # imported by another machine after the lookup: upload-url answers 409 already_imported
    r = Run(tmp_path)
    r.add("a.mp3", b"one")
    r.api.upload_url_errors[sha(b"one")] = Conflict("api returned 409", 409, {"code": "already_imported"})
    summary = r.run()
    assert outcomes(summary) == [("a.mp3", "skipped", "already imported")]
    assert summary.exit_code == EXIT_OK
    assert r.api.puts == []


def test_put_200_created_false_is_skipped_as_already_imported(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3", b"one")
    r.api.upload_url_errors = {}

    original_put = r.api.put_audio_lesson

    def put_existing(sha256, lesson):
        r.api.imported.add(sha256)
        return original_put(sha256, lesson)

    r.api.put_audio_lesson = put_existing
    assert outcomes(r.run()) == [("a.mp3", "skipped", "already imported")]


def test_the_work_folder_is_deleted_after_every_file(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3", b"one")
    r.add("b.mp3", b"silent " + SILENT)
    r.add("c.mp3", b"three")
    r.api.upload_errors[sha(b"three")] = StorageFull("full", 507)
    r.run()
    assert len(r.converter.work_dirs) == 3
    assert not any(d.exists() for d in r.converter.work_dirs)
    assert r.work_left() == []


def test_the_work_folder_is_deleted_on_ctrl_c(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3", b"one")
    r.add("b.mp3", b"two")

    def interrupt(*args):
        raise KeyboardInterrupt

    r.api.upload_file = interrupt
    summary = r.run()
    assert outcomes(summary) == [("a.mp3", "not processed", None), ("b.mp3", "not processed", None)]
    assert summary.exit_code == 130
    assert r.work_left() == []


def test_the_original_files_are_not_changed(tmp_path):
    r = Run(tmp_path)
    path = r.add("a.mp3", b"original bytes")
    os.utime(path, ns=(1_700_000_000_000_000_000, 1_700_000_000_000_000_000))
    r.run()
    assert path.read_bytes() == b"original bytes"
    assert path.stat().st_mtime_ns == 1_700_000_000_000_000_000
    assert sorted(p.name for p in r.folder.iterdir()) == ["a.mp3"]


def test_the_daily_counter_is_not_touched(tmp_path):
    r = Run(tmp_path)
    r.state_dir.mkdir()
    state = r.state_dir / STATE_FILE
    state.write_text(json.dumps({"date": "2026-12-13", "transcribeJobs": 3}) + "\n", encoding="utf-8")
    r.add("a.mp3")
    r.add("b.mp3")
    r.run()
    assert json.loads(state.read_text(encoding="utf-8")) == {"date": "2026-12-13", "transcribeJobs": 3}


def test_no_state_file_is_created(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    r.run()
    assert not (r.state_dir / STATE_FILE).exists()


def test_a_held_run_lock_exits_5_and_changes_nothing(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    with hold_run_lock(r.state_dir) as acquired:
        assert acquired
        summary = r.run()
    assert summary.exit_code == EXIT_LOCKED
    assert summary.files == [] and r.api.calls == [] and r.converter.calls == []


def test_a_missing_folder_exits_3(tmp_path):
    r = Run(tmp_path)
    summary = r.importer().run(tmp_path / "nope")
    assert summary.exit_code == EXIT_FOLDER
    assert r.api.calls == []


def test_not_library_device_stops_before_the_first_file(tmp_path):
    """004 T032: `403 not_library_device` on lookup → the setup-cli message, nothing done."""
    r = Run(
        tmp_path, api=FakeApi(lookup_error=Forbidden("api returned 403", 403, {"code": "not_library_device"}))
    )
    r.add("a.mp3")
    r.add("b.mp3")
    summary = r.run()
    assert summary.exit_code == EXIT_API
    assert summary.error == NOT_LIBRARY_MESSAGE
    assert NOT_LIBRARY_MESSAGE == (
        "This worker is not allowed to add to the library. Ask the operator to run device:library."
    )
    assert summary.files == [] and r.lines == []
    assert r.converter.calls == []
    assert r.api.calls == ["lookup"]


@pytest.mark.parametrize(
    "error", [Unauthorized("api returned 401", 401), ApiUnavailable("cannot reach the api")]
)
def test_token_rejected_or_api_unreachable_at_start_exits_1(tmp_path, error):
    r = Run(tmp_path, api=FakeApi(lookup_error=error))
    r.add("a.mp3")
    summary = r.run()
    assert summary.exit_code == EXIT_API
    assert summary.files == [] and r.converter.calls == []


def test_token_rejected_mid_run_stops_with_exit_1(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3", b"one")
    r.add("b.mp3", b"two")
    r.api.upload_url_errors[sha(b"one")] = Unauthorized("api returned 401", 401)
    summary = r.run()
    assert summary.exit_code == EXIT_API
    assert outcomes(summary) == [("a.mp3", "not processed", None), ("b.mp3", "not processed", None)]


def test_dry_run_lists_without_transcribing_or_uploading(tmp_path):
    r = Run(tmp_path, converter=FakeConverter(durations={"long.mp3": 9000.0}))
    r.add("a.mp3", b"one")
    r.add("done.mp3", b"done")
    r.add("long.mp3", b"long")
    r.add("notes.txt")
    r.api.imported.add(sha(b"done"))
    summary = r.run(dry_run=True)
    assert outcomes(summary) == [
        ("a.mp3", "would import", None),
        ("done.mp3", "skipped", "already imported"),
        ("long.mp3", "skipped", "too long (max 90 min)"),
        ("notes.txt", "skipped", "not a supported audio file"),
    ]
    assert summary.exit_code == EXIT_OK
    assert r.api.calls == ["lookup"]
    assert [c for c, _ in r.converter.calls] == ["probe", "probe"]
    assert r.lines[0] == "[1/4] a.mp3 … would import (3m12s)"
    assert r.lines[-1].startswith("Would import 1, skipped 3, failed 0 (in ")


def test_summary_format():
    summary = ImportSummary(
        folder=Path("/x"),
        files=[
            FileOutcome("a.mp3", "imported", duration_s=192, sentences=142),
            FileOutcome("b.mp3", "skipped", "already imported"),
            FileOutcome("Episode 06.mp3", "failed", "no speech found"),
        ],
        elapsed_s=3840,
    )
    assert summary.lines() == [
        "Imported 1, skipped 1, failed 1 (in 1h04m).",
        "Failed:",
        "  Episode 06.mp3 — no speech found",
    ]
    assert format_duration(192) == "3m12s"
    assert format_duration(59.6, long=True) == "1m00s"


def test_upload_urls_never_reach_the_output_or_the_log(tmp_path, caplog):
    import logging

    caplog.set_level(logging.DEBUG)
    r = Run(tmp_path)
    r.add("a.mp3")
    r.run()
    text = "\n".join(r.lines) + "\n".join(rec.getMessage() for rec in caplog.records)
    assert "store.test" not in text and "X-Amz-Signature" not in text


# ---- level estimate (spec 004 US7, T072) ---------------------------------------------------

LEVEL_ANSWER = json.dumps(
    {
        "level": "B1",
        "confidence": "medium",
        "reasons": ["Từ vựng quen thuộc, tốc độ vừa."],
        "hardWords": ["twenty years old"],
    },
    ensure_ascii=False,
)


def test_the_level_is_estimated_and_printed_per_file(tmp_path):
    r = Run(tmp_path)
    r.steps.llm.level_answer = LEVEL_ANSWER
    r.add("Episode 12.mp3")
    summary = r.run()
    assert summary.exit_code == EXIT_OK
    assert r.lines[0] == "[1/1] Episode 12.mp3 … imported (3m12s, 2 sentences, level B1, estimate)"
    assert len(r.steps.llm.level_prompts) == 1
    (_, body) = r.api.puts[0]
    estimate = body["result"]["levelEstimate"]
    assert estimate["level"] == "B1" and estimate["promptVersion"] == "level-v1"
    assert estimate["hardWords"] == ["twenty years old"]
    assert summary.files[0].level == "B1"


def test_no_valid_level_still_imports_and_prints_no_level(tmp_path):
    r = Run(tmp_path)
    r.steps.llm.level_answer = LEVEL_ANSWER.replace("B1", "Z9")
    r.add("Episode 12.mp3")
    summary = r.run()
    assert outcomes(summary) == [("Episode 12.mp3", "imported", None)]
    assert r.lines[0] == "[1/1] Episode 12.mp3 … imported (3m12s, 2 sentences)"
    assert "levelEstimate" not in r.api.puts[0][1]["result"]


def test_the_lookup_level_settings_turn_the_level_step_off(tmp_path):
    api = FakeApi(level_estimate={"enabled": False, "runs": 1, "maxWords": 6000})
    r = Run(tmp_path, api=api)
    r.steps.llm.level_answer = LEVEL_ANSWER
    r.add("Episode 12.mp3")
    summary = r.run()
    assert outcomes(summary) == [("Episode 12.mp3", "imported", None)]
    assert r.steps.llm.level_prompts == []
    assert "levelEstimate" not in r.api.puts[0][1]["result"]


def test_the_lookup_level_settings_set_the_number_of_runs(tmp_path):
    api = FakeApi(level_estimate={"enabled": True, "runs": 3, "maxWords": 6000})
    r = Run(tmp_path, api=api)
    r.steps.llm.level_answer = LEVEL_ANSWER
    r.add("Episode 12.mp3")
    r.run()
    assert len(r.steps.llm.level_prompts) == 3


# ---- category choice (fast 20261216-212457, changed by spec 006 R1 / T016) ---------------


def test_category_id_sends_the_id_with_every_lesson_and_names_it(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    r.add("b.mp3")
    summary = r.run(category=CategoryRequest(category_id=TRAVEL_ID))
    assert summary.exit_code == EXIT_OK
    assert [body.get("categoryId") for _, body in r.api.puts] == [TRAVEL_ID, TRAVEL_ID]
    assert all("category" not in body for _, body in r.api.puts)
    assert r.lines[0] == f'Category: "Travel" ({TRAVEL_ID})'
    assert summary.category == "Travel"


def test_an_unknown_category_id_stops_before_the_first_file(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    summary = r.run(category=CategoryRequest(category_id="0193a4c9-0000-7000-8000-000000000009"))
    assert summary.exit_code == EXIT_SETTINGS
    assert summary.error == 'No category with this id. Run "worker categories" to see the ids.'
    assert r.api.calls == ["lookup", "categories"]
    assert summary.files == [] and r.converter.calls == []


def test_a_name_is_found_ignoring_letter_case_and_outer_spaces(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    summary = r.run(category=CategoryRequest(name="  business "))
    assert summary.exit_code == EXIT_OK
    assert r.api.puts[0][1]["categoryId"] == BUSINESS_ID
    assert "createCategory" not in r.api.puts[0][1]


def test_an_unknown_name_stops_with_close_names(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    summary = r.run(category=CategoryRequest(name="Bussiness"))
    assert summary.exit_code == EXIT_SETTINGS
    assert summary.error == (
        'No category named "Bussiness". Did you mean: Business? Add --create-category to create it.'
    )
    assert r.api.puts == [] and r.converter.calls == []


def test_an_unknown_name_with_no_close_name_says_so(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    summary = r.run(category=CategoryRequest(name="Podcasts"))
    assert summary.exit_code == EXIT_SETTINGS
    assert summary.error == 'No category named "Podcasts". Add --create-category to create it.'


def test_create_category_sends_the_name_with_the_create_flag(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    summary = r.run(category=CategoryRequest(name="Podcasts", create=True))
    assert summary.exit_code == EXIT_OK
    body = r.api.puts[0][1]
    assert body["category"] == "Podcasts" and body["createCategory"] is True
    assert "categoryId" not in body
    assert r.lines[0] == 'Category: "Podcasts" (new, created with the first stored lesson)'


def test_create_category_with_an_existing_name_uses_that_category(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    r.run(category=CategoryRequest(name="travel", create=True))
    body = r.api.puts[0][1]
    assert body["categoryId"] == TRAVEL_ID and "createCategory" not in body


def test_the_picker_asks_until_a_valid_number_and_offers_no_category(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    answers = iter(["", "9", "x", "2"])
    prompts: list[str] = []

    def ask(prompt: str) -> str:
        prompts.append(prompt)
        return next(answers)

    summary = r.run(ask=ask)
    assert summary.exit_code == EXIT_OK
    assert r.api.puts[0][1]["categoryId"] == TRAVEL_ID
    assert prompts == ["Chọn chủ đề (số): "] * 4
    assert r.lines[:3] == ["  0. Không có chủ đề", "  1. Business (12)", "  2. Travel (0)"]


def test_the_picker_answer_0_imports_without_a_category(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    summary = r.run(ask=lambda prompt: "0")
    assert summary.exit_code == EXIT_OK
    assert "categoryId" not in r.api.puts[0][1] and "category" not in r.api.puts[0][1]


def test_ctrl_c_in_the_picker_exits_130_and_changes_nothing(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")

    def ask(prompt: str) -> str:
        raise KeyboardInterrupt

    summary = r.run(ask=ask)
    assert summary.exit_code == EXIT_INTERRUPTED
    assert r.api.puts == []


def test_no_category_and_no_terminal_stops_before_the_first_file(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    summary = r.importer(ask=None).run(r.folder, category=None)
    assert summary.exit_code == EXIT_SETTINGS
    assert summary.error == "Choose a category for this import (--category-id or --category)."
    assert r.api.puts == [] and r.converter.calls == []


def test_the_category_check_comes_after_the_library_device_check(tmp_path):
    r = Run(
        tmp_path, api=FakeApi(lookup_error=Forbidden("api returned 403", 403, {"code": "not_library_device"}))
    )
    r.add("a.mp3")
    summary = r.run(category=CategoryRequest(category_id=TRAVEL_ID))
    assert summary.exit_code == EXIT_API
    assert summary.error == NOT_LIBRARY_MESSAGE
    assert r.api.calls == ["lookup"]


def test_a_refused_category_list_stops_with_exit_1(tmp_path):
    r = Run(tmp_path, api=FakeApi(categories_error=Unauthorized("api returned 401", 401)))
    r.add("a.mp3")
    summary = r.run(category=CategoryRequest(category_id=TRAVEL_ID))
    assert summary.exit_code == EXIT_API
    assert "worker register" in summary.error


def test_dry_run_names_the_resolved_category_and_stores_nothing(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    summary = r.run(dry_run=True, category=CategoryRequest(category_id=TRAVEL_ID))
    assert r.lines[0] == f'Category: "Travel" ({TRAVEL_ID})'
    assert r.api.calls == ["lookup", "categories"]
    assert summary.exit_code == EXIT_OK


def test_dry_run_reports_the_same_category_error(tmp_path):
    r = Run(tmp_path)
    r.add("a.mp3")
    summary = r.run(dry_run=True, category=CategoryRequest(name="Bussiness"))
    assert summary.exit_code == EXIT_SETTINGS


# ---- listening quiz (spec 007, T022) --------------------------------------------------------


def test_the_lookup_quiz_settings_send_the_quiz_with_the_lesson(tmp_path):
    r = Run(tmp_path, api=FakeApi(quiz=QUIZ_SETTINGS))
    r.add("Episode 12.mp3")
    assert r.run().exit_code == EXIT_OK
    quiz = r.api.puts[0][1]["result"]["quiz"]
    assert quiz["promptVersion"] == "quiz-v1"
    assert len(quiz["questions"]) == 6  # 192 s


@pytest.mark.parametrize("quiz", [None, {**QUIZ_SETTINGS, "enabled": False}])
def test_without_lookup_quiz_settings_no_quiz_is_made(tmp_path, quiz):
    r = Run(tmp_path, api=FakeApi(quiz=quiz))
    r.add("Episode 12.mp3")
    assert r.run().exit_code == EXIT_OK
    assert "quiz" not in r.api.puts[0][1]["result"]
    assert r.steps.llm.quiz.token_limits == []
