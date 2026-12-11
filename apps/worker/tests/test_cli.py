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
