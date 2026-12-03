# Antre mods registry

This repository lists the mods Antre can install from its **Registry** tab
(Settings → Mods). It holds data only: one TOML file per mod under `mods/`,
merged by a maintainer after the checks below pass. On every merge to `main`
the publish workflow builds `index.toml`, signs it with Sigstore (keyless,
from this repository's workflow) and serves it from GitHub Pages at
<https://antre-ai.github.io/mods/>.

Antre trusts nothing here by itself:

- the index is accepted only with a Sigstore signature from
  `https://github.com/antre-ai/mods/.github/workflows/publish.yml@refs/heads/main`
  (pinned in the Antre binary), a `serial` not lower than the last one it
  accepted, and an `expires` date in the future;
- every archive must match the size and SHA-256 listed here **and** carry a
  signature from the publisher named in its entry (a Sigstore bundle from the
  publisher's own release workflow, or a minisign signature whose trusted
  comment names the mod id and version);
- the archive's manifest must have the id, version and consent hash listed
  here;
- installing grants nothing: the person reviews and approves the
  capabilities in Antre.

There is no setting in Antre that skips these checks. A mirror of this site
works because it serves the same signed files.

## Submitting a mod

1. Publish a release from your own repository with the
   [release workflow template](templates/release.yml). It builds the
   archive `<id>-<version>.tar.zst`, signs it with
   `cosign sign-blob --bundle` and attaches the archive and
   `<archive>.sigstore.json` to the GitHub release. (Minisign instead:
   `minisign -S -m <archive> -t "antre-mod=<id>@<version>"`, attach
   `<archive>.minisig`.)
2. Open a pull request adding `mods/<publisher>/<name>.toml` (see
   [`mods/README.md`](mods/README.md) and
   [`examples/acme.github-prs.toml`](examples/acme.github-prs.toml)). The
   workflow prints the `sha256`, `size`, `commit` and `consent_hash` to
   paste.
3. The `verify` workflow downloads every new release and runs
   `antre mods verify-release` on it, the exact check Antre runs before an
   install, plus the admission checks (`scripts/admission.py`).
4. A maintainer reviews the entry and merges. New publishers and changes of
   signer get a second maintainer's review.

Updates are a pull request adding a `[[versions]]` block. Antre applies an
update silently only when its capabilities fit the user's grant **and** the
signer is unchanged; anything else waits for a new consent.

## Trust tiers

| Tier | Meaning |
|---|---|
| `registry` | Reviewed entry (default). |
| `verified` | A maintainer checked the publisher identity out of band: the GitHub repository owner for Sigstore, the key fingerprint for minisign. |

Antre shows **Local** for mods installed from a folder; those never come from
here.

## Revocation

- Yank a release: set `yanked = true` on its `[[versions]]` block. Antre no
  longer offers it.
- Revoke a signer (stolen minisign key, compromised workflow): replace or
  remove the `[signer]` table and yank the affected releases. Antre refuses
  the old signer on the next index refresh, and treats any update from the
  new signer as a signer change that needs consent.
- The index expires 30 days after it is built; the weekly scheduled publish
  renews it. A frozen mirror therefore stops serving installs and updates
  within 30 days.

See [SECURITY.md](SECURITY.md) to report a malicious mod.

## Layout

| Path | Content |
|---|---|
| `mods/<publisher>/<name>.toml` | One entry per mod (`id` = `<publisher>.<name>`). |
| `scripts/build_index.py` | Merges entries into `site/index.toml` with the next serial and a new expiry. |
| `scripts/admission.py` | Id format, reserved publishers, look-alike publisher names, signer changes. |
| `scripts/verify_releases.sh` | Downloads releases and runs `antre mods verify-release`. |
| `.github/workflows/verify.yml` | Pull request checks. |
| `.github/workflows/publish.yml` | Builds, verifies, signs and deploys the index. |
| `templates/release.yml` | Release workflow for mod repositories. |
