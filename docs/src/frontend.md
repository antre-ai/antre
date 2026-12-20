# Frontend Architecture

The antre web UI is a TypeScript single-page application built with
[Preact](https://preactjs.com/) and [Vite](https://vite.dev/).

## Directory Layout

```
crates/web/
├── ui/                          # TypeScript source & tooling
│   ├── src/                     # Application source
│   │   ├── app.tsx              # Main entry point
│   │   ├── login-app.tsx        # Login page entry
│   │   ├── onboarding-app.tsx   # Onboarding wizard entry
│   │   ├── types/               # Shared type definitions
│   │   ├── stores/              # Preact Signal stores
│   │   ├── components/          # Reusable Preact components
│   │   │   └── ui/              # Component library (see Design System)
│   │   ├── pages/               # Page components
│   │   │   ├── sections/        # Settings page sections
│   │   │   ├── channels/        # Channel modal sub-components
│   │   │   └── chat/            # Chat page sub-modules
│   │   ├── providers/           # Provider setup sub-modules
│   │   ├── sessions/            # Session management sub-modules
│   │   ├── onboarding/          # Onboarding step components
│   │   ├── ws/                  # WebSocket handler sub-modules
│   │   ├── markdown/            # Replies of the chat, from text to components
│   │   ├── mods/                # Panes and parts of pages that mods add
│   │   ├── share/               # Page of a shared conversation
│   │   ├── pairing/             # Adding a device
│   │   ├── theme/               # Tokens, icons, look of the library
│   │   ├── styles/              # One sheet per area of the app
│   │   └── locales/             # i18n translations (en, fr, zh, zh-TW)
│   ├── gallery/                 # Every library component in every state (dev and tests only)
│   ├── e2e/                     # Playwright E2E tests
│   ├── vite.config.ts           # Vite build configuration
│   ├── tsconfig.json            # TypeScript strict config
│   └── package.json             # Dependencies & scripts
├── src/
│   ├── assets/                  # Served static assets
│   │   ├── dist/                # Vite build output (generated)
│   │   ├── css/                 # style.css (generated), xterm and uPlot sheets
│   │   ├── js/                  # E2E test shims, theme of the share page
│   │   ├── icons/               # Favicons & PWA icons (generated from assets/brand/)
│   │   └── sw.js                # Service worker
│   └── templates/               # Askama HTML templates
```

## Build Pipeline

### TypeScript → JavaScript (Vite)

Source files in `ui/src/` are compiled and bundled by Vite into
`src/assets/dist/`. Four entry points produce four bundles:

- `dist/main.js` — main app (chat, settings, all pages)
- `dist/login.js` — login page
- `dist/onboarding.js` — onboarding wizard
- `dist/share.js` — page of a shared conversation

```bash
cd crates/web/ui
npm run build          # Production build → ../src/assets/dist/
npm run dev            # Watch mode (rebuilds on file changes)
```

The `dist/` output is generated and not committed, like the Tailwind output: run
`just build-web-assets` before a release build.

### CSS (Tailwind)

Tailwind CSS is built separately from the TypeScript pipeline:

```bash
cd crates/web/ui
npm run build:css      # input.css → ../src/assets/css/style.css
npm run watch:css      # Watch mode
```

`style.css` is generated and not committed. It is the only sheet of the app:
every page links it, next to the sheets of xterm and uPlot on the main page.

`ui/input.css` holds no rule. Its first line sets the order of the layers, then
it imports the theme and one file per area from `ui/src/styles/`:

| File | What it styles |
|------|----------------|
| `base.css` | The page itself: reset, body, scrollbars, safe areas, shared animations, width of the thread |
| `shell.css` | Sidebar, its rail and its drawer on a phone, list of sessions, account, banners |
| `settings.css` | Frame and navigation of the settings |
| `transcript.css` | Messages, tool cards, reasoning, code, files and images |
| `composer.css` | Composer, its menus and trays, approvals, chat header |
| `panes.css` | Side panes: dock, files, changes, notes, browser, terminal, git |
| `canvas.css` | Canvas, artifacts, model viewer |
| `learning.css` | The list of the learning page and the pane beside it |
| `work.css` | Lines of the logs, terminal, charts |
| `entry.css` | Login, onboarding, pairing |

A later line wins over an earlier one:

| Layer | Content |
|-------|---------|
| `theme`, `base` | Tokens of Tailwind, reset, `base.css` |
| `utilities` | Tailwind classes |
| `components` | The files of `ui/src/styles/` |
| none | `theme/icons.css`, then the few area rules that change a library part, then `theme/ui.css` |

So a Tailwind class does not override a class of an area, and an area class does
not override a library part. The rules at the end of some files, after the
`@layer` block, do: each one is an exception, with its reason beside it. Use the
names of the tokens in these files, never a value.

A new section of the settings is an entry of `pages/settings-sections.ts`, with an
`icon` of the set (`IconName`), in the category of what one comes to change. A
category with several sections shows them as tabs, and as a second list on a
phone. One that has a single section takes its name, its address, and a line under
it in `settings:nav.hints`.

### Antre design tokens

The Antre visual identity lives in `crates/web/ui/src/theme/`:

| File | Role |
|------|------|
| `tokens.json` | Source of truth: colors for the `dark` (Cave) and `light` (Day) themes, type scale, spacing, radius, shadows, motion, z-index. Same file as the "Antre" design system artifact. |
| `tokens.css` | CSS variables (`--ground`, `--ink`, `--lake`, `--corner-l`…) plus `.an-type-*` text styles. Generated. |
| `tailwind.css` | Tailwind v4 mapping: `bg-raised`, `text-ink-muted`, `border-line`, `rounded-corner-l`, `shadow-elev-2`, `text-prose`, `font-display`. Generated. |
| `tokens.ts` | The names of the tokens, for the gallery. Generated. |
| `icons.ts` | Typed names of the icons and of the logos of services. Generated from `icons.css`. |
| `ui.css` | The look of the component library, classes prefixed `an-`. |
| `icons.css` | The icons and the logos of services, as masks. |

After editing `tokens.json`, run `npm run build:theme` then `npm run build:css`.
Use the token names (`var(--ink-muted)`) in a stylesheet and the utilities made
from them (`text-ink-muted`) in a component. There is no other set of names.

The app shell (left sidebar, phone top bar and drawer) is markup in
`crates/web/src/templates/index.html`, wired by `ui/src/app-shell.ts` and styled
in `ui/src/styles/shell.css`. The template is compiled into the
binary, so changing it needs a Rust rebuild.
The fonts (Geologica, Atkinson Hyperlegible Next and Mono) fall back to system
faces until they are vendored.

### Service Worker

The service worker is built from TypeScript via esbuild:

```bash
cd crates/web/ui
npm run build:sw       # src/sw.ts → ../src/assets/sw.js
```

### Full Build

```bash
cd crates/web/ui
npm run build:all      # Vite + Tailwind + service worker
```

## Technology Stack

| Layer | Technology |
|-------|-----------|
| UI framework | [Preact](https://preactjs.com/) (lightweight React alternative) |
| Templating | JSX with typed Props interfaces |
| State management | [Preact Signals](https://preactjs.com/guide/v10/signals/) |
| Build tool | [Vite](https://vite.dev/) with `@preact/preset-vite` |
| Type checking | TypeScript strict mode (`tsc --noEmit`) |
| Linting/formatting | [Biome](https://biomejs.dev/) |
| CSS | [Tailwind CSS](https://tailwindcss.com/) v4 |
| i18n | [i18next](https://www.i18next.com/) (en, fr, zh, zh-TW), checked by `scripts/i18n-check.sh`; see [Words](design-system.md#words) |
| Charts | [uPlot](https://github.com/leeoniya/uPlot) |
| Terminal | [xterm.js](https://xtermjs.org/) |
| Syntax highlighting | [Shiki](https://shiki.style/) (bundled, lazy-loaded) |
| E2E testing | [Playwright](https://playwright.dev/) |

## Type Safety

The codebase enforces strict TypeScript with zero tolerance for `any`:

- **`tsc --noEmit`** runs in CI and local-validate (must pass with 0 errors)
- **`sendRpc<T>(method, params)`** resolves with a payload of type `T`, which the caller names:
  `sendRpc<ModelInfo[]>("models.list", {})`
- **The `WsEventName` enum** names the WebSocket events, with typed payload discriminated unions
- **`ChannelType` enum** for channel type comparisons (no raw strings)
- **`targetValue(e)` / `targetChecked(e)`** helpers eliminate `(e.target as HTMLInputElement).value` casts

## Calls to the Server

`sendRpc(method, params)` resolves with `{ ok, payload, error }` and never
rejects. It handles the connection, so a page asks for its data when it mounts,
with no check and no retry:

- **Before the first connection**, the call waits for it, however long it takes.
  A page opened by its address is drawn before the socket is open, and a server
  that restarts may be away for a while.
- **After a connection was lost**, the call fails at once with `UNAVAILABLE`:
  the composer keeps the message instead of sending it later.
- **With `{ waitForConnection: true }`**, it waits for the next connection too.
  This is for a page that has nothing to show without the answer.

The server then has `timeoutMs` to answer, else `server.rpc_timeout_ms`, else 5
seconds. The wait for the connection does not count: the page keeps its loading
state until then.

A page that must not miss what changed while the connection was down reads the
`connected` signal and asks again when it comes back.

## Shared Component Library

The component library is `components/ui/`: see [Design System](design-system.md)
for the components, the rules and how to add one.

## Chat Markdown

Replies in the chat are rendered by `src/markdown/`, as Preact components:
no HTML string is built or assigned to `innerHTML`. The parser is Antre's own
(no markdown library): CommonMark blocks and inlines, GFM tables, task lists,
strikethrough and literal autolinks, TeX math and `+---+` ASCII tables.

- `model.ts` is the output: typed blocks (`paragraph`, `heading`, `code`,
  `math`, `blockquote`, `list`, `table`, `hr`) and inlines. Outputs are plain
  objects that are never mutated, so views memoize on identity.
- `parser.ts` (`BlockParser`) is line-driven. Each complete line is read once:
  it continues the open containers (quotes, list items), may start new blocks,
  or extends the open paragraph. A top-level block is final once it closes;
  its output is handed out and the parser forgets it. `nodes.ts` holds the
  blocks under construction; a closed node computes its output once.
- `inline.ts` parses emphasis with CommonMark's delimiter-run rules, links,
  code spans, autolinks, entities and math, in linear time. Paragraphs are
  parsed in segments: lines are frozen once the text before them leaves
  nothing open (an unmatched `**`, `[`, or backtick), so only the end of a
  paragraph is parsed again as it grows.
- `streaming.ts` (`BlockStream`) feeds a streamed reply to the parser line by
  line. The unfinished last line is previewed on a fork of the parser (a copy
  of the open path only) that is then dropped. The open leaf is parsed in tail
  mode: an unclosed `**bold` renders bold, an unclosed fence renders as code,
  a half-typed link shows its text, and a partial line made only of markers
  (`-`, `#`, `|--`, a fence) waits for more text instead of flashing as a
  paragraph. Finished blocks keep their key and object, so their components
  never re-render (text selection and DOM state survive the stream), and the
  final result equals a one-shot parse of the same text.
- Cost of a delta: the new text, plus re-parsing the open paragraph's
  unfrozen lines or the table row being typed, plus copying the open block's
  path (pointers to its finished children). Code blocks never go through the
  inline parser.
- `MarkdownView.tsx` renders blocks. Raw HTML in a reply is shown as text;
  `links.ts` lets only `http(s):`, `mailto:` and `#` links be clickable and only
  web images load. Nesting deeper than 24 quotes/lists or 32 inline spans
  renders flat.
- `CodeBlock.tsx` shows the language badge and copy button, colors the code
  with Shiki tokens (`highlightToTokens`) once its fence closes, renders
  mermaid fences as diagrams and offers a sandboxed preview for HTML and SVG.
  KaTeX builds its DOM nodes itself; Mermaid's SVG is parsed in a detached
  document and imported.

Deliberate differences from CommonMark/GFM, for chat replies: every newline in
a paragraph is a line break; a single `~` is text (`~5 min`), only `~~`
strikes; table rows need a `|`; `http://localhost` links without a dot are
autolinked; reference-style links (`[a][1]` with `[1]: url` later) are not
resolved, since a later definition would change a finished block; HTML blocks
are not recognised (their text renders as paragraphs).

The views of mods and the documentation of hooks use the same component with
`foreign`: an image is a link, so that what others wrote cannot make the browser
load an address, and code has no preview.
Unit tests live in `unit/`
(`markdown.test.ts` for constructs, `markdown-stream.test.ts` for streaming:
every pause position and random chunkings of a corpus must equal the one-shot
parse, plus linear-cost and pathological-input checks) and run with
`npm run test:unit` (esbuild bundles them for `node --test`).

## Asset Serving

The Rust `antre-web` crate serves assets with three-tier resolution:

1. **Dev filesystem** — `ANTRE_ASSETS_DIR` env var or auto-detected
   from the crate source tree (`cargo run` dev mode)
2. **External share dir** — `share_dir()/web/` for packaged deployments
3. **Embedded fallback** — `include_dir!` compiled into the binary

HTML templates are rendered by [Askama](https://github.com/djc/askama)
with server-injected data (`window.__ANTRE__`, the "gon" pattern).

## E2E Test Compatibility

E2E tests dynamically import individual JS modules (e.g.,
`await import("js/state.js")`) to inspect and mock internal app state.
With Vite bundling, individual modules don't exist as standalone files.

**Shim layer**: small proxy files in `src/assets/js/` re-export from
`window.__antre_modules` (populated by `app.tsx` at startup). This
lets tests import modules at their original paths without changes.

The shims are only loaded by E2E tests, never by the production app.

## Development Workflow

After changing TypeScript source files:

```bash
cd crates/web/ui

# 1. Type check
npx tsc --noEmit

# 2. Lint and format
biome check --write src/

# 3. Unit tests, with the guard of the design system
npm run test:unit

# 4. Build (dist/ and style.css are generated, not committed)
npm run build
npm run build:css      # after a change of CSS or of Tailwind classes

# 5. Run the E2E tests of what you touched
npx playwright test e2e/specs/<spec>.spec.js
```
