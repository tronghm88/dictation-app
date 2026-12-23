"""006 T026–T028: `worker serve` — the always-on loop (spec 006 Story 2, research R2).

The loop is tested with a fake cycle and a fake sleep/clock, so nothing waits for real. The stop
path of a running job is tested on the real Runner with the fakes of test_run_once.py.
"""

from __future__ import annotations

import json
import logging
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import pytest
from test_run_once import Harness, job

from worker.config import ServeSettings
from worker.runner import CycleResult, WorkerStopping
from worker.serve import EXIT_ALREADY_RUNNING, Server, hold_serve_lock

START = datetime(2026, 12, 23, 9, 0, tzinfo=UTC)


class FakeTime:
    """Sleep moves the clock; no real wait."""

    def __init__(self) -> None:
        self.now = START
        self.sleeps: list[float] = []

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.now += timedelta(seconds=seconds)

    def clock(self) -> datetime:
        return self.now


class Cycles:
    """Plays a list of cycle results, then asks the server to stop."""

    def __init__(self, results: list[CycleResult]) -> None:
        self.results = list(results)
        self.server: Server | None = None
        self.calls = 0

    def __call__(self) -> CycleResult:
        self.calls += 1
        if not self.results:
            assert self.server is not None
            self.server.stop()
            return CycleResult.NO_JOB
        return self.results.pop(0)


def make_server(tmp_path: Path, results: list[CycleResult], t: FakeTime | None = None, **settings) -> tuple:
    t = t or FakeTime()
    cycles = Cycles(results)
    server = Server(
        cycles,
        ServeSettings.model_validate(settings),
        tmp_path / "state",
        sleep=t.sleep,
        now=t.clock,
        today=lambda: t.now.astimezone().date(),
        status_extra=lambda: {"doneToday": 3, "limitLeftToday": 17},
    )
    cycles.server = server
    return server, cycles, t


def read_status(tmp_path: Path) -> dict:
    return json.loads((tmp_path / "state" / "status.json").read_text(encoding="utf-8"))


# ---- idle wait (T026) --------------------------------------------------------------------


def test_waits_the_minimum_after_a_job_and_doubles_up_to_the_maximum_when_idle(tmp_path):
    results = [
        CycleResult.JOB_DONE,
        CycleResult.NO_JOB,
        CycleResult.NO_JOB,
        CycleResult.NO_JOB,
        CycleResult.JOB_DONE,
        CycleResult.NO_JOB,
    ]
    server, _, t = make_server(tmp_path, results, pollMinS=30, pollMaxS=100)
    assert server.run() == 0
    assert t.sleeps == [30, 30, 60, 100, 30, 30]


def test_default_wait_keeps_a_new_job_within_two_minutes(tmp_path):
    server, _, t = make_server(tmp_path, [CycleResult.NO_JOB] * 5)
    server.run()
    assert max(t.sleeps) == 120 and t.sleeps[0] == 60


def test_a_reached_limit_waits_the_maximum_and_logs_once_per_day(tmp_path, caplog):
    results = [CycleResult.LIMIT_REACHED] * 3 + [CycleResult.CAP_REACHED] * 2
    server, _, t = make_server(tmp_path, results)
    with caplog.at_level(logging.INFO, logger="worker.serve"):
        server.run()
    assert t.sleeps[:5] == [120] * 5
    assert sum("daily limit reached" in r.message for r in caplog.records) == 1


def test_the_limit_message_comes_again_on_the_next_local_day(tmp_path, caplog):
    t = FakeTime()
    server, cycles, _ = make_server(tmp_path, [CycleResult.LIMIT_REACHED], t)

    def later() -> CycleResult:
        cycles.calls += 1
        if cycles.calls == 2:
            t.now += timedelta(days=1)
        if cycles.calls > 2:
            server.stop()
        return CycleResult.LIMIT_REACHED

    server._cycle = later  # noqa: SLF001 - drive the day change from the cycle
    with caplog.at_level(logging.INFO, logger="worker.serve"):
        server.run()
    assert sum("daily limit reached" in r.message for r in caplog.records) == 2


def test_an_unreachable_api_never_ends_the_loop_and_is_logged_once(tmp_path, caplog):
    results = [CycleResult.API_UNREACHABLE] * 4 + [CycleResult.JOB_DONE]
    server, _, t = make_server(tmp_path, results)
    with caplog.at_level(logging.INFO, logger="worker.serve"):
        assert server.run() == 0
    assert t.sleeps[:4] == [60, 120, 120, 120]
    assert sum("api cannot be reached" in r.message for r in caplog.records) == 1
    assert any("api reachable again" in r.message for r in caplog.records)


def test_a_rejected_token_is_logged_once_and_checked_every_maximum_wait(tmp_path, caplog):
    server, _, t = make_server(tmp_path, [CycleResult.UNAUTHORIZED] * 3)
    with caplog.at_level(logging.INFO, logger="worker.serve"):
        server.run()
    assert t.sleeps[:3] == [120, 120, 120]
    messages = [r.message for r in caplog.records if "worker register" in r.message]
    assert len(messages) == 1
    assert read_status(tmp_path)["state"] == "stopped"  # written when the loop ends


def test_a_busy_run_lock_skips_the_cycle_and_is_logged_once(tmp_path, caplog):
    server, _, t = make_server(tmp_path, [CycleResult.LOCK_BUSY] * 3 + [CycleResult.NO_JOB])
    with caplog.at_level(logging.INFO, logger="worker.serve"):
        server.run()
    assert t.sleeps[:3] == [60, 60, 60]
    assert sum("waiting for another worker run" in r.message for r in caplog.records) == 1


def test_status_file_shows_the_state_after_each_cycle(tmp_path):
    server, cycles, _ = make_server(tmp_path, [CycleResult.LIMIT_REACHED])
    states: list[str] = []
    original = cycles.__call__

    def watch() -> CycleResult:
        if (tmp_path / "state" / "status.json").exists():
            states.append(read_status(tmp_path)["state"])
        return original()

    server._cycle = watch  # noqa: SLF001
    server.run()
    status = read_status(tmp_path)
    assert states == ["idle", "limit_reached"]
    assert status["doneToday"] == 3 and status["limitLeftToday"] == 17
    assert status["pid"] > 0 and status["updatedAt"].endswith("Z")


def test_a_second_serve_exits_5(tmp_path):
    with hold_serve_lock(tmp_path / "state") as first:
        assert first is True
        server, cycles, _ = make_server(tmp_path, [CycleResult.NO_JOB])
        assert server.run() == EXIT_ALREADY_RUNNING
        assert cycles.calls == 0


# ---- stopping (T027) ---------------------------------------------------------------------


def test_a_stop_while_idle_ends_at_once_with_exit_0(tmp_path):
    t = FakeTime()
    server, cycles, _ = make_server(tmp_path, [CycleResult.NO_JOB] * 10, t)

    def sleep(seconds: float) -> None:
        raise WorkerStopping  # the signal handler raises while the loop sleeps

    server._sleep = sleep  # noqa: SLF001
    assert server.run() == 0
    assert cycles.calls == 1
    assert read_status(tmp_path)["state"] == "stopped"


def test_a_stop_during_a_job_gives_the_job_back_and_deletes_the_work_folder(tmp_path):
    h = Harness(tmp_path, jobs=[job()], limit=5, download_error=WorkerStopping())
    runner = h.runner(delay=False)
    with pytest.raises(WorkerStopping):
        runner.run_cycle()
    assert h.client.fails == [(h.client.fails[0][0], "The worker was stopped", True)]
    assert h.client.fail_codes == ["worker_stopped"]
    assert h.client.results == []
    assert h.audio_left() == []


def test_run_cycle_reports_each_outcome(tmp_path):
    h = Harness(tmp_path, jobs=[job()], limit=1)
    runner = h.runner(delay=False)
    assert runner.run_cycle() is CycleResult.JOB_DONE
    assert runner.run_cycle() is CycleResult.LIMIT_REACHED  # local limit of 1
    h2 = Harness(tmp_path / "b", jobs=[], limit=5)
    assert h2.runner(delay=False).run_cycle() is CycleResult.NO_JOB


def test_run_cycle_skips_when_another_run_holds_the_lock(tmp_path):
    from worker.runner import hold_run_lock

    h = Harness(tmp_path, jobs=[job()], limit=5)
    with hold_run_lock(tmp_path / "state") as acquired:
        assert acquired
        assert h.runner(delay=False).run_cycle() is CycleResult.LOCK_BUSY
    assert h.client.next_calls == 0


def test_run_cycle_cap_and_api_errors(tmp_path):
    from worker.api_client import ApiUnavailable, Unauthorized

    h = Harness(tmp_path, jobs=[job()], limit=5)
    h.client.cap_after = 0
    assert h.runner(delay=False).run_cycle() is CycleResult.CAP_REACHED

    class Down(type(h.client)):
        def next_job(self, types):
            raise self.error

    for error, expected in (
        (ApiUnavailable("down"), CycleResult.API_UNREACHABLE),
        (Unauthorized("no", 401), CycleResult.UNAUTHORIZED),
    ):
        client = Down()
        client.error = error
        h.client = client
        assert h.runner(delay=False).run_cycle() is expected


def test_the_runner_reports_the_current_job_and_stage(tmp_path):
    h = Harness(tmp_path, jobs=[job()], limit=5)
    seen: list[tuple[str | None, str | None, str | None]] = []
    runner = h.runner(delay=False)
    runner.on_status = lambda: seen.append(
        (runner.current_job_id, runner.current_job_type, runner.current_stage)
    )
    runner.run_cycle()
    assert seen[0][1] == "transcribe" and seen[0][2] is None
    assert "downloading" in {s for _, _, s in seen}
    assert seen[-1] == (None, None, None)


# ---- crash loop (T028) -------------------------------------------------------------------


def write_starts(tmp_path: Path, times: list[datetime]) -> None:
    folder = tmp_path / "state"
    folder.mkdir(parents=True, exist_ok=True)
    data = [x.isoformat().replace("+00:00", "Z") for x in times]
    (folder / "starts.json").write_text(json.dumps(data), encoding="utf-8")


@pytest.mark.parametrize("earlier, delay", [(4, None), (5, 120), (6, 240), (20, 1800)])
def test_many_starts_in_ten_minutes_delay_the_first_cycle(tmp_path, caplog, earlier, delay):
    write_starts(tmp_path, [START - timedelta(seconds=30 * (i + 1)) for i in range(earlier)])
    server, _, t = make_server(tmp_path, [CycleResult.NO_JOB])
    with caplog.at_level(logging.WARNING, logger="worker.serve"):
        server.run()
    if delay is None:
        assert t.sleeps[0] == 60
        assert not any("restarted" in r.message for r in caplog.records)
    else:
        assert t.sleeps[0] == delay
        assert any("restarted" in r.message for r in caplog.records)


def test_old_starts_do_not_count_and_the_list_is_cleared_after_ten_clean_minutes(tmp_path):
    write_starts(tmp_path, [START - timedelta(minutes=20)] * 10)
    server, _, t = make_server(tmp_path, [CycleResult.NO_JOB] * 8)  # 8 idle cycles: > 10 minutes
    server.run()
    assert t.sleeps[0] == 60
    assert json.loads((tmp_path / "state" / "starts.json").read_text(encoding="utf-8")) == []


def test_corrupt_starts_file_is_ignored(tmp_path):
    folder = tmp_path / "state"
    folder.mkdir(parents=True)
    (folder / "starts.json").write_text("not json", encoding="utf-8")
    server, _, t = make_server(tmp_path, [CycleResult.NO_JOB])
    assert server.run() == 0
    assert t.sleeps[0] == 60


def test_today_is_a_date():
    assert isinstance(date.today(), date)


def test_status_shows_cooldown_when_idle_during_a_cooldown(tmp_path):
    t = FakeTime()
    cycles = Cycles([CycleResult.NO_JOB])
    server = Server(
        cycles,
        ServeSettings.model_validate({}),
        tmp_path / "state",
        sleep=t.sleep,
        now=t.clock,
        status_extra=lambda: {"cooldownUntil": "2026-12-24T09:00:00Z"},
    )
    cycles.server = server
    seen: list[str] = []
    original = server.write_status

    def spy(state: str) -> None:
        original(state)
        seen.append(read_status(tmp_path)["state"])

    server.write_status = spy  # type: ignore[method-assign]
    server.run()
    assert "cooldown" in seen
    assert read_status(tmp_path)["cooldownUntil"] == "2026-12-24T09:00:00Z"
