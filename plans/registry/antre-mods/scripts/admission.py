#!/usr/bin/env python3
"""Admission checks for entries changed in a pull request.

Usage: admission.py --base <git ref> [files...]

- ids are `<publisher>.<name>`, lowercase [a-z0-9-], file path matches;
- reserved publishers (core, local, antre) are refused;
- a new publisher within edit distance 2 of an existing one is flagged
  (look-alike squatting);
- a changed [signer] on an existing entry is flagged: it needs a second
  maintainer, and Antre will ask every user for consent again;
- release URLs are https and signatures are expected next to them.

Exit 1 on a hard failure; flags are printed as warnings for reviewers.
"""

import argparse
import pathlib
import re
import subprocess
import sys
import tomllib

ID = re.compile(r"^[a-z0-9-]{1,40}\.[a-z0-9-]{1,40}$")
RESERVED = {"core", "local", "antre"}


def distance(left: str, right: str) -> int:
    previous = list(range(len(right) + 1))
    for i, a in enumerate(left, 1):
        current = [i]
        for j, b in enumerate(right, 1):
            current.append(min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a != b)))
        previous = current
    return previous[-1]


def at_base(base: str, path: pathlib.Path):
    result = subprocess.run(["git", "show", f"{base}:{path}"], capture_output=True, text=True)
    return tomllib.loads(result.stdout) if result.returncode == 0 else None


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True)
    parser.add_argument("files", nargs="*")
    args = parser.parse_args()

    existing = {path.parent.name for path in pathlib.Path("mods").glob("*/*.toml")}
    failed = False
    for name in args.files:
        path = pathlib.Path(name)
        if path.suffix != ".toml" or path.parts[0] != "mods" or not path.exists():
            continue
        entry = tomllib.loads(path.read_text())
        mod_id = entry.get("id", "")
        publisher = mod_id.split(".")[0]
        if not ID.match(mod_id) or f"{path.parent.name}.{path.stem}" != mod_id:
            print(f"::error file={path}::id `{mod_id}` must be <publisher>.<name> matching the path")
            failed = True
        if publisher in RESERVED:
            print(f"::error file={path}::publisher `{publisher}` is reserved")
            failed = True
        for version in entry.get("versions", []):
            if not str(version.get("url", "")).startswith("https://"):
                print(f"::error file={path}::release URLs must be https")
                failed = True
        previous = at_base(args.base, path)
        if previous is None:
            others = existing - {publisher}
            close = sorted(other for other in others if distance(other, publisher) <= 2)
            if publisher not in existing or close:
                print(f"::warning file={path}::new mod; publisher `{publisher}` looks like {close or 'nothing known'}: check the identity")
        elif previous.get("signer") != entry.get("signer"):
            print(f"::warning file={path}::signer changed: needs a second maintainer; users will be asked to consent again")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
