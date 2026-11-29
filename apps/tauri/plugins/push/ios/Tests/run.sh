#!/usr/bin/env bash
# Compile and run the Swift push crypto tests on macOS.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "${out}"' EXIT
cat "${here}/PushCryptoTests.swift" > "${out}/main.swift"
xcrun swiftc -O -o "${out}/push-crypto-tests" \
	"${here}/../Sources/AntrePush/PushCrypto.swift" \
	"${here}/../Sources/AntrePush/PushKeys.swift" \
	"${out}/main.swift"
"${out}/push-crypto-tests"
