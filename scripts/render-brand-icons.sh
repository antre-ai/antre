#!/usr/bin/env bash
# Regenerate every raster icon from the SVG masters in assets/brand/.
# Needs Node.js (npm) and, for the opaque PNGs, macOS `sips`.
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
BRAND="${ROOT}/assets/brand"
WEB="${ROOT}/crates/web/src/assets/icons"
TAURI="${ROOT}/apps/tauri/icons"

TOOLS="$(mktemp -d)"
trap 'rm -rf "${TOOLS}"' EXIT
npm install --prefix "${TOOLS}" --no-fund --no-audit --silent @resvg/resvg-js@2.6.2 @tauri-apps/cli@2.12.6

cat > "${TOOLS}/render.cjs" <<'EOF'
const fs = require("fs");
const { Resvg } = require("@resvg/resvg-js");
const [svgPath, out, width] = process.argv.slice(2);
const resvg = new Resvg(fs.readFileSync(svgPath), {
	fitTo: { mode: "width", value: Number(width) },
	font: { loadSystemFonts: true, defaultFontFamily: "Helvetica Neue" },
});
fs.writeFileSync(out, resvg.render().asPng());
EOF

render() { node "${TOOLS}/render.cjs" "$@"; }

# Maskable and touch icons must not carry an alpha channel.
opaque() {
	sips -s format jpeg -s formatOptions best "$1" --out "${TOOLS}/flat.jpg" >/dev/null
	sips -s format png "${TOOLS}/flat.jpg" --out "$1" >/dev/null
}

render "${BRAND}/antre-og.svg" "${BRAND}/antre-og.png" 1200
cp "${BRAND}/antre-og.png" "${WEB}/og-social.png"

for size in 72 96 128 144 152 192 384 512; do
	render "${BRAND}/antre-icon.svg" "${WEB}/icon-${size}.png" "${size}"
done
render "${BRAND}/antre-icon.svg" "${WEB}/favicon-compact-512.png" 512
cp "${BRAND}/antre-icon.svg" "${WEB}/icon.svg"
cp "${BRAND}/antre-icon-square.svg" "${WEB}/icon-maskable.svg"
for spec in apple-touch-icon:180 icon-maskable-192:192 icon-maskable-512:512; do
	render "${BRAND}/antre-icon-square.svg" "${WEB}/${spec%%:*}.png" "${spec##*:}"
	opaque "${WEB}/${spec%%:*}.png"
done

render "${BRAND}/antre-icon-macos.svg" "${TOOLS}/desktop-1024.png" 1024
(cd "${TOOLS}" && npx tauri icon desktop-1024.png -o tauri-out >/dev/null)
find "${TOOLS}/tauri-out" -maxdepth 1 -type f -exec cp {} "${TAURI}/" \;

# Mobile app icons: the opaque square icon (iOS refuses alpha).
render "${BRAND}/antre-icon-square.svg" "${TOOLS}/mobile-1024.png" 1024
opaque "${TOOLS}/mobile-1024.png"
(cd "${TOOLS}" && npx tauri icon mobile-1024.png -o tauri-mobile >/dev/null)
cp "${TOOLS}"/tauri-mobile/ios/*.png "${ROOT}/apps/tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/"
rm -rf "${TAURI}/android"
cp -R "${TOOLS}/tauri-mobile/android" "${TAURI}/android"
if [[ -d "${ROOT}/apps/tauri/gen/android" ]]; then
	cp -R "${TAURI}/android/." "${ROOT}/apps/tauri/gen/android/app/src/main/res/"
fi

cp "${BRAND}/antre-icon.svg" "${ROOT}/docs/public/antre-icon.svg"
cp "${BRAND}/antre-icon.svg" "${ROOT}/docs/theme/favicon.svg"
render "${BRAND}/antre-icon.svg" "${ROOT}/docs/theme/favicon.png" 64
