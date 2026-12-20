#!/usr/bin/env bash

set -euo pipefail

# Verify signatures on Antre release artifacts.
#
# For each artifact, in the current directory or a downloaded release, the
# CI's Sigstore bundle (.sigstore.json) is checked with cosign against this
# repository's release workflow identity, and optionally its SHA256 checksum.
#
# Prerequisites:
#   - cosign v2.4 or later
#   - gh (for release download)
#
# Usage:
#   ./scripts/verify-release.sh [OPTIONS] [FILE...]
#   ./scripts/verify-release.sh antre-20260331.01-x86_64-unknown-linux-gnu.tar.gz
#   ./scripts/verify-release.sh --version 20260331.01
#   ./scripts/verify-release.sh *.tar.gz *.deb

REPO="${ANTRE_REPO:-antre-ai/antre}"

usage() {
  cat <<'EOF'
Usage: ./scripts/verify-release.sh [OPTIONS] [FILE...]

Verifies the Sigstore bundles of Antre release artifacts.

  FILE          One or more local artifact files to verify, with their
                .sigstore.json files alongside them

Options:
  -V, --version VER   Download and verify all artifacts for this release
  --checksums         Also verify SHA256 checksums
  -h, --help          Show this help

Environment:
  ANTRE_REPO         GitHub repo (default: antre-ai/antre)

Examples:
  ./scripts/verify-release.sh --version 20260331.01
  ./scripts/verify-release.sh --checksums --version 20260331.01
  ./scripts/verify-release.sh antre-*.tar.gz
EOF
}

# --- Parse arguments ---
VERSION=""
VERIFY_CHECKSUMS=false
FILES=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    -V|--version)  VERSION="$2"; shift 2 ;;
    --checksums)   VERIFY_CHECKSUMS=true; shift ;;
    -h|--help)     usage; exit 0 ;;
    -*)            echo "Unknown option: $1" >&2; usage; exit 1 ;;
    *)             FILES+=("$1"); shift ;;
  esac
done

# --- Preflight ---
if ! command -v cosign >/dev/null 2>&1; then
  echo "error: cosign is required but not found" >&2
  echo "  install: https://docs.sigstore.dev/cosign/system_config/installation/" >&2
  exit 1
fi

# Bundles must come from release.yml in this repository, on a tag or a
# manually dispatched pre-release.
SIGSTORE_ISSUER="https://token.actions.githubusercontent.com"
SIGSTORE_IDENTITY_RE="^https://github\\.com/${REPO//./\\.}/\\.github/workflows/release\\.yml@refs/"

# --- Download release artifacts if --version given ---
WORK_DIR=""
if [[ -n "$VERSION" ]]; then
  if ! command -v gh >/dev/null 2>&1; then
    echo "error: gh (GitHub CLI) is required for --version download" >&2
    exit 1
  fi

  if [[ ! "$VERSION" =~ ^[0-9]{8}\.[0-9]{1,2}$ ]]; then
    echo "error: '$VERSION' does not match YYYYMMDD.NN format" >&2
    exit 1
  fi

  WORK_DIR="$(mktemp -d)"
  trap 'rm -rf "$WORK_DIR"' EXIT

  echo "Downloading release artifacts for $VERSION..."
  PATTERNS=(
    '*.deb' '*.rpm' '*.pkg.tar.zst' '*.AppImage' '*.snap'
    '*.tar.gz' '*.zip' '*.exe' '*.msi' '*.dmg'
    '*.cdx.json' '*.spdx.json' '*.sigstore.json'
  )
  if [[ "$VERIFY_CHECKSUMS" == true ]]; then
    PATTERNS+=('*.sha256')
  fi

  DL_ARGS=()
  for p in "${PATTERNS[@]}"; do
    DL_ARGS+=(--pattern "$p")
  done

  gh release download "$VERSION" \
    --repo "$REPO" \
    --dir "$WORK_DIR" \
    "${DL_ARGS[@]}"

  # Collect artifact files (not .sha256/.sigstore.json)
  while IFS= read -r -d '' f; do
    FILES+=("$f")
  done < <(find "$WORK_DIR" -maxdepth 1 -type f \
    \( -name '*.deb' -o -name '*.rpm' -o -name '*.pkg.tar.zst' \
       -o -name '*.AppImage' -o -name '*.snap' -o -name '*.tar.gz' \
       -o -name '*.zip' -o -name '*.exe' -o -name '*.msi' -o -name '*.dmg' \
       -o -name '*.cdx.json' -o -name '*.spdx.json' \) \
    -print0 | sort -z)
fi

if [[ ${#FILES[@]} -eq 0 ]]; then
  echo "error: no files to verify. Provide files or use --version." >&2
  usage
  exit 1
fi

# --- Verify ---
PASS=0
FAIL=0
SKIP=0

for file in "${FILES[@]}"; do
  name="$(basename "$file")"

  echo "Verifying: $name"

  # SHA256 checksum (optional)
  if [[ "$VERIFY_CHECKSUMS" == true ]]; then
    sha256_file="${file}.sha256"
    if [[ -f "$sha256_file" ]]; then
      expected="$(awk '{print $1}' "$sha256_file")"
      actual="$(sha256sum "$file" 2>/dev/null | awk '{print $1}' || shasum -a 256 "$file" | awk '{print $1}')"
      if [[ "$expected" != "$actual" ]]; then
        echo "  FAIL: SHA256 mismatch" >&2
        echo "    expected: $expected" >&2
        echo "    actual:   $actual" >&2
        FAIL=$((FAIL + 1))
        continue
      fi
      echo "  SHA256: OK"
    else
      echo "  SHA256: no checksum file found" >&2
    fi
  fi

  checked=0
  failed=false

  bundle="${file}.sigstore.json"
  if [[ ! -f "$bundle" ]]; then
    echo "  Sigstore: no .sigstore.json bundle found" >&2
  else
    COSIGN_OUTPUT="$(cosign verify-blob \
      --bundle "$bundle" \
      --certificate-oidc-issuer "$SIGSTORE_ISSUER" \
      --certificate-identity-regexp "$SIGSTORE_IDENTITY_RE" \
      "$file" 2>&1)" && COSIGN_RC=0 || COSIGN_RC=$?
    checked=$((checked + 1))
    if [[ $COSIGN_RC -eq 0 ]]; then
      echo "  Sigstore: OK"
    else
      echo "  FAIL: Sigstore bundle verification failed" >&2
      echo "$COSIGN_OUTPUT" | sed 's/^/    /' >&2
      failed=true
    fi
  fi

  if [[ "$failed" == true ]]; then
    FAIL=$((FAIL + 1))
  elif [[ $checked -eq 0 ]]; then
    echo "  SKIP: no signature to verify" >&2
    SKIP=$((SKIP + 1))
  else
    PASS=$((PASS + 1))
  fi
done

# --- Summary ---
echo ""
echo "Results: $PASS passed, $FAIL failed, $SKIP skipped (${#FILES[@]} total)"

if [[ $FAIL -gt 0 ]]; then
  echo ""
  echo "ERROR: $FAIL artifact(s) failed verification!" >&2
  exit 1
fi

if [[ $PASS -eq 0 ]]; then
  echo ""
  echo "WARNING: no artifacts were verified (all skipped)" >&2
  exit 1
fi
