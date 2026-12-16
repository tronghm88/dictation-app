import hashlib
import json

import httpx
import pytest
import respx

from worker.cli import main


def test_version_command(capsys):
    assert main(["version"]) == 0
    assert capsys.readouterr().out.strip() == "0.1.0"


def test_run_once_is_listed_in_help(capsys):
    import pytest

    with pytest.raises(SystemExit):
        main(["--help"])
    assert "run-once" in capsys.readouterr().out


def test_run_once_without_api_url_exits_1(tmp_path, monkeypatch, capsys):
    from worker.api_client import InMemoryTokenStore

    monkeypatch.delenv("DICTATION_API_URL", raising=False)
    assert main(["run-once"], token_store=InMemoryTokenStore("t"), config_dir=tmp_path) == 1
    assert "worker register" in capsys.readouterr().err


def test_run_once_refuses_to_start_without_model_settings(tmp_path, monkeypatch, capsys):
    from worker.api_client import InMemoryTokenStore

    monkeypatch.delenv("DICTATION_API_URL", raising=False)
    (tmp_path / "config.json").write_text('{"apiUrl": "http://api.test"}', encoding="utf-8")
    assert main(["run-once"], token_store=InMemoryTokenStore("t"), config_dir=tmp_path) == 2
    err = capsys.readouterr().err
    assert "asrModel" in err and "llmModel" in err


def test_run_once_with_empty_queue_exits_0_and_writes_daily_log(tmp_path, monkeypatch):
    import json

    import httpx
    import respx

    from worker.api_client import InMemoryTokenStore

    monkeypatch.delenv("DICTATION_API_URL", raising=False)
    config = {
        "apiUrl": "http://api.test",
        "asrModel": "test-asr",
        "llmModel": "test-llm",
        "logDir": str(tmp_path / "logs"),
    }
    (tmp_path / "config.json").write_text(json.dumps(config), encoding="utf-8")

    with respx.mock(base_url="http://api.test") as api:
        api.post("/api/ingest/jobs/next").mock(return_value=httpx.Response(204))
        code = main(
            ["run-once", "--no-delay"],
            token_store=InMemoryTokenStore("secret-device-token"),
            config_dir=tmp_path,
            steps_factory=lambda cfg: object(),
        )
    assert code == 0
    logs = list((tmp_path / "logs").glob("worker-*.log"))
    assert len(logs) == 1
    text = logs[0].read_text(encoding="utf-8")
    assert "no queued job" in text
    assert "secret-device-token" not in text


# ---- 002 T030: `worker import-audio <folder> [--dry-run]` --------------------------------

API = "http://api.test"
STORE_URL = "https://store.test/lessons/audio/x.m4a?X-Amz-Signature=secret-signature"
KEY = "audio/0b6f3c1e-9a7d-4b8e-8f00-2b7c1d9e4a11.m4a"
VIDEO_ID = "5d1c2b3a-0000-4000-8000-000000000001"


def import_steps(config):
    from test_importer import ContentAligner, FakeConverter, LanguageTranscriber, NoDownloader
    from test_run_once import FakeAnalyzer, FakeLlm, FakeNer

    from worker.lesson import PipelineSteps

    return PipelineSteps(
        downloader=NoDownloader(),
        transcriber=LanguageTranscriber(),
        aligner=ContentAligner(),
        ner=FakeNer(),
        llm=FakeLlm(),
        analyzer=FakeAnalyzer(),
        zipf=lambda word: 2.0,
        converter=FakeConverter(),
    )


@pytest.fixture
def setup(tmp_path, monkeypatch):
    """A registered worker with model settings, and a folder with one audio file."""
    monkeypatch.delenv("DICTATION_API_URL", raising=False)
    config_dir = tmp_path / "config"
    config_dir.mkdir()
    config = {
        "apiUrl": API,
        "asrModel": "test-asr",
        "llmModel": "test-llm",
        "logDir": str(tmp_path / "logs"),
        "audioDir": str(tmp_path / "work"),
    }
    (config_dir / "config.json").write_text(json.dumps(config), encoding="utf-8")
    folder = tmp_path / "folder"
    folder.mkdir()
    (folder / "a.mp3").write_bytes(b"episode audio")
    return config_dir, folder


def lookup_answer(imported: list[str] | None = None) -> dict:
    return {
        "imported": [{"sha256": s, "videoId": VIDEO_ID, "title": None} for s in imported or []],
        "config": {"segmentation": {}, "asr": {}, "audio": {"maxBytes": 52428800}},
        "limits": {"maxDurationS": 5400},
    }


def mock_api(api, lookup=None):
    routes = {
        "lookup": api.post(f"{API}/api/ingest/audio-lessons/lookup").mock(
            return_value=lookup or httpx.Response(200, json=lookup_answer())
        ),
        "upload_url": api.post(f"{API}/api/ingest/audio-lessons/upload-url").mock(
            return_value=httpx.Response(
                200,
                json={
                    "url": STORE_URL,
                    "method": "PUT",
                    "headers": {"Content-Type": "audio/mp4"},
                    "key": KEY,
                    "expiresAt": "2026-12-13T10:15:00Z",
                },
            )
        ),
        "store": api.put(STORE_URL).mock(return_value=httpx.Response(200)),
        "put": api.put(url__regex=rf"{API}/api/ingest/audio-lessons/[0-9a-f]{{64}}").mock(
            return_value=httpx.Response(201, json={"videoId": VIDEO_ID, "created": True})
        ),
    }
    return routes


def run_import(config_dir, *args):
    from worker.api_client import InMemoryTokenStore

    return main(
        ["import-audio", *args],
        token_store=InMemoryTokenStore("secret-device-token"),
        config_dir=config_dir,
        steps_factory=import_steps,
        sleep=lambda s: None,
    )


def test_import_audio_and_dry_run_parse():
    from worker.cli import build_parser

    args = build_parser().parse_args(["import-audio", "/music"])
    assert (args.command, args.folder, args.dry_run) == ("import-audio", "/music", False)
    assert build_parser().parse_args(["import-audio", "/music", "--dry-run"]).dry_run is True


def test_import_exit_0_with_progress_and_summary_lines(setup, capsys, tmp_path):
    config_dir, folder = setup
    (folder / "cover.jpg").write_bytes(b"jpg")
    with respx.mock(assert_all_called=False) as api:
        routes = mock_api(api)
        code = run_import(config_dir, str(folder))
    out = capsys.readouterr().out.splitlines()
    assert code == 0
    assert out[0] == "[1/2] a.mp3 … imported (3m12s, 2 sentences)"
    assert out[1] == "[2/2] cover.jpg … skipped: not a supported audio file"
    assert out[2].startswith("Imported 1, skipped 1, failed 0 (in ") and out[2].endswith(").")
    assert routes["store"].call_count == 1 and routes["put"].call_count == 1
    put_path = routes["put"].calls.last.request.url.path
    assert put_path.endswith(hashlib.sha256(b"episode audio").hexdigest())
    # the same lines go to the daily log file; no upload URL, signature or token anywhere
    log_text = next((tmp_path / "logs").glob("worker-*.log")).read_text(encoding="utf-8")
    assert "a.mp3 … imported" in log_text
    for secret in ("store.test", "secret-signature", "secret-device-token"):
        assert secret not in log_text and secret not in "\n".join(out)
    assert not any((tmp_path / "work").iterdir())  # work folders deleted


def test_import_dry_run_makes_no_upload_url_or_put_call(setup, capsys):
    config_dir, folder = setup
    with respx.mock(assert_all_called=False) as api:
        routes = mock_api(api)
        code = run_import(config_dir, str(folder), "--dry-run")
    out = capsys.readouterr().out
    assert code == 0
    assert "[1/1] a.mp3 … would import (3m12s)" in out
    assert "Would import 1, skipped 0, failed 0" in out
    assert routes["lookup"].call_count == 1
    assert routes["upload_url"].call_count == 0
    assert routes["store"].call_count == 0
    assert routes["put"].call_count == 0


def test_import_exit_1_without_api_url(tmp_path, monkeypatch, capsys):
    monkeypatch.delenv("DICTATION_API_URL", raising=False)
    assert run_import(tmp_path, str(tmp_path)) == 1
    assert "worker register" in capsys.readouterr().err


@pytest.mark.parametrize(
    "response, message",
    [
        (httpx.Response(401, json={"title": "Unauthorized"}), "worker register"),
        (
            httpx.Response(403, json={"code": "not_library_device"}),
            "This worker is not allowed to add to the library. Ask the operator to run device:library.",
        ),
    ],
)
def test_import_exit_1_when_the_token_or_device_is_refused(setup, capsys, response, message):
    config_dir, folder = setup
    with respx.mock(assert_all_called=False) as api:
        routes = mock_api(api, lookup=response)
        code = run_import(config_dir, str(folder))
    captured = capsys.readouterr()
    assert code == 1
    assert message in captured.err
    assert captured.out == ""  # stopped before the first file
    assert routes["upload_url"].call_count == 0


def test_import_exit_2_with_missing_or_invalid_settings(setup, capsys):
    config_dir, folder = setup
    path = config_dir / "config.json"
    path.write_text(json.dumps({"apiUrl": API}), encoding="utf-8")
    assert run_import(config_dir, str(folder)) == 2
    assert "asrModel" in capsys.readouterr().err
    path.write_text(
        json.dumps({"apiUrl": API, "asrModel": "a", "llmModel": "b", "audioExtensions": ["mp3!"]}),
        encoding="utf-8",
    )
    assert run_import(config_dir, str(folder)) == 2
    assert "audioExtensions" in capsys.readouterr().err


def test_import_exit_3_for_a_missing_or_empty_folder(setup, capsys, tmp_path):
    config_dir, _ = setup
    with respx.mock(assert_all_called=False) as api:
        routes = mock_api(api)
        assert run_import(config_dir, str(tmp_path / "nope")) == 3
        empty = tmp_path / "empty"
        empty.mkdir()
        assert run_import(config_dir, str(empty)) == 3
    assert routes["lookup"].call_count == 0
    assert "Nothing was changed" in capsys.readouterr().err


def test_import_exit_4_when_a_file_failed(setup, capsys):
    from test_importer import SILENT

    config_dir, folder = setup
    (folder / "b.mp3").write_bytes(b"silence " + SILENT)
    with respx.mock(assert_all_called=False) as api:
        mock_api(api)
        code = run_import(config_dir, str(folder))
    out = capsys.readouterr().out
    assert code == 4
    assert "[2/2] b.mp3 … failed: no speech found" in out
    assert "Imported 1, skipped 0, failed 1" in out
    assert "Failed:\n  b.mp3 — no speech found" in out


def test_import_exit_5_when_another_run_is_active(setup, capsys):
    from worker.runner import hold_run_lock

    config_dir, folder = setup
    with respx.mock(assert_all_called=False) as api:
        routes = mock_api(api)
        with hold_run_lock(config_dir) as acquired:
            assert acquired
            code = run_import(config_dir, str(folder))
    assert code == 5
    assert "Another worker run is active" in capsys.readouterr().err
    assert routes["lookup"].call_count == 0


# ---- import-audio --category (fast 20261216-212457) ----------------------------------------


def test_import_category_is_cleaned_and_sent(setup):
    config_dir, folder = setup
    with respx.mock(assert_all_called=False) as api:
        routes = mock_api(api)
        # "i" + combining dot below, as macOS gives it in a file name: sent as one composed letter
        code = run_import(config_dir, str(folder), "--category", "  Du li\u0323ch ")
    assert code == 0
    assert json.loads(routes["put"].calls.last.request.content)["category"] == "Du l\u1ecbch"


@pytest.mark.parametrize("name", ["", "   ", "x" * 61])
def test_import_category_not_allowed_exits_2_before_anything(setup, capsys, name):
    config_dir, folder = setup
    with respx.mock(assert_all_called=False) as api:
        routes = mock_api(api)
        with pytest.raises(SystemExit) as stop:
            run_import(config_dir, str(folder), "--category", name)
    assert stop.value.code == 2
    assert "the category name must be 1 to 60 characters long" in capsys.readouterr().err
    assert routes["lookup"].call_count == 0
