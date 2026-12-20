# Antre Docs

The published documentation at <https://antre-ai.github.io/docs/> is built with Astro from the Markdown files in `docs/src/`, with a Pagefind full-text index. It is served under the `/docs` base path, so internal links go through `withBase()` (`src/lib/docs.ts`).

## Local development

```bash
cd docs
npm ci
npm run dev
```

## Production build

```bash
cd docs
npm run build
npm run preview
```

`npm run build` writes `docs/dist/` (Astro, then the Pagefind index).

## How the docs are published

The docs live here because they change with the code; the public site does not.
<https://antre-ai.github.io/> is served by the separate repository
[`antre-ai/antre-ai.github.io`](https://github.com/antre-ai/antre-ai.github.io),
which holds the landing page and builds itself:

```mermaid
flowchart LR
  subgraph antre["antre-ai/antre (this repo)"]
    docs["docs/"] --> ci["Docs workflow<br/>lint, build, link check<br/>(PRs and main)"]
    tokens["crates/web/ui/src/theme/tokens.css"]
    install["install.sh"]
    releases["GitHub releases"]
    shots["Site screenshots workflow<br/>(weekly, manual)"] --> branch["branch site-screenshots"]
    rebuild["Site rebuild workflow<br/>push to main, release, screenshots"]
  end
  subgraph site["antre-ai/antre-ai.github.io"]
    pages["Pages workflow<br/>dispatch, push, manual run"]
  end
  rebuild -- "workflow_dispatch<br/>(GitHub App token)" --> pages
  docs -- "public checkout" --> pages
  tokens --> pages
  install --> pages
  releases -- "releases.json" --> pages
  branch -- "public clone" --> pages
  pages -- "deploy-pages (OIDC)" --> web["https://antre-ai.github.io/<br/>/ landing, /docs/ docs"]
```

- The site repo checks out this public repo read-only. This repo only
  starts its Pages workflow (see [Automatic rebuilds](#automatic-rebuilds)).
- A push to `main` that touches `docs/`, `CHANGELOG.md`, the design tokens or
  `install.sh` rebuilds the site from that commit; so do a published release
  and a screenshots run (from `main`). To preview a branch, tag or commit of
  this repo, run the Pages workflow by hand in the site repo with `antre_ref`.
- The site also serves `install.sh` from the root of this repo and builds
  `releases.json` (the update checker's manifest) from this repo's releases.
- The landing page shows real app screenshots. `.github/workflows/site-screenshots.yml`
  builds the gateway every Monday (or on demand), injects a demo conversation in the
  web UI (no LLM involved) and captures it with
  `crates/web/ui/e2e/site-screenshots/site.screens.js`, then force-pushes the PNGs as a
  single commit to the `site-screenshots` branch, then rebuilds the site. To capture locally against a running gateway:
  `ANTRE_SITE_SCREENSHOTS_URL=http://127.0.0.1:13131 npx playwright test -c playwright.site-screenshots.config.cjs`
  in `crates/web/ui` (PNGs land in `target/site-screenshots/`).
- The docs are built with the base path `/docs` and links go through
  `withBase()`. The Docs workflow here checks them in that layout on every
  pull request.
- A custom domain is the `SITE_DOMAIN` variable of the site repo; the docs
  read the same variable at build time for their `site` URL.

## Automatic rebuilds

`.github/workflows/site-rebuild.yml` mints a token of a GitHub App installed
only on the site repo, with only Actions: write, and dispatches the site's
Pages workflow. An App rather than a personal token: it is scoped to one
repository and one permission, does not expire, and is not tied to a person.
Without it the site still deploys on pushes to the site repo and manual runs,
but changes here only go live after a manual run.

One-time setup, by an owner of the `antre-ai` organization:

1. Organization settings → Developer settings → GitHub Apps → **New GitHub
   App**:
   - Name: `antre-site-rebuild` (any free name). Homepage URL:
     `https://antre-ai.github.io`.
   - Webhook: untick **Active**.
   - Repository permissions: **Actions: Read and write** (Metadata: Read-only
     is added automatically). Nothing else, no organization or account
     permission.
   - Where can this GitHub App be installed: **Only on this account**.
2. On the App page, note the **Client ID**, then **Generate a private key**
   (a `.pem` file is downloaded).
3. **Install App** → `antre-ai` → **Only select repositories** →
   `antre-ai/antre-ai.github.io` only. Not this repo: the site checks it out
   anonymously.
4. In `antre-ai/antre` → Settings → Secrets and variables → Actions:
   - variable `SITE_APP_CLIENT_ID` = the Client ID;
   - secret `SITE_APP_PRIVATE_KEY` = the whole content of the `.pem` file.

   Then delete the `.pem` file.
5. Check: run **Site rebuild** from this repo's Actions tab. A **Pages** run
   should start in the site repo, titled with the antre ref it builds.

To rotate the key, generate a new one on the App page, update the secret,
then delete the old key there.

The previous setup (a `gh-pages` branch of this repo with a `docs.moltis.org` <!-- rebrand:keep -->
CNAME, and the Cloudflare-hosted `website/`) is gone.
