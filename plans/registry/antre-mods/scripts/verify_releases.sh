#!/usr/bin/env bash
# Download each release listed in an index and check it with
# `antre mods verify-release`, the same code an Antre gateway runs before an
# install. Usage: verify_releases.sh <index.toml> [<id>...]
# With ids, only those entries are checked (pull requests); without, all.
set -euo pipefail

index="$1"
shift || true
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

python3 - "$index" "$@" > "$work/releases.tsv" <<'PY'
import sys, tomllib
index = tomllib.load(open(sys.argv[1], "rb"))
wanted = set(sys.argv[2:])
for entry in index.get("mods", []):
    if wanted and entry["id"] not in wanted:
        continue
    for version in entry["versions"]:
        if not version.get("yanked"):
            print(entry["id"], version["version"], version["url"], sep="\t")
PY

status=0
while IFS=$'\t' read -r id version url; do
  dir="$work/$id-$version"
  mkdir -p "$dir"
  curl -fsSL --proto '=https' "$url" -o "$dir/archive"
  args=(--index "$index" --id "$id" --version "$version" --archive "$dir/archive")
  if curl -fsSL --proto '=https' "$url.sigstore.json" -o "$dir/bundle" 2>/dev/null; then
    args+=(--sigstore "$dir/bundle")
  fi
  if curl -fsSL --proto '=https' "$url.minisig" -o "$dir/minisig" 2>/dev/null; then
    args+=(--minisig "$dir/minisig")
  fi
  if antre mods verify-release "${args[@]}" > "$dir/report.json"; then
    echo "ok   $id $version"
  else
    echo "::error::$id $version failed verification"
    status=1
  fi
done < "$work/releases.tsv"
exit "$status"
