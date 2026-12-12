"""Spike T001 (spec 002, research R3): upload and read through presigned URLs with httpx.

Not production code. Reads the URL file written by `apps/api/scripts/spike-audio-store.ts
presign`, deletes it at the end, and prints only HTTP status codes and sizes, never a URL.

    uv run python spikes/audio_store/spike_upload.py <urls.json> <audio-file>

Checks:
  (a) PUT the file to the presigned PUT URL            -> expect 200
  (b) GET with `Range: bytes=0-99` on the GET URL       -> expect 206 and 100 bytes
      GET without Range                                 -> expect 200 and the full size
  (c) after the TTL: PUT and GET again                  -> expect 4xx (expired)
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import httpx


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: spike_upload.py <urls.json> <audio-file>", file=sys.stderr)
        return 2
    url_file = Path(sys.argv[1])
    audio = Path(sys.argv[2])
    try:
        data = json.loads(url_file.read_text())
    finally:
        url_file.unlink(missing_ok=True)

    size = audio.stat().st_size
    results: dict[str, object] = {"key": data["key"], "fileBytes": size}
    with httpx.Client(timeout=30.0) as http:
        with audio.open("rb") as body:
            r = http.put(
                data["putUrl"],
                content=body,
                headers={"Content-Type": data["contentType"], "Content-Length": str(size)},
            )
        results["a_put"] = r.status_code
        if r.status_code >= 300:
            # The body is an S3 XML error; keep only its <Code>, never the request.
            results["a_put_error"] = _error_code(r.text)

        r = http.get(data["getUrl"], headers={"Range": "bytes=0-99"})
        results["b_get_range"] = {"status": r.status_code, "bytes": len(r.content)}
        r = http.get(data["getUrl"])
        results["b_get_full"] = {"status": r.status_code, "bytes": len(r.content)}

        wait_s = max(0.0, data["createdAt"] / 1000 + data["ttlS"] + 5 - time.time())
        print(json.dumps({"step": "waiting for expiry", "seconds": round(wait_s)}), flush=True)
        time.sleep(wait_s)

        with audio.open("rb") as body:
            r = http.put(
                data["putUrl"],
                content=body,
                headers={"Content-Type": data["contentType"], "Content-Length": str(size)},
            )
        results["c_put_after_expiry"] = {"status": r.status_code, "code": _error_code(r.text)}
        r = http.get(data["getUrl"], headers={"Range": "bytes=0-99"})
        results["c_get_after_expiry"] = {"status": r.status_code, "code": _error_code(r.text)}

    results["pass"] = (
        results["a_put"] == 200
        and results["b_get_range"] == {"status": 206, "bytes": 100}
        and results["b_get_full"] == {"status": 200, "bytes": size}
        and 400 <= results["c_put_after_expiry"]["status"] < 500  # type: ignore[index]
        and 400 <= results["c_get_after_expiry"]["status"] < 500  # type: ignore[index]
    )
    print(json.dumps(results, indent=2))
    return 0 if results["pass"] else 1


def _error_code(text: str) -> str | None:
    start = text.find("<Code>")
    end = text.find("</Code>")
    if start == -1 or end == -1:
        return None
    return text[start + len("<Code>") : end][:64]


if __name__ == "__main__":
    sys.exit(main())
