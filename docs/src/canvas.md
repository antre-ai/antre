# Design Canvas

The design canvas lets the agent build visual designs (mockups, landing
pages, UI screens, slides, one-pagers) as plain HTML, shows them in a
sandboxed live preview, keeps every version, and exports or publishes them.

This page covers the preview pane in the web UI, storage, agent tools, the
render origin, the API and the `postMessage` contract between the app and
previewed pages.

## Preview pane

When the agent creates or changes a design of the current chat, a preview
pane opens next to the conversation (the palette button of the header shows or
hides it; closing it keeps it closed for that design until you reopen it).
On a phone, where the pane covers the chat, it does not open by itself while
you are writing a message.

- The preview reloads by itself on every new version.
- **Versions**: the version menu shows any past version. The pane then says
  so, and *Revert to vN* restores it as a new version.
- **Screen size**: phone (390 px), tablet (768 px) or full width. A screen wider
  than the pane is drawn smaller, with its scale next to the sizes. On a
  computer, *Full screen* fills the window; Esc leaves it.
- **Select**: click an element to attach it to your next message as a chip.
  The message then names the element (`data-mid` or CSS selector), its tag
  and text, and the design id and version, so the agent knows what "this"
  is. Hold Alt to pick the exact element instead of its `data-mid` block.
  Esc or *Cancel* stops selecting. On a phone, the pane closes to show the
  message.
- **Comment**: click an element and type a note. Comments are pinned on that
  version (numbered badges in the preview) and kept in `antre.db`.
  *Send to the agent* turns all the comments not sent into one message and marks them
  resolved; *Discard* deletes them.
- **Errors**: uncaught errors in the preview are listed under it; *Send the
  errors to the agent* forwards them.
- **Export**: HTML (single file), ZIP, PNG or PDF of the shown version.
- **Publish**: a private link (with a key) or a public one to the shown version.
  Publishing the latest version first records the live files as a version.

The pane is resizable (drag or arrow keys on its left edge) and takes the
whole screen on phones.

### Inline frames

The same isolated frame host shows two more kinds of untrusted HTML inside
the conversation:

- **MCP Apps**: an MCP tool whose definition names a `ui://` resource
  (`_meta.ui.resourceUri`) gets its view rendered in its tool card, once
  the call succeeded. Enable `mcp.apps_enabled` so servers know the host can
  show views.
- **HTML snippets**: ```` ```html ```` and ```` ```svg ```` blocks in replies
  get a card under them: *Open* shows the snippet in the pane, *Show here*
  shows it right under the block.

Both are staged in memory on the render origin (`canvas.stage`) behind a
signed link, never served by the app. *Open in the preview* on an MCP App's tool
card shows the view in the pane as well.

### Artifacts in the chat

Artifacts show up in the conversation where the agent made them:

- after a successful `design_create` or `design_open` call, a card names the
  design and its version;
- when a turn edits a design, a card after that turn's reply names the version
  the turn recorded (versions carry the turn's `run_id`);
- snippets get the card described above.

A card opens its artifact in the pane (a design card opens the version it
stands for, or the live files when that version is the latest) and shows
*Shown* while the pane displays it. Cards come back when the chat is
reloaded.

### Artifact list

The pane's *Artifacts* tab lists everything the chat produced, newest first:

- **Designs** created or edited in the chat, with their versions (the last
  five until you ask for all) and the exports made from them. A version opens
  in the pane; an export downloads the same format of the same version again.
- **HTML previews** and **App views** found in the conversation. *Show in the
  chat* scrolls to where they came from, unfolds the calls that hide it and
  frames it for a moment; on a phone, the pane closes first.

*Project* switches the list to every design of the chat's project (snippets
and app views stay listed in their own chat). The palette button of the header
opens the list when nothing is being previewed.

## Designs and versions

A design is a directory:

```
~/.antre/designs/<id>/
├── index.html      # entry document
├── tokens.css      # copied from the design system, if one was picked
└── ...             # any CSS, JS, images or fonts the agent adds
```

`<id>` is 32 lowercase hex characters. Metadata (title, session, project,
design system, current version) lives in `antre.db`
(`canvas_designs`), and every version in `canvas_design_versions`.

Versions are **append-only**: a database trigger refuses updates, and a
revert restores an old snapshot and records it as a *new* version
(`revert to v2`). Each version is a checkpoint of the whole directory in
`~/.antre/design-versions/` (the same mechanism as
[Checkpoints](checkpoints.md), in a separate folder that is never pruned).
A version is only recorded when the files changed (content hash).

Versions are taken:

- when a design is created (`created`),
- at the end of every agent turn that touched the design (`agent turn`): a
  hook records which designs `Write`, `Edit` and `MultiEdit` targeted, and
  which ones `design_create` / `design_open` returned,
- before publishing the live files (`publish`),
- on revert (`revert to vN`).

Designs may only contain regular files and folders. A symlink inside a
design stops versioning with an explicit error until it is removed.

## Agent tools

| Tool | Purpose |
|---|---|
| `design_create` | Create a design (title, optional initial `html`, optional `design_system`). Returns its directory, entry file, the design system's `DESIGN.md`, the vendored scripts and the design rules. |
| `design_open` | Open an existing design: directory, files, recent versions, design system guidance. |
| `design_screenshot` | Render the current files (or a past `version`) to PNG at a given width, returned as an image so the agent can check its work. |

There is no separate edit tool: the agent edits files with the regular
[filesystem tools](tools-fs.md) using the absolute paths returned above.
Writes into `~/.antre/designs/` that are not inside an existing design
are refused.

Designs follow these rules (returned to the agent with every create/open):

- no network: no `fetch`, XHR, WebSocket, remote images, fonts or scripts;
- no forms, no navigation of the top window;
- shared libraries only from the vendored set at `/_vendor/<name>`
  (Tailwind classes through `/_vendor/tailwind.js`);
- `data-mid="<stable-id>"` on every semantic block, kept stable across
  edits, so selections and comments survive.

## Design systems

A design system is a [skill](skill-tools.md) folder with a `DESIGN.md`
(guidance) and a `tokens.css` (CSS custom properties). Three neutral starters
are seeded into `~/.antre/skills/` on startup and never overwritten:

| Name | Look |
|---|---|
| `minimal` | Grayscale, one blue accent, product UI and dashboards |
| `editorial` | Paper tones, serif headlines, articles and reports |
| `midnight` | Dark layers, violet accent, developer tools and launch pages |

`design_create(design_system: "minimal")` copies `tokens.css` into the
design, links it from `index.html` and returns `DESIGN.md` to the agent.
Any skill folder containing both files can be used by its folder name
(`design-system-<name>` folders are also found by `<name>`).

## Render origin

Designs, reply snippets and MCP App views are served by the **render
routes**. They have no API, read no cookies and set none, and every page
runs in an opaque origin (CSP `sandbox`). They are served in two places:

- **On the app port**, under `/_render/` (vendored scripts at `/_vendor/`).
  This always works, including behind a reverse proxy that only forwards the
  app's port. These routes skip the app's middleware (login, framing
  headers): the signed links and the page CSP protect them.
- **On a separate render origin**: a second listener on its own port (or
  `canvas.public_url`, a separate hostname behind a proxy). A separate origin
  adds browser isolation on top of the sandbox. It is optional
  (`canvas.separate_origin`): with `auto`, the web UI checks once per page
  load that it can reach `<render origin>/healthz` (port open, certificate
  accepted) and only then asks for links there. Otherwise previews stay on
  the app port.

| Path (under `/_render` on the app port) | Content |
|---|---|
| `/d/<token>/<file>` | A design file. `<token>` is an HMAC-signed link naming the design, the version (or the live files) and an expiry. |
| `/f/<token>/` | A staged single document (MCP App view or reply snippet), kept in memory until the link expires (at most 128 documents, 64 MiB). |
| `/p/<share-id>?k=<key>` | A published design, wrapped in a notice banner and a sandboxed iframe. |
| `/p/<share-id>/content?k=<key>` | The published single-file HTML (only frameable by the wrapper). |
| `/_vendor/<name>` | Vendored scripts. |
| `/healthz` | `ok`, readable cross-origin (the web UI's reachability check) |

Every HTML response carries this policy (separate origin shown as
`http://127.0.0.1:18790`, app on port 13131):

```
sandbox allow-scripts;
default-src 'none';
script-src 'unsafe-inline' http://127.0.0.1:18790/_vendor/ http://127.0.0.1:18790/d/<token>/;
style-src 'unsafe-inline' http://127.0.0.1:18790/;
img-src http://127.0.0.1:18790/ data: blob:;
font-src http://127.0.0.1:18790/ data:;
media-src http://127.0.0.1:18790/ data: blob:;
connect-src 'none'; worker-src 'none'; frame-src 'none'; child-src 'none';
manifest-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';
frame-ancestors http://localhost:13131 https://localhost:13131 http://127.0.0.1:13131 https://127.0.0.1:13131
```

On the app port the sources name only the render and vendor paths, without
a scheme so they follow the one the browser used (also behind a
TLS-terminating proxy), and `/api` stays out of reach:

```
script-src 'unsafe-inline' antre.example.com/_vendor/ antre.example.com/_render/d/<token>/;
img-src antre.example.com/_render/ antre.example.com/_vendor/ data: blob:;
...
frame-ancestors 'self' antre.example.com
```

Who may frame a page:

- Private previews (`/d/`, `/f/`) and private published links (opened with
  their access key): the app only. On the app port that is the page's own
  origin; on the separate origin, the request's host name on the app port
  (every loopback spelling, both schemes for the desktop shell). The app's
  public origin, `server.external_url` (the one passkeys use), is always
  added. A separate origin on another hostname (`canvas.public_url`) cannot
  infer the app's origin, so set `server.external_url` with it.
- Public published links (`/p/<share-id>` without a key): any site.
- Published content (`/p/<share-id>/content`): only its own wrapper page.

- The CSP `sandbox` directive (no `allow-same-origin`, `allow-forms`,
  `allow-popups` or `allow-top-navigation`) puts the page in an opaque
  origin even when opened directly, so it cannot read cookies or call the
  app with them.
- `connect-src 'none'` and the restricted `img-src`/`font-src`/`style-src`
  stop exfiltration through requests, images, fonts or CSS.
- Other headers: `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, `Cache-Control: no-store`,
  `Cross-Origin-Resource-Policy: cross-origin` (opaque-origin pages loading
  their own assets are cross-origin), a restrictive `Permissions-Policy`,
  `X-Robots-Tag: noindex`.
- Request paths are checked component by component (no `..`, no absolute
  paths, no hidden segments) and the resolved file must stay inside the
  design directory after symlinks are resolved.
- Preview links expire after `canvas.token_ttl_secs`; the signing key is
  random per process, so links also die on restart. Design and document
  links are signed differently, so neither can be replayed as the other.
- HTML served for previews (design pages and reply snippets) gets the
  preview bridge `<script src="/_vendor/canvas-bridge.js">` injected as the
  first element of `<head>`. Design files, versions, exports and published
  pages never contain it.
- MCP App views may declare origins in their resource's `_meta.ui.csp`
  (`connectDomains`, `resourceDomains`). Bare `https://` origins are added
  to `connect-src` and to the script, style, image, font and media sources
  of that view only; anything else is dropped. Reply snippets never get
  network access.

```admonish note title="WebKit frame rate"
WebKit (Safari, and the WKWebView of a desktop shell) throttles
opaque-origin iframes to about 20 frames per second until the user first
interacts with them. Every preview is opaque-origin by design, so
animations in a design look choppy there until you click into the preview.
Chromium and Firefox are not affected. The sandbox is what isolates
previews served on the app port; never drop it to work around the
throttling.
```

Vendored scripts are compiled into the binary, so designs work offline and
never load from a third-party CDN:

| Name | Content |
|---|---|
| `tailwind.js` | Tailwind CSS 4.1.18 browser build. Add `<script src="/_vendor/tailwind.js"></script>` to the `<head>` and use Tailwind classes; `<style type="text/tailwindcss">` holds `@theme` and custom utilities. It needs no `'unsafe-eval'`. |
| `preact.js`, `preact-hooks.js` | Preact 10.29.1 and its hooks (UMD, `window.preact`, `window.preactHooks`). |

Operators can add `.js`/`.css` files to `~/.antre/canvas/vendor/`; they are
served at `/_vendor/<name>` and listed with their SRI hash by
`canvas.config`. Extra CDN origins are opt-in through
`canvas.script_sources`.

### TLS

When the app is served over HTTPS by Antre itself (`[tls]`), the render
origin is served over HTTPS too, with the same certificate on its own port,
and preview links use `https://`. Plain HTTP requests to the render port are
redirected to HTTPS. Without TLS (`--no-tls`, `tls.loopback_http`) it stays
on plain HTTP. If the browser does not accept the certificate on the render
port, the web UI's reachability check fails and previews stay on the app
port. Behind a TLS proxy, previews use the app port unless you expose the
render origin through the proxy too (its own hostname or port) and set
`canvas.public_url` (and `server.external_url`).

### Desktop shell

The desktop shell (`apps/tauri`) serves the render origin of a daemon on the
same machine under its own scheme: preview links to `http://127.0.0.1:<port>`
are framed as `antre-render://<port>/...`, which the shell proxies to that
port (render routes only). The shell tells the render origin which origin the
page has there (`X-Antre-Render-Origin`), so the design CSP names it. A remote
daemon, a daemon with TLS and Windows keep the direct links.

## Exports and publishing

| Format | How |
|---|---|
| HTML | Single file: local CSS, scripts, images, fonts and vendored files inlined. |
| ZIP | Every file of the design under a `<title>/` folder. |
| PNG / PDF | The single-file HTML rendered by headless Chrome (`Page.captureScreenshot` / `Page.printToPDF`) with an offline CSP `<meta>` tag, in a throwaway browser session separate from the browser tool. |

Exports are downloaded as attachments with `Content-Security-Policy:
sandbox`, so generated HTML never runs on the app origin.

Publishing freezes one version into an immutable single-file snapshot in
the same share store as session shares (private by default, with an access
key; one active link per design; revocable). Published pages are served only
by the render routes, framed by a banner warning that the content is
AI-generated. The link points to the separate render origin when the web UI
reaches it, else to `/_render/p/...` on the app.

## Configuration

```toml
[canvas]
enabled = true                    # Design tools, canvas.* API, render origin
separate_origin = "auto"          # "auto": use the render port when the UI reaches it; "off": app port only
# bind = "127.0.0.1"              # Default: server.bind
# port = 18790                    # Default: a free port picked at startup
# public_url = "https://designs.example.com"
token_ttl_secs = 3600             # Preview link lifetime (60 s to 7 days)
script_sources = []               # Extra https:// origins for script-src
allow_eval = false                # Allow eval/new Function (in-browser JSX)
max_file_bytes = 10485760         # Largest file served or exported
render_sandbox = false            # Render PNG/PDF in a browser container
render_timeout_secs = 30
seed_design_systems = true
```

The feature is compiled in by default (`canvas` Cargo feature).

## API

RPC (`canvas.*`) and REST (`/api/canvas/...`) need the usual app
authentication. Reads need `operator.read`, writes `operator.write`.

| RPC | REST | Scope |
|---|---|---|
| `canvas.config {host?}` | `GET /api/canvas/config` | read |
| `canvas.list {sessionKey?, projectId?, limit?}` | `GET /api/canvas/designs` | read |
| `canvas.get {designId}` | `GET /api/canvas/designs/{id}` | read |
| `canvas.versions {designId, limit?}` | `GET /api/canvas/designs/{id}/versions` | read |
| `canvas.preview_url {designId, version?, host?}` | `GET /api/canvas/designs/{id}/preview-url?version=` | read |
| `canvas.design_systems` | (in `config`) | read |
| `canvas.stage {kind: "artifact"\|"mcp-app", html, network?, host?}` | — | read |
| `canvas.comments.list {designId, version?, includeResolved?}` | — | read |
| `canvas.artifacts {sessionKey?, projectId?, limit?}` | — | read |
| — | `GET /api/canvas/designs/{id}/export/{html,zip,png,pdf}?version=&width=&height=&fullPage=` | read |
| `canvas.create {title, html?, designSystem?, sessionKey?, projectId?}` | — | write |
| `canvas.revert {designId, version}` | `POST /api/canvas/designs/{id}/revert` | write |
| `canvas.rename {designId, title}` | — | write |
| `canvas.publish {designId, version?, visibility?, host?}` | `POST /api/canvas/designs/{id}/publish` | write |
| `canvas.unpublish {shareId}` | `DELETE /api/canvas/shares/{shareId}` | write |
| `canvas.comments.add {designId, version?, mid?, selector?, elementText?, x?, y?, body}` | — | write |
| `canvas.comments.resolve {designId, commentIds}` | — | write |
| `canvas.comments.delete {designId, commentId}` | — | write |

`canvas.get` also returns the design's directory (`dir`). `canvas.artifacts`
returns `{entries: [{design, versions, exports}]}`: with `sessionKey`, the
designs created in that session and those it edited; up to 50 versions and
the last 50 exports per design, newest first. Every export is recorded
(design, version, format), not the file itself. Comments need an
anchor (`mid`, `selector`, or both `x` and `y`) and at most 2000
characters; a version holds at most 500.

`host` is the web UI's `location.host`. `canvas.preview_url`,
`canvas.publish` and `canvas.stage` (and the REST preview and publish
routes) take `separate`: `true` when the client reached the separate render
origin. The link then points there (without `canvas.public_url`, on the
host name the client used with the render port, so it works on loopback and
on the LAN alike); otherwise, or when there is no separate origin, it is a
path on the app port (`/_render/d/<token>/`) to resolve against the app's
origin. `canvas.config` returns `origin`, the separate origin, or `null`.

### Events

Pushed on the WebSocket event bus:

| Event | Payload |
|---|---|
| `canvas.design.created` | `{design}` |
| `canvas.version.created` | `{designId, version, revertedFrom?}` |
| `canvas.design.published` | `{designId, shareId, version, visibility}` |
| `canvas.design.unpublished` | `{designId, shareId}` |
| `canvas.comments.changed` | `{designId, commentsVersion?}` |
| `canvas.design.exported` | `{designId, export: {id, version, format, createdAt}}` |

## Preview contract

The preview pane (`crates/web/ui/src/pages/chat/canvas/`) and the bridge
script (`crates/canvas/vendor/canvas-bridge.js`) talk through this
contract.

### Framing

```html
<iframe
  src="{previewLink.url}#host={encodeURIComponent(location.origin)}"
  sandbox="{previewLink.sandbox}"   <!-- "allow-scripts", never add allow-same-origin -->
  referrerpolicy="no-referrer"
  allow=""
></iframe>
```

- Get the link from `canvas.preview_url` (pass `version` for the version
  picker) and refresh it before `expiresAt`.
- Reload the frame on `canvas.version.created` for the shown design.
- Viewport toggles only resize the iframe (390 / 768 / 1280 px wide).

### postMessage protocol `antre.canvas/1`

Every message is an object `{protocol: "antre.canvas/1", type, ...}`.
Anything else is ignored.

Frame → host:

| `type` | Fields |
|---|---|
| `ready` | `title: string`, `mids: string[]` (every `data-mid` on the page, max 500) |
| `pick.result` | `element: {mid?: string, selector: string, tag: string, text: string, html: string, rect: {x, y, width, height}}` |
| `pick.cancel` | — |
| `resize` | `height: number` (document height, for auto-height frames) |
| `error` | `message: string`, `source?: string`, `line?: number` (uncaught page errors, to feed back to the agent) |
| `pin.open` | `id: string` (a comment badge was clicked) |

Host → frame:

| `type` | Fields |
|---|---|
| `pick.start` | — (hover highlight on, next click reports `pick.result`) |
| `pick.stop` | — |
| `highlight` | `mid?: string`, `selector?: string` (outline one element; neither clears) |
| `pins` | `pins: {id, n, mid?, selector?, x?, y?}[]` (numbered comment badges; at most 200) |

Validation rules:

- **Host side.** Accept a message only if `event.source ===
  iframe.contentWindow`. The sandboxed frame's origin is opaque, so
  `event.origin` is the string `"null"`; check that too, but the source
  check is what matters. Validate the shape strictly, cap strings (`text`
  500, `html` 300, `selector` 500, `message` 1000 characters), and render
  every field as text, never as HTML.
- **Frame side.** The bridge reads the expected host origin from
  `location.hash` (`#host=`) and accepts messages only when
  `event.source === window.parent` and `event.origin` equals it. Replies go
  to `window.parent.postMessage(message, hostOrigin)`.
- No secrets cross the boundary in either direction; the frame never
  receives tokens, session data or file paths.
- The bridge never evaluates message content.
- Host messages go to the frame with target `"*"`: an opaque origin cannot
  be named, which is why nothing secret is ever sent.

### MCP Apps host

MCP App views do not get the bridge: they speak MCP Apps JSON-RPC 2.0 over
`postMessage`. The host answers `ui/initialize` (inline display mode, theme,
locale), sends `ui/notifications/tool-input` and
`ui/notifications/tool-result` once the view sends
`ui/notifications/initialized`, and follows `ui/notifications/size-changed`
(60 to 2000 px). The result is rebuilt from what the gateway kept: one text
item, plus `structuredContent` when the result is a JSON object.

Three requests act for the user, each behind a guard:

| Request | What happens |
|---------|--------------|
| `tools/call` | Only tools of the server that served the view, and only tools whose `_meta.ui.visibility` includes `app` (or that set none). The call shows the usual approval card, as if the server's tier were `ask`, whatever it is: the auto-mode reviewer is skipped and *Always allow* is not offered. The `CallToolResult` (or the refusal) goes back to the view. |
| `ui/open-link` | `http`/`https` URLs only, without credentials. A dialog shows the full URL; *Open the link* opens it in a new tab (`noopener`), *Cancel* answers the view with an error. |
| `ui/message` | Text content only. The text is added to the composer, which gets the focus; nothing is sent, the user sends it themselves. |

Anything else (`resources/read`, `ui/request-display-mode`, ...) is answered
with a JSON-RPC "method not found" error. Bad parameters get "invalid
params" (-32602); a refusal by the user or a limit gets -32000.

Each view may have one request of each kind waiting (a second approval card
or dialog is refused while the first is open), and at most five requests a
minute. Every request is logged by the gateway: tool calls with their
approval and outcome (metric `antre_mcp_app_tool_calls_total`), links (host
only) and messages (never their text) through `mcp.apps.event`.
