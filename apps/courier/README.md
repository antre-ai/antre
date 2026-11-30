# Antre Courier

Push relay between Antre daemons and the platforms that need publisher
credentials: APNS (iOS) and FCM (Android). It can also post to UnifiedPush
endpoints on a daemon's behalf.

- Payloads are end-to-end encrypted by the daemon for each device (Web Push
  encryption, RFC 8291). Courier, Apple and Google only see a token and an
  opaque blob.
- No accounts and no storage: daemons get a stateless signed token, pushes
  are forwarded and forgotten.
- No identifying logs: no device token, endpoint, ciphertext, daemon token or
  client address is ever logged.

Architecture, encryption scheme and the client contract:
[docs/src/push-notifications.md](../../docs/src/push-notifications.md).

## Running

```bash
head -c 48 /dev/urandom | base64 > token-secret

antre-courier \
  --token-secret-file token-secret \
  --apns-key-path AuthKey_ABC123DEFG.p8 \
  --apns-key-id ABC123DEFG --apns-team-id TEAM123456 --apns-topic ai.antre.mobile \
  --fcm-service-account-path fcm-service-account.json
```

With only `--token-secret-file`, Courier serves UnifiedPush and nothing else.
Every flag can also be set through the environment variable shown below.

### Options

| Flag | Environment | Default | Description |
|------|-------------|---------|-------------|
| `--bind` | `COURIER_BIND` | `0.0.0.0` | Address to bind |
| `--port` | `COURIER_PORT` | `8090` | Port |
| `--token-secret-file` | `COURIER_TOKEN_SECRET_FILE` | *(required)* | Secret (32+ bytes) daemon tokens are signed with. Replacing it revokes every token |
| `--registration-keys-file` | `COURIER_REGISTRATION_KEYS_FILE` | open registration | One key per line; only daemons presenting one can register. Removing a key revokes its daemons |
| `--revoked-daemons-file` | `COURIER_REVOKED_DAEMONS_FILE` | — | One daemon id per line |
| `--trust-forwarded-for` | `COURIER_TRUST_FORWARDED_FOR` | off | Use the last `X-Forwarded-For` entry as client address (behind Caddy or nginx only) |
| `--registrations-per-hour-per-ip` | `COURIER_REGISTRATIONS_PER_HOUR_PER_IP` | `10` | |
| `--pushes-per-minute-per-daemon` | `COURIER_PUSHES_PER_MINUTE_PER_DAEMON` | `120` | |
| `--pushes-per-minute-per-ip` | `COURIER_PUSHES_PER_MINUTE_PER_IP` | `600` | |
| `--apns-key-path` | `COURIER_APNS_KEY_PATH` | APNS off | `.p8` key from App Store Connect |
| `--apns-key-id` | `COURIER_APNS_KEY_ID` | — | Required with the key |
| `--apns-team-id` | `COURIER_APNS_TEAM_ID` | — | Required with the key |
| `--apns-topic` | `COURIER_APNS_TOPIC` | — | iOS bundle identifier, required with the key |
| `--apns-alert-text` | `COURIER_APNS_ALERT_TEXT` | `New message` | Placeholder iOS shows if the app cannot decrypt in time |
| `--fcm-service-account-path` | `COURIER_FCM_SERVICE_ACCOUNT_PATH` | FCM off | Google service account JSON |
| `--disable-unified-push` | `COURIER_DISABLE_UNIFIED_PUSH` | off | Refuse UnifiedPush targets |

### APNS key

1. App Store Connect → **Users and Access → Integrations → Keys**.
2. Create a key with **Apple Push Notifications service (APNs)** enabled.
3. Download the `.p8` (only once) and note the **Key ID** and **Team ID**.

Both production and sandbox tokens are served; the daemon says which one a
device uses.

### FCM service account

The Firebase project must contain the Android app `ai.antre.mobile`; the
full setup is in `docs/src/mobile-app.md` ("Push on Android").

1. Firebase console → **Project settings → Service accounts**.
2. **Generate new private key**, keep the JSON file.
3. The account needs the *Firebase Cloud Messaging API Admin* role.

## API

Wire types live in the `antre-push-protocol` crate.

### `POST /v1/daemons`

```json
{ "registration_key": "only-if-required" }
```

`201` → `{ "daemon_id": "…", "token": "v1.…" }`. Errors: `403 forbidden`,
`429 rate_limited`.

### `POST /v1/push`

`Authorization: Bearer <token>`

```json
{
  "target": { "kind": "apns", "token": "<hex>", "environment": "production" },
  "ciphertext": "<aes128gcm body, base64url>",
  "ttl_secs": 21600,
  "urgency": "high",
  "collapse_id": "<opaque>"
}
```

`target` is one of `{ "kind": "apns", "token", "environment" }`,
`{ "kind": "fcm", "token" }`, `{ "kind": "unified_push", "endpoint" }`.

`200` → `{ "status": "sent" }`. Errors carry
`{ "code": "...", "message": "...", "retry_after_secs": n }`:
`unauthorized` (401), `invalid_request` (400), `rate_limited` (429),
`target_gone` (410), `transport_unavailable` (501), `upstream_rejected` (422),
`upstream_unavailable` (502).

### `GET /health`

`200 OK`.

## Deployment

- `deploy/docker/`: Dockerfile and a Compose file with Caddy for TLS.
- `deploy/` (Ansible): systemd service with hardening, secret generated on the
  server, Caddy without access logs. Edit `group_vars/courier.yml` and the
  inventory, cross-compile, then `ansible-playbook playbook.yml`.
