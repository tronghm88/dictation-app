"""Command line entry point: `worker register`, `worker run-once`."""

from __future__ import annotations

import argparse
import sys
import time
from collections.abc import Callable
from pathlib import Path

from worker.api_client import ApiClient, ApiError, DeviceCodeExpired, KeychainTokenStore, TokenStore
from worker.config import save_api_url


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="worker", description="Dictation home worker")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("version", help="print the worker version")
    register = sub.add_parser("register", help="register this machine with the api (device flow)")
    register.add_argument("--api", required=True, help="api base URL, for example http://localhost:3000")
    register.add_argument("--name", required=True, help="device name shown in the web app")
    return parser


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
            print(f"Open {start.verificationUrl} and enter this code: {start.userCode}")
            print(f"Waiting for confirmation (the code expires in {start.expiresIn // 60} min)...")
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


def main(
    argv: list[str] | None = None,
    *,
    token_store: TokenStore | None = None,
    sleep: Callable[[float], None] = time.sleep,
    config_dir: Path | None = None,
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
    return 1


if __name__ == "__main__":
    sys.exit(main())
