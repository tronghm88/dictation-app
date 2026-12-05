"""Non-secret worker settings.

The api base URL comes from the `DICTATION_API_URL` environment variable, or from
`~/Library/Application Support/dictation-worker/config.json` (written by `worker register`).
The device token is NEVER stored here; it lives in the macOS Keychain (see api_client).
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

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
