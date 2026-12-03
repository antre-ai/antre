#!/usr/bin/env python3
"""Merge mods/<publisher>/<name>.toml entries into site/index.toml.

Usage: build_index.py --previous <index.toml or URL or "none"> --out site/index.toml

The serial is the previous index's serial + 1 (1 when there is none), so a
published index never goes back. `expires` is 30 days after `generated`.
Antre refuses an index with a lower serial than one it accepted, and stops
installing from an expired one.
"""

import argparse
import datetime as dt
import pathlib
import sys
import tomllib
import urllib.request

EXPIRY = dt.timedelta(days=30)
ENTRY_KEYS = {"id", "name", "description", "tier", "signer", "versions"}


def load_previous(source: str) -> int:
    if source == "none":
        return 0
    if source.startswith("https://"):
        try:
            with urllib.request.urlopen(source, timeout=30) as response:
                text = response.read().decode()
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return 0
            raise
    else:
        path = pathlib.Path(source)
        if not path.exists():
            return 0
        text = path.read_text()
    return int(tomllib.loads(text)["serial"])


def toml_value(value) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str):
        escaped = value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")
        return f'"{escaped}"'
    raise TypeError(f"unsupported value {value!r}")


def write_table(lines: list[str], header: str, table: dict) -> None:
    lines.append(header)
    for key, value in table.items():
        if not isinstance(value, dict):
            lines.append(f"{key} = {toml_value(value)}")


def render(serial: int, generated: dt.datetime, entries: list[dict]) -> str:
    stamp = lambda moment: moment.strftime("%Y-%m-%dT%H:%M:%SZ")  # noqa: E731
    lines = [
        "# Built by scripts/build_index.py. Do not edit; edit mods/ instead.",
        "schema = 1",
        f"serial = {serial}",
        f"generated = {stamp(generated)}",
        f"expires = {stamp(generated + EXPIRY)}",
    ]
    for entry in entries:
        lines.append("")
        write_table(lines, "[[mods]]", {key: entry[key] for key in ("id", "name", "description", "tier") if key in entry})
        for scheme, identity in entry["signer"].items():
            write_table(lines, f"[mods.signer.{scheme}]", identity)
        for version in entry["versions"]:
            write_table(lines, "[[mods.versions]]", version)
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--previous", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--mods", default="mods")
    args = parser.parse_args()

    entries = []
    for path in sorted(pathlib.Path(args.mods).glob("*/*.toml")):
        entry = tomllib.loads(path.read_text())
        unknown = set(entry) - ENTRY_KEYS
        if unknown:
            print(f"{path}: unknown keys {sorted(unknown)}", file=sys.stderr)
            return 1
        expected = f"{path.parent.name}.{path.stem}"
        if entry.get("id") != expected:
            print(f"{path}: id must be {expected}", file=sys.stderr)
            return 1
        entries.append(entry)

    serial = load_previous(args.previous) + 1
    generated = dt.datetime.now(dt.timezone.utc).replace(microsecond=0)
    out = pathlib.Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(render(serial, generated, entries))
    print(f"{out}: serial {serial}, {len(entries)} mods")
    return 0


if __name__ == "__main__":
    sys.exit(main())
