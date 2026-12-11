"""Command line entry point: `worker register`, `worker run-once`."""

from __future__ import annotations

import argparse
import logging
import sys
import time
from collections.abc import Callable
from pathlib import Path

from pydantic import ValidationError

from worker.api_client import (
    ApiClient,
    ApiError,
    DeviceCodeExpired,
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
from worker.logging_setup import setup_logging
from worker.runner import PipelineSteps, Runner

StepsFactory = Callable[[WorkerConfig], PipelineSteps]


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="worker", description="Dictation home worker")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("version", help="print the worker version")
    register = sub.add_parser("register", help="register this machine with the api (device flow)")
    register.add_argument("--api", required=True, help="api base URL, for example http://localhost:3000")
    register.add_argument("--name", required=True, help="device name shown in the web app")
    run = sub.add_parser("run-once", help="process up to N transcribe jobs today, one at a time, then exit")
    run.add_argument("--no-delay", action="store_true", help="skip the random delay before download")
    return parser


def build_steps(config: WorkerConfig) -> PipelineSteps:
    """Real pipeline. Heavy libraries are imported only when a step first runs."""
    from worker.pipeline.align import WhisperxAligner
    from worker.pipeline.download import YtDlpDownloader
    from worker.pipeline.phrases import SpacyPhrases
    from worker.pipeline.proper_nouns import SpacyProperNouns
    from worker.pipeline.transcribe import MlxWhisperTranscriber
    from worker.pipeline.translate import MlxLmClient
    from worker.pipeline.vocab import SpacyAnalyzer

    assert config.asrModel and config.llmModel  # checked by run_once before this is called
    return PipelineSteps(
        downloader=YtDlpDownloader(config.ytDlpPath, config.ffmpegPath, config.downloadTimeoutS),
        transcriber=MlxWhisperTranscriber(config.asrModel),
        aligner=WhisperxAligner(config.alignModel),
        ner=SpacyProperNouns(config.spacyModel),
        llm=MlxLmClient(config.llmModel, config.llmMaxTokens),
        analyzer=SpacyAnalyzer(config.spacyModel),
        phrases=SpacyPhrases(config.spacyModel),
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


def run_once(
    *,
    token_store: TokenStore,
    config_dir: Path | None,
    delay: bool,
    steps_factory: StepsFactory,
) -> int:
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

    log_path = setup_logging(Path(config.logDir) if config.logDir else DEFAULT_LOG_DIR)
    log = logging.getLogger("worker.cli")
    log.info("run-once started (log file %s)", log_path)
    with ApiClient(settings.api_url, token_store) as client:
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


def main(
    argv: list[str] | None = None,
    *,
    token_store: TokenStore | None = None,
    sleep: Callable[[float], None] = time.sleep,
    config_dir: Path | None = None,
    steps_factory: StepsFactory | None = None,
) -> int:
    args = build_parser().parse_args(argv)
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
    return 1


if __name__ == "__main__":
    sys.exit(main())
