# Third-Party Skills Security

Third-party skills and plugin repos are powerful and risky. Treat them like
untrusted code until reviewed.

## Trust Lifecycle

Installed marketplace skills/plugins now use a trust gate:

- `installed` - repo is on disk
- `trusted` - the skill counts as reviewed
- `enabled` - skill is active for agent use

Enabling a skill also trusts it, so review a skill **before** you enable it. The audit log marks this trust with `"auto": true`.
`skills.skill.trust` trusts a skill without enabling it. Removing the trust of a
skill disables it.

Portable bundle imports add one more step:

- `quarantined` - imported from a portable bundle and blocked from enable until explicitly cleared

Imported bundles keep provenance metadata (original source, commit SHA when
available, bundle path, export time) so you can review where they came from
before clearing quarantine.

The Skills page can:

- export an installed repo to a portable bundle
- clear quarantine after you reviewed provenance and contents

Importing has no button: call the RPC method `skills.repos.import` with the
`path` of a `.tar.gz` bundle on the machine that runs Antre.

## Provenance Pinning

Antre downloads a repo as a GitHub tarball and records the latest `commit_sha`
that the GitHub commits API gives. When the API does not answer, the repo is
installed without one.

The Skills UI shows a short SHA to help review provenance.

## Re-Trust on Drift

This check only covers a repo folder that is a git checkout. The repos that Antre
installs are unpacked tarballs, without git history: a change to their files is
**not** detected.

If the HEAD of a checkout differs from the pinned `commit_sha`:

- all skills in that repo are auto-marked `trusted=false`
- all skills in that repo are auto-disabled
- the new commit becomes the pinned one, and the audit log gets
  `skills.source_drift_detected`

The answer that finds the change has `"drifted": true`, or refuses when it was a
request to enable. Enabling the skill again after that trusts the new version.

## Dependency Install Guardrails

`skills.install_dep` now includes hard gates:

- explicit `confirm=true` required
- host installs blocked when sandbox mode is off (unless
  `allow_host_install=true`)
- suspicious command chains are blocked by default (for example `curl ... | sh`,
  base64 decode chains, quarantine bypass)

For high-risk overrides, require manual review before using
`allow_risky_install=true`.

## Emergency Kill Switch

Use `skills.emergency_disable` to disable all installed third-party skills and
plugins immediately.

- Available in RPC and Skills UI action button
- Intended for incident response and containment

## Security Audit Log

Security-sensitive skill/plugin actions are appended to:

`~/.antre/logs/security-audit.jsonl`

Logged events include installs, removals, trust changes, enable/disable,
dependency install attempts, bundle exports and imports, quarantine clearing, and
source drift detection.

## Recommended Production Policy

1. Keep sandbox enabled (`tools.exec.sandbox.mode = "all"`).
2. Keep approval mode at least `on-miss`.
3. Review SKILL.md and linked scripts before trust.
4. Prefer pinned, known repos over ad-hoc installs.
5. Monitor `security-audit.jsonl` for unusual events.
6. Keep imported bundles quarantined until you review their contents locally.
