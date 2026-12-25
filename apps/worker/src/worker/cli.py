"""Command line entry point: `worker register`, `worker run-once`, `worker import-audio`,
`worker categories`, `worker serve`, `worker status` (spec 006)."""

from __future__ import annotations

import argparse
import logging
import sys
import time
import unicodedata
import uuid
from collections.abc import Callable
from pathlib import Path

from pydantic import ValidationError

from worker.api_client import (
    ApiClient,
    ApiError,
    DeviceCodeExpired,
    Forbidden,
    KeychainTokenStore,
    NotRegistered,
    TokenStore,
    Unauthorized,
)
from worker.config import (
    CONFIG_FILE,
    DEFAULT_CONFIG_DIR,
    DEFAULT_LOG_DIR,
    WorkerConfig,
    load_settings,
    load_worker_config,
    save_api_url,
)
from worker.importer import NOT_LIBRARY_DEVICE, NOT_LIBRARY_MESSAGE, CategoryRequest, Importer, clean_text
from worker.logging_setup import setup_logging
from worker.runner import PipelineSteps, Runner

StepsFactory = Callable[[WorkerConfig], PipelineSteps]

MAX_CATEGORY = 60  # same limit as the admin's category names


def category_name(raw: str) -> str:
    """`--category` value: composed letters (macOS file names use split ones), no control
    characters, trimmed, 1-60 characters. Not allowed → argparse stops with exit code 2."""
    name = clean_text(unicodedata.normalize("NFC", raw), len(raw))
    if not 1 <= len(name) <= MAX_CATEGORY:
        raise argparse.ArgumentTypeError(f"the category name must be 1 to {MAX_CATEGORY} characters long")
    return name


def category_id(raw: str) -> str:
    """`--category-id` value: a UUID. Not one → argparse stops with exit code 2."""
    try:
        return str(uuid.UUID(raw.strip()))
    except ValueError:
        raise argparse.ArgumentTypeError("the category id must be a UUID (see `worker categories`)") from None


def check_category_args(parser: argparse.ArgumentParser, args: argparse.Namespace) -> None:
    """`--create-category` only with `--category` (contracts/worker-cli.md); else exit 2."""
    if getattr(args, "create_category", False) and not getattr(args, "category", None):
        parser.error("--create-category needs --category NAME")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="worker", description="Dictation home worker")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("version", help="print the worker version")
    register = sub.add_parser("register", help="register this machine with the api (device flow)")
    register.add_argument("--api", required=True, help="api base URL, for example http://localhost:3000")
    register.add_argument("--name", required=True, help="device name shown in the web app")
    run = sub.add_parser("run-once", help="process up to N transcribe jobs today, one at a time, then exit")
    run.add_argument("--no-delay", action="store_true", help="skip the random delay before download")
    imp = sub.add_parser("import-audio", help="turn the audio files of a folder into library lessons")
    imp.add_argument("folder", help="folder with audio files (only its top level is read)")
    imp.add_argument(
        "--dry-run",
        action="store_true",
        help="list what would be imported, skipped or rejected, without transcribing or uploading",
    )
    choice = imp.add_mutually_exclusive_group()
    choice.add_argument(
        "--category-id",
        type=category_id,
        metavar="UUID",
        help="library category for the lessons this run adds (ids: `worker categories`)",
    )
    choice.add_argument(
        "--category",
        type=category_name,
        metavar="NAME",
        help="library category by name (letter case ignored); must exist unless --create-category",
    )
    imp.add_argument(
        "--create-category",
        action="store_true",
        help="with --category: create the category when no category has that name",
    )
    sub.add_parser("categories", help="list the library categories with their ids")
    sub.add_parser("serve", help="run all the time and process jobs as they come (started by launchd)")
    sub.add_parser("status", help="show whether `worker serve` runs and what it does (no api call)")
    return parser


def build_steps(config: WorkerConfig) -> PipelineSteps:
    """Real pipeline. Heavy libraries are imported only when a step first runs."""
    from worker.pipeline.align import WhisperxAligner, whisperx_samples
    from worker.pipeline.convert import FfmpegConverter
    from worker.pipeline.download import YtDlpDownloader
    from worker.pipeline.list_source import YtDlpLister
    from worker.pipeline.phrases import SpacyPhrases
    from worker.pipeline.proper_nouns import SpacyProperNouns
    from worker.pipeline.transcribe import MlxWhisperTranscriber
    from worker.pipeline.translate import MlxLmClient
    from worker.pipeline.vocab import SpacyAnalyzer

    assert config.asrModel and config.llmModel  # checked by run_once before this is called
    return PipelineSteps(
        downloader=YtDlpDownloader(config.ytDlpPath, config.ffmpegPath, config.downloadTimeoutS),
        lister=YtDlpLister(config.ytDlpPath, sleep_requests_s=config.listSleepRequestsS),
        transcriber=MlxWhisperTranscriber(config.asrModel),
        aligner=WhisperxAligner(config.alignModel),
        samples=whisperx_samples,
        ner=SpacyProperNouns(config.spacyModel),
        llm=MlxLmClient(config.llmModel, config.llmMaxTokens),
        analyzer=SpacyAnalyzer(config.spacyModel),
        phrases=SpacyPhrases(config.spacyModel),
        converter=FfmpegConverter(
            config.ffmpegPath,
            config.ffprobePath,
            bitrate_kbps=config.audioBitrateKbps,
            channels=config.audioChannels,
            timeout_s=config.downloadTimeoutS,
        ),
    )


def register(
    api_url: str,
    name: str,
    *,
    token_store: TokenStore,
    sleep: Callable[[float], None],
    config_dir: Path | None,
) -> int:
    with ApiClient(api_url, token_store, sleep=sleep) as client:
        try:
            start = client.device_start(name)
            print(f"Open {start.verificationUrl} and enter this code: {start.userCode}", flush=True)
            print(
                f"Waiting for confirmation (the code expires in {start.expiresIn // 60} min)...", flush=True
            )
            token = client.device_poll_token(start.deviceCode, start.interval, start.expiresIn)
        except DeviceCodeExpired:
            print("The code expired before it was confirmed. Run `worker register` again.", file=sys.stderr)
            return 1
        except ApiError as exc:
            print(f"Registration failed: {exc}", file=sys.stderr)
            return 1
    token_store.set(token)
    save_api_url(client.base_url, config_dir)
    print(f"Registered '{name}'. The device token is stored in the Keychain.")
    return 0


def _load_run_settings(config_dir: Path | None) -> tuple[str, WorkerConfig] | int:
    """api URL and worker config for `run-once` / `import-audio`, or the exit code (1 or 2)
    after printing the reason."""
    config_path = (config_dir or DEFAULT_CONFIG_DIR) / CONFIG_FILE
    settings = load_settings(config_dir)
    if not settings.api_url:
        print("No api URL. Run `worker register` first or set DICTATION_API_URL.", file=sys.stderr)
        return 1
    try:
        config = load_worker_config(config_dir)
    except (ValueError, ValidationError) as exc:
        print(f"Invalid settings in {config_path}: {exc}", file=sys.stderr)
        return 2
    missing = config.missing_required()
    if missing:
        print(
            f"Missing settings in {config_path}: {', '.join(missing)}. See apps/worker/README.md.",
            file=sys.stderr,
        )
        return 2
    return settings.api_url, config


def run_once(
    *,
    token_store: TokenStore,
    config_dir: Path | None,
    delay: bool,
    steps_factory: StepsFactory,
) -> int:
    loaded = _load_run_settings(config_dir)
    if isinstance(loaded, int):
        return loaded
    api_url, config = loaded

    log_path = setup_logging(Path(config.logDir) if config.logDir else DEFAULT_LOG_DIR)
    log = logging.getLogger("worker.cli")
    log.info("run-once started (log file %s)", log_path)
    with ApiClient(api_url, token_store) as client:
        runner = Runner(
            client,
            steps_factory(config),
            config,
            state_dir=config_dir or DEFAULT_CONFIG_DIR,
            audio_root=Path(config.audioDir) if config.audioDir else None,
            delay=delay,
        )
        try:
            runner.run_once()
        except (Unauthorized, NotRegistered) as exc:
            log.error("%s. Run `worker register` again.", exc)
            return 1
        except ApiError as exc:
            log.error("api error: %s", exc)
            return 1
    return 0


def serve(*, token_store: TokenStore, config_dir: Path | None, steps_factory: StepsFactory) -> int:
    """`worker serve` (spec 006 contracts/worker-cli.md): exit 0 after a clean stop, 1 no api
    URL, 2 invalid settings, 5 another `serve` runs."""
    from worker.serve import Server, install_signal_handlers

    loaded = _load_run_settings(config_dir)
    if isinstance(loaded, int):
        return loaded
    api_url, config = loaded
    state_dir = config_dir or DEFAULT_CONFIG_DIR
    log_path = setup_logging(Path(config.logDir) if config.logDir else DEFAULT_LOG_DIR)
    logging.getLogger("worker.cli").info("serve starting (log file %s)", log_path)
    with ApiClient(api_url, token_store) as client:
        runner = Runner(
            client,
            steps_factory(config),
            config,
            state_dir=state_dir,
            audio_root=Path(config.audioDir) if config.audioDir else None,
        )

        def status_extra() -> dict[str, object]:
            done = runner.counter.count()
            return {
                "jobId": runner.current_job_id,
                "jobType": runner.current_job_type,
                "stage": runner.current_stage,
                "doneToday": done,
                # None = no machine limit (fast 20261225-121500)
                "limitLeftToday": None
                if config.dailyVideoLimit is None
                else max(0, config.dailyVideoLimit - done),
                "cooldownUntil": _iso(runner.cooldown_until()),
            }

        server = Server(runner.run_cycle, config.serve, state_dir, status_extra=status_extra)
        runner.on_status = lambda: server.write_status("processing" if runner.current_job_id else "idle")
        install_signal_handlers(server, lambda: runner.in_pipeline)
        return server.run()


def status(*, config_dir: Path | None) -> int:
    """`worker status`: exit 0 running, 3 stopped. Reads local files only, never the api."""
    import json

    from worker.serve import STATUS_FILE, serve_lock_held

    state_dir = config_dir or DEFAULT_CONFIG_DIR
    try:
        data = json.loads((state_dir / STATUS_FILE).read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    pid = data.get("pid")
    running = isinstance(pid, int) and _pid_alive(pid) and serve_lock_held(state_dir)
    if not running:
        print("Worker: stopped")
        print("Start it with launchd (see apps/worker/README.md, always-on mode).")
        return 3
    print(f"Worker: running (pid {pid})")
    state = data.get("state")
    if data.get("jobId"):
        stage = f", stage: {data['stage']}" if data.get("stage") else ""
        print(f"Now: processing job {data['jobId']} ({data.get('jobType')}{stage})")
    else:
        why = {
            "limit_reached": "daily limit reached",
            "cooldown": "YouTube cool-down",
            "api_unreachable": "api cannot be reached",
            "not_registered": "device token rejected",
            "waiting_lock": "waiting for another worker run",
        }.get(str(state))
        print(f"Now: idle ({why})" if why else "Now: idle")
    done, left = data.get("doneToday"), data.get("limitLeftToday")
    if isinstance(done, int) and isinstance(left, int):
        print(f"Today: {done} jobs, {left} left")
    elif isinstance(done, int) and "limitLeftToday" in data and left is None:
        print(f"Today: {done} jobs, no limit")
    until = data.get("cooldownUntil")
    print(f"YouTube: paused until {_local_time(until)} (cool-down)" if until else "YouTube: allowed")
    print(f"Last error: {data.get('lastError') or '—'}")
    return 0


def _iso(moment: object) -> str | None:
    from datetime import UTC, datetime

    if not isinstance(moment, datetime):
        return None
    return moment.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _pid_alive(pid: int) -> bool:
    import os

    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _local_time(value: object) -> str:
    from datetime import datetime

    try:
        moment = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return str(value)
    return moment.astimezone().strftime("%Y-%m-%d %H:%M")


def categories(*, token_store: TokenStore, config_dir: Path | None, sleep: Callable[[float], None]) -> int:
    """`worker categories` (spec 006 contracts/worker-cli.md): number, id, name, lessons."""
    settings = load_settings(config_dir)
    if not settings.api_url:
        print("No api URL. Run `worker register` first or set DICTATION_API_URL.", file=sys.stderr)
        return 1
    with ApiClient(settings.api_url, token_store, sleep=sleep, max_retries=1) as client:
        try:
            items = client.library_categories().items
        except Forbidden as exc:
            message = NOT_LIBRARY_MESSAGE if exc.code == NOT_LIBRARY_DEVICE else f"Refused by the api: {exc}"
            print(message, file=sys.stderr)
            return 1
        except (Unauthorized, NotRegistered) as exc:
            print(f"{exc}. Run `worker register` again.", file=sys.stderr)
            return 1
        except ApiError as exc:
            print(f"Cannot read the categories: {exc}", file=sys.stderr)
            return 1
    if not items:
        print("No categories yet. The admin adds them in the admin area, or use --create-category.")
        return 0
    width = max(len(item.name) for item in items)
    width = max(width, len("Chủ đề"))
    print(f"{'#':>2}  {'ID':<36}  {'Chủ đề':<{width}}  {'Bài':>4}")
    for number, item in enumerate(items, start=1):
        print(f"{number:>2}  {item.id!s:<36}  {item.name:<{width}}  {item.lessonCount:>4}")
    return 0


def import_audio(
    folder: str,
    *,
    dry_run: bool,
    category: CategoryRequest | None = None,
    token_store: TokenStore,
    config_dir: Path | None,
    steps_factory: StepsFactory,
    sleep: Callable[[float], None] = time.sleep,
    ask: Callable[[str], str] | None = None,
) -> int:
    """`worker import-audio <folder> [--dry-run] [--category-id UUID | --category NAME
    [--create-category]]` (spec 002 contracts/import-audio-cli.md, spec 006 contracts/worker-cli.md).
    `ask`: the category picker's input at a terminal; None = no terminal."""
    loaded = _load_run_settings(config_dir)
    if isinstance(loaded, int):
        return loaded
    api_url, config = loaded

    log_path = setup_logging(Path(config.logDir) if config.logDir else DEFAULT_LOG_DIR)
    log = logging.getLogger("worker.cli")
    log.info("import-audio started%s (log file %s)", " (dry run)" if dry_run else "", log_path)
    with ApiClient(api_url, token_store, sleep=sleep) as client:
        importer = Importer(
            client,
            steps_factory(config),
            config,
            state_dir=config_dir or DEFAULT_CONFIG_DIR,
            work_root=Path(config.audioDir) if config.audioDir else None,
            out=lambda line: print(line, flush=True),
            ask=ask,
        )
        summary = importer.run(Path(folder).expanduser().resolve(), dry_run=dry_run, category=category)
    if summary.error:
        print(summary.error, file=sys.stderr)
        log.error("import-audio: %s", summary.error)
    log.info("import-audio finished with exit code %d", summary.exit_code)
    return summary.exit_code


def main(
    argv: list[str] | None = None,
    *,
    token_store: TokenStore | None = None,
    sleep: Callable[[float], None] = time.sleep,
    config_dir: Path | None = None,
    steps_factory: StepsFactory | None = None,
) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "version":
        from worker import __version__

        print(__version__)
        return 0
    if args.command == "register":
        return register(
            args.api,
            args.name,
            token_store=token_store or KeychainTokenStore(),
            sleep=sleep,
            config_dir=config_dir,
        )
    if args.command == "run-once":
        return run_once(
            token_store=token_store or KeychainTokenStore(),
            config_dir=config_dir,
            delay=not args.no_delay,
            steps_factory=steps_factory or build_steps,
        )
    if args.command == "serve":
        return serve(
            token_store=token_store or KeychainTokenStore(),
            config_dir=config_dir,
            steps_factory=steps_factory or build_steps,
        )
    if args.command == "status":
        return status(config_dir=config_dir)
    if args.command == "categories":
        return categories(token_store=token_store or KeychainTokenStore(), config_dir=config_dir, sleep=sleep)
    if args.command == "import-audio":
        check_category_args(parser, args)
        request: CategoryRequest | None = None
        if args.category_id:
            request = CategoryRequest(category_id=args.category_id)
        elif args.category:
            request = CategoryRequest(name=args.category, create=args.create_category)
        return import_audio(
            args.folder,
            dry_run=args.dry_run,
            category=request,
            ask=input if _at_terminal() else None,
            token_store=token_store or KeychainTokenStore(),
            config_dir=config_dir,
            steps_factory=steps_factory or build_steps,
            sleep=sleep,
        )
    return 1


def _at_terminal() -> bool:
    """stdin and stdout are a terminal (someone can answer the category picker)."""
    try:
        return sys.stdin.isatty() and sys.stdout.isatty()
    except (AttributeError, ValueError):
        return False


if __name__ == "__main__":
    sys.exit(main())
