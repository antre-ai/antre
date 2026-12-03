# Entry format

One file per mod: `mods/<publisher>/<name>.toml`, where the mod id is
`<publisher>.<name>` (lowercase `[a-z0-9-]`). The publishers `core`, `local`
and `antre` are reserved.

```toml
id          = "acme.github-prs"
name        = "GitHub PRs"
description = "Open pull requests in a panel and the status strip."
tier        = "registry"          # maintainers set "verified"

# Who signs releases. Name one scheme or both; either valid signature works.
[signer.sigstore]
issuer     = "https://token.actions.githubusercontent.com"   # default
repository = "github.com/acme/github-prs"
workflow   = ".github/workflows/release.yml"
refs       = "refs/tags/v*"       # default: tags only

[signer.minisign]
key = "RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3"

[[versions]]
version      = "0.2.0"
sdk          = "0.2"
url          = "https://github.com/acme/github-prs/releases/download/v0.2.0/acme.github-prs-0.2.0.tar.zst"
sha256       = "<64 hex>"
size         = 12345
commit       = "<40 hex>"         # required with a Sigstore signer
consent_hash = "<64 hex>"         # `antre mods inspect <archive>`
# yanked = true
```

The signatures live next to the archive: `<url>.sigstore.json` and/or
`<url>.minisig`. URLs must be `https://`.
