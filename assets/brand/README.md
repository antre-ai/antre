# Antre brand assets

The mark is a cave mouth on a ground line with a lantern dot (the agent in its lair).
The SVG files here are the masters; every raster icon in the repo is generated from them
by `scripts/render-brand-icons.sh`.

| File | Use |
|------|-----|
| `antre-mark-on-dark.svg`, `antre-mark-on-light.svg`, `antre-mark-mono.svg` | The mark alone (README header, docs). |
| `antre-icon.svg` | Rounded app tile on fixed Cave colours: favicons, PWA icons, share-image badge, docs favicon. |
| `antre-icon-square.svg` | Full-bleed square: iOS app icon, apple-touch icon, PWA maskable icons (the OS applies its own mask). |
| `antre-icon-macos.svg` | Tile on the macOS icon grid (824 px body on a 1024 canvas): macOS app and the Tauri icon set. |
| `antre-og.svg`, `antre-og.png` | 1200x630 social image served as `og:image` by the web UI. |

Fixed Cave colours: ground `#0d1214`, arch `#f0f5f6`, lantern `#e9b04f`.
In the UI the mark follows the theme through the `.an-logo` classes instead.
Keep the dot in lantern, do not recolour the arch or add gradients, and set the wordmark in lowercase.
