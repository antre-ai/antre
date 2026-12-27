# Trusted Network Mode

Trusted network mode gives sandbox containers filtered internet access
through a local HTTP proxy, so LLM-generated code can reach approved
domains (package registries, APIs) while everything else is blocked.

## Why

A sandbox without any network (`network = "blocked"`) is the safest option but
breaks any task that needs to install packages, fetch data, or call an API.

A sandbox with an open network (`network = "bypass"`) defeats much of the
sandbox's purpose: a malicious command could exfiltrate data or download
additional payloads.

Trusted network mode, the default, sits between these extremes. It routes
outbound HTTP traffic through a proxy that records every request and, once
`trusted_domains` is filled, only allows connections to the domains you list.

```admonish warning title="An empty list allows every domain"
`trusted_domains` is empty by default, and an empty list filters nothing: every
domain is allowed, and only recorded. List the domains you trust to block the
others.
```

```
┌──────────────┐      CONNECT        ┌────────────┐       ┌──────────────┐
│   Sandbox    │ ──────────────────▶  │   Proxy    │ ────▶ │  github.com  │ ✓
│  Container   │                      │ :<port>    │       └──────────────┘
│              │      CONNECT         │            │       ┌──────────────┐
│  HTTP_PROXY  │ ──────────────────▶  │  Domain    │ ──✗─▶ │  evil.com    │ ✗
│  = proxy:<port>                     │  Filter    │       └──────────────┘
└──────────────┘                      └────────────┘
```

## Configuration

List the domains you trust in `antre.toml`:

```toml
[tools.exec.sandbox]
network = "trusted"
trusted_domains = [
  # Package registries
  "registry.npmjs.org",
  "pypi.org",
  "files.pythonhosted.org",
  "crates.io",
  "static.crates.io",

  # Git hosting
  "github.com",
  "gitlab.com",

  # Common APIs
  "api.openai.com",
  "httpbin.org",
]
```

### Network policies

| Policy | Behavior | Use case |
|--------|----------|----------|
| *(not set)* | `trusted`, or `blocked` with the legacy `no_network = true` | Default |
| `blocked` | No network at all | Maximum isolation |
| `trusted` | Through the proxy: recorded, and filtered by `trusted_domains` when it is not empty | Development tasks |
| `bypass` | Unrestricted network, not logged | Fully trusted workloads |

```admonish warning title="bypass mode"
`network = "bypass"` disables all network filtering and auditing. A value that
is not in this table, such as `"open"`, counts as not set. Only use this when you
fully trust the LLM output or are running on a throw-away machine.
```

### Per-session network

The policy above is the default of every session. A session can choose its
own in the composer, in the panel of **Sandbox · …**: **Off** (`blocked`),
**Your list** (`trusted`) or **Open** (`bypass`). Through the API:

```json
{ "key": "main", "sandboxNetwork": "blocked" }
```

`null` follows the server setting again; `sessions.list` carries
`sandboxNetwork`, `null` when the session has none.

- A container's network is fixed when it starts, so changing it removes the
  session's container: the next command starts a new one with the new
  network. A command still running in the old container stops.
- **Your list** needs the proxy, which runs when `network = "trusted"` or
  when `trusted_domains` is not empty. Without either, the choice is offered
  but greyed out.
- The session's network applies to Docker, Podman and Apple Container
  sandboxes. OS sandboxes, WASM and remote backends keep the server policy.
- It governs the sandbox only. Antre's own web tools (`web_fetch`, search)
  follow the server policy.

### Domain patterns

The `trusted_domains` list supports three pattern types:

| Pattern | Example | Matches |
|---------|---------|---------|
| Exact | `github.com` | Only `github.com` |
| Wildcard subdomain | `*.npmjs.org` | `npmjs.org`, `registry.npmjs.org`, `www.npmjs.org`, etc. |
| Full wildcard | `*` | Everything (like `bypass`, but still logged) |

## How the proxy works

When `network = "trusted"`, the gateway starts an HTTP CONNECT proxy at
startup. Its port is ephemeral by default (picked when the gateway starts,
so several gateways can run on one machine); set
`[tools.exec.sandbox] proxy_port = 18791` to pin it. Sandbox containers are
configured to route traffic through this proxy via `HTTP_PROXY` /
`HTTPS_PROXY` environment variables, using the port actually bound.

For each connection the proxy:

1. Extracts the target domain from the `CONNECT` request (or `Host` header
   for plain HTTP).
2. Checks the domain against the allowlist in `DomainApprovalManager`.
3. If **allowed** — opens a TCP tunnel to the target and relays data
   bidirectionally.
4. If the domain is **not on the list** — holds the request for 30 seconds,
   then returns `403 Forbidden` and logs a `timeout`. The wait is for an
   approval, which no page or command can give yet: add the domain to
   `trusted_domains` and restart.

Both allowed and refused requests are recorded in the network audit log.

## Network Audit

Every proxied request is logged to an in-memory ring buffer (2048 entries)
and persisted to `~/.antre/network-audit.jsonl`. The audit log is
accessible from:

- **Settings › Network audit**
- **RPC methods**: `network.audit.list`, `network.audit.tail`,
  `network.audit.stats`
- **WebSocket events**: `network.audit.entry` streams entries in real time

### Audit entry fields

| Field | Description |
|-------|-------------|
| `timestamp` | ISO 8601 timestamp (RFC 3339) |
| `session` | Address of the client that asked |
| `domain` | Target domain name |
| `port` | Target port number |
| `protocol` | `http_connect` (a tunnel: HTTPS, WebSocket) or `http_forward` (plain HTTP) |
| `action` | `allowed`, `denied`, `approved_by_user` or `timeout` |
| `approval_source` | Why it was allowed: `config`, `session` or `user_prompt`. Absent when refused |
| `method`, `url`, `status` | Of a plain HTTP request, when known |
| `bytes_sent`, `bytes_received` | Bytes sent to and received from the target |
| `duration_ms` | Duration in milliseconds |
| `error` | Why the request failed, if it did |

### Filtering the audit log

The web UI provides real-time filtering by:

- **Domain** — free-text search across domain names
- **Protocol** — HTTPS tunnels or plain HTTP
- **Action** — allowed, denied, approved by you, or timed out

`network.audit.list` accepts the same filters, and `search`, which also looks in
the URL, the method and the session. `network.audit.tail` only takes `limit`:

```json
{
  "method": "network.audit.list",
  "params": {
    "domain": "github",
    "protocol": "http_connect",
    "action": "timeout",
    "limit": 100
  }
}
```

### Audit stats

`network.audit.stats` returns aggregate counts. `denied` includes the requests
that timed out, and `by_domain` holds the 20 busiest domains:

```json
{
  "total": 847,
  "allowed": 812,
  "denied": 35,
  "by_domain": [
    ["registry.npmjs.org", 423],
    ["github.com", 312]
  ]
}
```

## Recommended domain lists

### Node.js / npm

```toml
trusted_domains = [
  "registry.npmjs.org",
  "*.npmjs.org",
]
```

### Python / pip

```toml
trusted_domains = [
  "pypi.org",
  "files.pythonhosted.org",
]
```

### Rust / cargo

```toml
trusted_domains = [
  "crates.io",
  "static.crates.io",
  "index.crates.io",
]
```

### Git operations

```toml
trusted_domains = [
  "github.com",
  "gitlab.com",
  "bitbucket.org",
]
```

```admonish tip title="Start narrow, widen as needed"
Begin with only the registries your project uses. The audit log will show
refused domains — add them to the allowlist only if they are legitimate.
```

## Relationship to other settings

- `no_network = true` (legacy) is equivalent to `network = "blocked"`.
  When `network` is set, it takes precedence over `no_network`.
- `mode = "off"` disables sandboxing entirely — network policy has no
  effect because commands run directly on the host.
- Resource limits (`memory_limit`, `cpu_quota`, `pids_max`) apply
  independently of the network policy.

## Troubleshooting

**Proxy not starting**: Check the gateway startup log for
`trusted-network proxy started` (it shows the `proxy_url` with the bound
port). If missing, verify that `antre.toml` sets neither `no_network = true` nor
another `network` than `"trusted"`. If
the log says the proxy could not bind, a pinned `proxy_port` is already in
use (another gateway?); sandboxed HTTP access then fails closed.

**Connections timing out**: A domain that is not in `trusted_domains` is only
refused after 30 seconds; the audit log shows it as `timeout`. Some tools also don't respect `HTTP_PROXY`. Verify
the tool uses the proxy by checking the audit log — if no entries appear
for the domain, the tool is bypassing the proxy.

**Too many refused entries**: Review the audit log to identify legitimate
domains being blocked, then add them to `trusted_domains`.
