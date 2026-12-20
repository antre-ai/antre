# GraphQL API

Antre exposes a GraphQL API that mirrors gateway RPC methods with typed query
and mutation responses where the data shape is known.

## Availability

GraphQL is compile-time feature gated:

- Gateway feature: `graphql`
- CLI feature: `graphql` (enabled in default feature set)

If Antre is built without this feature, `/graphql` is not registered.

When built with the feature, GraphQL is runtime-toggleable:

- Config: `[graphql] enabled = true|false`
- UI: `Settings › GraphQL` toggle

Changes apply immediately, without restart.

## Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/graphql` | GraphiQL playground and WebSocket subscriptions |
| `POST` | `/graphql` | Queries and mutations |

WebSocket subprotocols accepted:

- `graphql-transport-ws`
- `graphql-ws`

## Authentication and Security

GraphQL is protected by the same auth decisions used elsewhere in the gateway.
It is not on the public path allowlist.

In `web-ui` builds the global `auth_gate` middleware checks it first. In every
build the GraphQL handlers check the caller again before they run anything.

When GraphQL is runtime-disabled, `/graphql` returns `503`
(`{"error":"graphql server is disabled"}`).

Supported auth methods:

- Valid session cookie (`antre_session`)
- `Authorization: Bearer <api_key>`

```admonish warning
Do not expose Antre to untrusted networks with authentication disabled.
```

### Scopes of an API key

An API key can only run the operations its [scopes](authentication.md#api-key-scopes)
allow, over HTTP and over WebSocket. Password, passkey and local sessions have
full access.

Each field needs the same scope as the RPC method it stands for:

| Scope | Examples |
|-------|----------|
| `operator.read` | `status`, `chat.history`, `sessions.list`, `cron.list`, subscriptions |
| `operator.write` | `chat.send`, `cron.add`, `providers.saveKey`, `channels.update`, and every read |
| `operator.approvals` | `execApprovals.request`, `execApprovals.resolve`, `approvalEvent` |
| `operator.pairing` | `node.pairRequests`, `node.pairApprove`, `device.tokenRevoke` |
| `operator.admin` | Everything, and alone: `config.*`, `sessions.resolve`, `sessions.patch`, `sessions.reset`, `sessions.delete`, `sessions.compact`, `chat.inject`, `channels.logout`, `skills.detail`, `skills.update`, `models.enable`, `models.disable`, `execApprovals.get`, `node.invoke` |

A refused field never runs. The answer names the missing scope, and keeps the
status `200` as GraphQL does for the errors of a field:

```json
{
  "data": null,
  "errors": [
    {
      "message": "missing scope: operator.write",
      "path": ["chat", "send"],
      "extensions": { "code": "UNAUTHORIZED" }
    }
  ]
}
```

The other fields of the same document still run if the key allows them.
A subscription that is refused ends with this error. `allEvents` leaves out the
events the key may not see, such as approval requests without
`operator.approvals`. A key without any scope gets `403` for every request.

The schema itself is public: introspection works with any key that has a scope.

When you add a field to the schema, declare its RPC method in
`crates/graphql/src/operations.rs`. A field that is not declared is refused for
everyone, and a test fails.

## Schema Layout

The schema is organized by namespaces that map to gateway method groups.

Top-level query fields include:

- `health`
- `status`
- `system`, `node`, `chat`, `sessions`, `channels`
- `config`, `cron`, `heartbeat`, `logs`
- `tts`, `stt`, `voice`
- `skills`, `models`, `providers`, `mcp`
- `usage`, `execApprovals`, `projects`, `memory`, `hooks`, `agents`
- `device`

Top-level mutation fields follow the same namespace pattern (for example:
`chat.send`, `config.set`, `cron.add`, `providers.oauthStart`, `mcp.reauth`).

Subscriptions include:

- `chatEvent`
- `sessionChanged`
- `cronNotification`
- `channelEvent`
- `nodeEvent`
- `tick`
- `logEntry`
- `mcpStatusChanged`
- `approvalEvent`
- `configChanged`
- `presenceChanged`
- `metricsUpdate`
- `updateAvailable`
- `voiceConfigChanged`
- `skillsInstallProgress`
- `allEvents`

## Typed Data and `Json` Scalar

Most GraphQL return types are concrete structs. The custom `Json` scalar is
still used where runtime shape is intentionally dynamic (for example: arbitrary
config values, context payloads, or pass-through node payloads).

## Examples

### Query (health)

```bash
curl -sS http://localhost:13131/graphql \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer mk_your_api_key' \
  -d '{"query":"{ health { ok connections } }"}'
```

### Query with namespace fields

```graphql
query {
  status {
    hostname
    version
    connections
  }
  cron {
    list {
      id
      name
      enabled
    }
  }
}
```

### Mutation

```graphql
mutation {
  chat {
    send(message: "Hello from GraphQL", sessionKey: "main") {
      ok
      sessionKey
    }
  }
}
```

Removing a channel answers what is left to do by hand. The codes are those of
[Removing a Channel](channels.md#removing-a-channel):

```graphql
mutation {
  channels {
    remove(accountId: "main", type: "whatsapp") {
      removed
      warnings {
        code
        message
      }
    }
  }
}
```

### Subscription (`graphql-transport-ws`)

1. Connect to `ws://localhost:13131/graphql` with subprotocol
   `graphql-transport-ws`.
2. Send:

```json
{ "type": "connection_init" }
```

3. Start a subscription:

```json
{
  "id": "1",
  "type": "subscribe",
  "payload": {
    "query": "subscription { tick { ts connections } }"
  }
}
```

## GraphiQL in the Web UI

When the binary includes GraphQL, the settings include a **GraphQL** page.
At its top you can turn GraphQL on or off immediately; when
it is on, the page embeds GraphiQL at `/graphql`. On a phone it shows the two
addresses and a button that opens GraphiQL in its own tab.
