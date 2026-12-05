"""Generate pydantic v2 models from the shared ingest JSON Schema.

Usage (from apps/worker):
    uv run python scripts/gen_models.py          # write src/worker/models/ingest.py
    uv run python scripts/gen_models.py --check  # exit 1 if the committed file is out of date (CI)

The schema in packages/contracts is the single source of truth. Field names stay camelCase so
that JSON round-trips exactly. Objects with `additionalProperties: false` get
`extra='forbid'`, so unknown fields are rejected.
"""

from __future__ import annotations

import argparse
import subprocess
import sys
import tempfile
from pathlib import Path

WORKER_DIR = Path(__file__).resolve().parent.parent
SCHEMA = WORKER_DIR.parent.parent / "packages" / "contracts" / "schemas" / "ingest.schema.json"
OUTPUT = WORKER_DIR / "src" / "worker" / "models" / "ingest.py"

HEADER = (
    "# DO NOT EDIT. Generated from packages/contracts/schemas/ingest.schema.json\n"
    "# by apps/worker/scripts/gen_models.py. Run it again after changing the schema.\n"
)

CODEGEN_ARGS = [
    "--input-file-type",
    "jsonschema",
    "--output-model-type",
    "pydantic_v2.BaseModel",
    "--target-python-version",
    "3.11",
    "--use-standard-collections",
    "--use-union-operator",
    "--use-annotated",
    "--field-constraints",
    "--enum-field-as-literal",
    "all",
    "--strict-nullable",
    "--collapse-constrained-root-models-as-annotated",
    "--disable-timestamp",
    "--formatters",
    "builtin",
    "--class-name",
    "IngestSchema",
]


def generate() -> str:
    """Return the generated module source as a string."""
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "ingest.py"
        cmd = [
            sys.executable,
            "-m",
            "datamodel_code_generator",
            "--input",
            str(SCHEMA),
            "--output",
            str(out),
            *CODEGEN_ARGS,
        ]
        result = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if result.returncode != 0:
            sys.stderr.write(result.stderr)
            raise SystemExit(f"datamodel-codegen failed with exit code {result.returncode}")
        body = out.read_text(encoding="utf-8")
    return ruff_format(HEADER + body)


def ruff_format(source: str) -> str:
    """Format with the project's ruff settings so the committed file passes `ruff format --check`."""
    result = subprocess.run(
        [sys.executable, "-m", "ruff", "format", "--stdin-filename", str(OUTPUT), "-"],
        input=source,
        capture_output=True,
        text=True,
        cwd=WORKER_DIR,
        check=False,
    )
    if result.returncode != 0:
        sys.stderr.write(result.stderr)
        raise SystemExit(f"ruff format failed with exit code {result.returncode}")
    return result.stdout


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    parser.add_argument("--check", action="store_true", help="fail if the committed models are out of date")
    args = parser.parse_args(argv)

    fresh = generate()
    if args.check:
        current = OUTPUT.read_text(encoding="utf-8") if OUTPUT.exists() else ""
        if current != fresh:
            print(
                f"{OUTPUT.relative_to(WORKER_DIR)} is out of date; run: uv run python scripts/gen_models.py",
                file=sys.stderr,
            )
            return 1
        print("models are up to date")
        return 0

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(fresh, encoding="utf-8")
    print(f"wrote {OUTPUT.relative_to(WORKER_DIR)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
