"""006 T029: `worker status` reads `status.json` and the serve lock; it never calls the api."""

from __future__ import annotations

import json
import os

from worker.cli import main
from worker.serve import hold_serve_lock


def write_status(state_dir, **fields):
    state_dir.mkdir(parents=True, exist_ok=True)
    data = {
        "pid": os.getpid(),
        "state": "processing",
        "jobId": "0193a4c2-0000-7000-8000-00000000000a",
        "jobType": "transcribe",
        "stage": "transcribing",
        "doneToday": 7,
        "limitLeftToday": 13,
        "cooldownUntil": None,
        "lastError": None,
        "updatedAt": "2026-12-23T09:12:00Z",
        **fields,
    }
    (state_dir / "status.json").write_text(json.dumps(data), encoding="utf-8")


def test_running_shows_the_job_the_day_and_exit_0(tmp_path, capsys):
    write_status(tmp_path)
    with hold_serve_lock(tmp_path):
        code = main(["status"], config_dir=tmp_path)
    out = capsys.readouterr().out.splitlines()
    assert code == 0
    assert out[0] == f"Worker: running (pid {os.getpid()})"
    assert (
        out[1] == "Now: processing job 0193a4c2-0000-7000-8000-00000000000a (transcribe, stage: transcribing)"
    )
    assert out[2] == "Today: 7 jobs, 13 left"
    assert out[3] == "YouTube: allowed"
    assert out[4] == "Last error: —"


def test_cooldown_and_last_error_are_shown(tmp_path, capsys):
    write_status(
        tmp_path,
        state="cooldown",
        jobId=None,
        jobType=None,
        stage=None,
        cooldownUntil="2026-12-24T09:12:00Z",
        lastError="api cannot be reached",
    )
    with hold_serve_lock(tmp_path):
        main(["status"], config_dir=tmp_path)
    out = capsys.readouterr().out
    assert "Now: idle (YouTube cool-down)" in out
    assert "YouTube: paused until " in out and "(cool-down)" in out
    assert "Last error: api cannot be reached" in out


def test_stopped_when_the_serve_lock_is_free_exit_3(tmp_path, capsys):
    write_status(tmp_path)
    assert main(["status"], config_dir=tmp_path) == 3
    assert capsys.readouterr().out.splitlines()[0] == "Worker: stopped"


def test_stopped_without_a_status_file(tmp_path, capsys):
    assert main(["status"], config_dir=tmp_path) == 3
    assert "Worker: stopped" in capsys.readouterr().out


def test_a_dead_pid_is_stopped_even_with_a_leftover_lock_file(tmp_path, capsys):
    write_status(tmp_path, pid=999_999)
    (tmp_path / "serve.lock").write_text("", encoding="utf-8")
    assert main(["status"], config_dir=tmp_path) == 3


def test_status_never_calls_the_api(tmp_path, monkeypatch, capsys):
    import httpx

    def boom(*args, **kwargs):
        raise AssertionError("status must not call the api")

    monkeypatch.setattr(httpx.Client, "request", boom)
    write_status(tmp_path)
    with hold_serve_lock(tmp_path):
        assert main(["status"], config_dir=tmp_path) == 0


def test_no_machine_limit_is_shown(tmp_path, capsys):
    """fast 20261225-121500: `dailyVideoLimit: null` → status.json has `limitLeftToday: null`."""
    write_status(tmp_path, limitLeftToday=None)
    with hold_serve_lock(tmp_path):
        main(["status"], config_dir=tmp_path)
    assert capsys.readouterr().out.splitlines()[2] == "Today: 7 jobs, no limit"
