# Release Verification

Antre releases use **multiple signing layers** to provide strong supply chain guarantees:

| Method | Proves | Verification |
|--------|--------|-------------|
| **GitHub Artifact Attestations** (CI-generated) | Artifact was built by this repo's GitHub Actions workflow | `gh attestation verify` |
| **Sigstore** (keyless, CI-generated) | Artifact was built by GitHub Actions from this repo | `cosign verify-blob` |
| **SHA256/SHA512 checksums** | File integrity (no corruption/tampering in transit) | `sha256sum --check` |

All attestations are publicly visible on the
[repository attestations page](https://github.com/antre-ai/antre/attestations).

## macOS Release Credentials

The desktop shell (`apps/tauri`) is released for macOS without code signing
for now. These secrets and `scripts/notarize-macos.sh` are kept for when it
is signed and notarized. macOS bundles are signed with a
Developer ID Application certificate and notarized using a **team App Store Connect API key** from
[Users and Access > Integrations](https://appstoreconnect.apple.com/access/integrations/api).
No Apple ID password or app-specific password is required for notarization.

Maintainers configure these GitHub Actions repository secrets:

| Secret | Value |
|--------|-------|
| `APPLE_API_PRIVATE_KEY` | Raw multiline contents of the downloaded `.p8` file, not base64 or a path |
| `APPLE_API_KEY_ID` | Key ID from App Store Connect |
| `APPLE_API_ISSUER_ID` | Issuer UUID for the team that created the key |
| `APPLE_CERTIFICATE_BASE64` | Base64 Developer ID Application signing certificate (`.p12`) |
| `APPLE_CERTIFICATE_PASSWORD` | Password protecting the `.p12` |
| `APPLE_TEAM_ID` | Developer team ID used for code signing, not the API issuer UUID |

Keep a secure backup of the API key; Apple permits only one download. Never commit
it or expose it in build logs. `scripts/notarize-macos.sh` writes it to a private
temporary directory, removes it on exit, and requires an `Accepted` JSON status
and successful submission command before the workflow staples the app.
The API key does not replace the signing certificate. Individual API keys (without
a team issuer) are not supported by this release setup.

Run `bash scripts/test-notarize-macos.sh` for mocked authentication and failure-path
tests. Release dry runs skip signing and notarization, so they cannot validate
Apple credentials. Validate credentials separately with `xcrun notarytool history
--key /secure/path/AuthKey.p8 --key-id KEY_ID --issuer ISSUER_UUID`; a real signed-app
submission is still needed to verify end-to-end notarization. Retire legacy
`APPLE_ID` and `APPLE_ID_PASSWORD` secrets after the migrated release succeeds.

## Quick Verification

The easiest way to verify a release is with the included script. It checks
each artifact's Sigstore bundle with `cosign`, so it needs cosign v2.4 or
later:

```bash
# Verify all artifacts for a release
./scripts/verify-release.sh --version VERSION

# Also check SHA256 checksums
./scripts/verify-release.sh --checksums --version VERSION

# Verify specific local files
./scripts/verify-release.sh antre-VERSION-x86_64-unknown-linux-gnu.tar.gz
```

### GitHub Artifact Attestations

GitHub artifact attestations provide cryptographic proof that release artifacts
were built inside this repository's GitHub Actions workflow. Verification uses
the [GitHub CLI](https://cli.github.com/):

```bash
# Verify a downloaded binary
gh attestation verify antre-VERSION-x86_64-unknown-linux-gnu.tar.gz \
  -R antre-ai/antre

# Verify a Docker image
gh attestation verify oci://ghcr.io/antre-ai/antre:VERSION \
  -R antre-ai/antre

# Verify an SBOM
gh attestation verify antre-sbom.spdx.json \
  -R antre-ai/antre
```

Browse all attestations at
<https://github.com/antre-ai/antre/attestations>.

### Manual Verification

#### 1. Verify checksums

```bash
# Download the artifact and its checksum
curl -LO https://github.com/antre-ai/antre/releases/download/VERSION/antre-VERSION-x86_64-unknown-linux-gnu.tar.gz
curl -LO https://github.com/antre-ai/antre/releases/download/VERSION/antre-VERSION-x86_64-unknown-linux-gnu.tar.gz.sha256

sha256sum --check antre-VERSION-x86_64-unknown-linux-gnu.tar.gz.sha256
```

#### 2. Verify the Sigstore bundle

Each artifact has a Sigstore bundle (`.sigstore.json`) holding the signature,
the signing certificate and the Rekor transparency-log proof. Verifying it
needs cosign v2.4 or later.

```bash
# Install cosign: https://docs.sigstore.dev/cosign/system_config/installation/

curl -LO https://github.com/antre-ai/antre/releases/download/VERSION/antre-VERSION-x86_64-unknown-linux-gnu.tar.gz.sigstore.json

cosign verify-blob \
  --bundle antre-VERSION-x86_64-unknown-linux-gnu.tar.gz.sigstore.json \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp '^https://github\.com/antre-ai/antre/\.github/workflows/release\.yml@refs/' \
  antre-VERSION-x86_64-unknown-linux-gnu.tar.gz
```

The identity pins the signer to this repository's release workflow, so a
signature made by another workflow of the repository does not pass.

##### Signature format change

Releases now ship one `.sigstore.json` bundle per artifact instead of the
detached `.sig` signature and `.crt` certificate, the format cosign v3 signs
with. Scripts that download `*.sig` or `*.crt` from a release, or call
`cosign verify-blob --signature … --certificate …`, must switch to
`--bundle`. Releases signed before the change keep their `.sig` and `.crt`
files; verify those with:

```bash
cosign verify-blob \
  --signature FILE.sig --certificate FILE.crt \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp '^https://github\.com/antre-ai/antre/' \
  FILE
```

#### 3. Verify Docker images

```bash
cosign verify \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp 'https://github\.com/antre-ai/antre/' \
  ghcr.io/antre-ai/antre:VERSION
```

## What Each Layer Proves

**Checksums** detect download corruption or CDN tampering. They do not prove
who created the file.

**GitHub artifact attestations** create unfalsifiable provenance records tied
to the repository, workflow, commit SHA, and triggering event. They are stored
in GitHub's attestation ledger and verifiable with `gh attestation verify`.
This provides SLSA v1.0 Build Level 2 guarantees.

**Sigstore signatures** prove the artifact was built inside the
`antre-ai/antre` GitHub Actions workflow using OIDC-based keyless signing.
This guards against a compromised maintainer laptop — even if someone steals
credentials, they cannot reproduce a valid Sigstore certificate from the CI
environment. Signatures are recorded in Sigstore's Rekor transparency log.

These layers prove *where* and *from what* an artifact was built. No layer
carries a signature made outside GitHub: someone able to push a release tag to
this repository would get valid attestations and Sigstore bundles for what
they build.

## Release Artifacts Per File

Each release artifact (`.deb`, `.rpm`, `.tar.gz`, `.exe`, `.msi`, etc.) may have:

| Extension | Source | Description |
|-----------|--------|-------------|
| `.sha256` | CI | SHA-256 checksum |
| `.sha512` | CI | SHA-512 checksum |
| `.sigstore.json` | CI | Sigstore bundle: signature, certificate and transparency-log proof |
