# Sigstore fixtures

`bundle_v3_github.whl` and `bundle_v3_github.whl.sigstore` are copied from
the sigstore-python test assets (Apache-2.0,
https://github.com/sigstore/sigstore-python/tree/main/test/assets). They are
a real production Sigstore bundle: a Fulcio certificate for the GitHub
Actions workflow
`https://github.com/trailofbits/rfc8785.py/.github/workflows/release.yml@refs/tags/v0.1.2`
(commit `d8b4a6445f38c48b9137a8099706d9b8073146e4`) and a Rekor entry with a
signed entry timestamp and an inclusion proof. The mod verifier tests check
it against the embedded public-good trust root.
