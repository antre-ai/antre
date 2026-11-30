# Push Notifications

Antre notifies you when an agent answers while you are away from the chat.
This page covers how notifications reach each kind of device, how they stay
private, how to run your own push relay, and the contract a native app must
implement.

For the browser and PWA side (enabling notifications, Safari requirements,
the service worker), see [Mobile PWA](mobile-pwa.md).

## Transports

| Device | Transport | Sent by |
|--------|-----------|---------|
| Browser, installed PWA, desktop shell | Web Push (RFC 8030) | the daemon, directly |
| iOS app | APNS | the push relay |
| Android app with Google Play services | FCM | the push relay |
| Android app without Google (GrapheneOS, /e/OS…) | UnifiedPush (ntfy, NextPush…) | the daemon directly, or the relay |

Only Apple and Google hold the credentials for APNS and FCM, and those
credentials belong to whoever publishes the app. A self-hosted daemon cannot
own them, so it hands APNS and FCM pushes to a relay run by the app
publisher: **Antre Courier** (`apps/courier`). Web Push and UnifiedPush need
no publisher credentials, so the daemon delivers them itself.

```mermaid
flowchart LR
    D[Antre daemon] -- Web Push --> B[Browsers, PWA, desktop]
    D -- Web Push, VAPID --> U[UnifiedPush distributor]
    D -- HTTPS, daemon token --> C[Antre Courier relay]
    C -- HTTP/2, .p8 key --> A[APNS]
    C -- FCM HTTP v1 --> G[FCM]
    C -- Web Push --> U
    A --> I[iOS app]
    G --> N[Android app]
    U --> N
```

## One device model

Every native device registers one record:

```json
{
  "id": "pixel-8-6f1c",
  "label": "Pixel 8",
  "platform": "android",
  "keys": {
    "p256dh": "BOr6…(65-byte P-256 public key, base64url)",
    "auth": "q3V…(16-byte secret, base64url)"
  },
  "transports": [
    { "kind": "fcm", "token": "e1x…" },
    { "kind": "unified_push", "endpoint": "https://ntfy.example.org/upAbC?up=1", "route": "direct" }
  ]
}
```

- `keys` is the device's Web Push key pair. The private key never leaves the
  device. The same keys serve every transport.
- `transports` is the **fallback order**: the daemon tries the first one and
  moves to the next when it fails. One entry per kind, at most four.
- Registering again with the same `id` replaces the record. That is how a
  device rotates a token or changes its fallback order.

Transport kinds:

| `kind` | Fields | Notes |
|--------|--------|-------|
| `web_push` | `endpoint` | Sent by the daemon with its VAPID key |
| `unified_push` | `endpoint`, `route` (`direct` default, or `relay`) | `direct`: the daemon posts with its VAPID key. `relay`: the relay posts, without VAPID, and the distributor never sees the daemon's address |
| `apns` | `token` (hex), `environment` (`production` default, or `sandbox`) | Through the relay |
| `fcm` | `token` | Through the relay |

Browser subscriptions made by the web UI (`/api/push/subscribe`) keep their
own list; they behave like a device with a single `web_push` transport.

### Fallback rules

For each notification and each device, in `transports` order:

1. **Delivered**: stop.
2. **Gone** (APNS `410`/`BadDeviceToken`, FCM `UNREGISTERED`/`404`, Web Push
   `404`/`410`): drop that transport from the device and try the next. A
   device left with no transport is removed.
3. **Failed** (relay unreachable, platform overloaded, relay not configured,
   rate limited, timeout): try the next transport, keep this one.

Every attempt is bounded by the send timeout, every device by the fanout
timeout, so a slow platform never blocks the chat.

Devices that report they are showing the conversation (presence, below) are
skipped, as browsers are.

## End-to-end encryption

The payload is encrypted for the device with the **Web Push message
encryption** scheme ([RFC 8291](https://www.rfc-editor.org/rfc/rfc8291),
content coding `aes128gcm` from [RFC 8188](https://www.rfc-editor.org/rfc/rfc8188)),
whatever the transport:

1. The daemon generates an ephemeral P-256 key pair for each push.
2. ECDH between the ephemeral key and the device's `p256dh` gives a shared
   secret, mixed with the device's `auth` secret through HKDF-SHA-256.
3. The plaintext JSON is padded and encrypted with AES-128-GCM. The ephemeral
   public key and the salt travel in the `aes128gcm` header.

For Web Push and UnifiedPush the result is the HTTP body, as in any browser.
For relayed pushes the same bytes travel base64url-encoded inside the relay
request, then inside the APNS or FCM payload. The relay, Apple and Google see:

- the device token or endpoint (needed to route),
- an opaque ciphertext of a few kilobytes,
- the TTL and urgency,
- a collapse id: `HMAC-SHA-256(auth, "antre-push-collapse-v1\0" ‖ session key)`
  truncated to 32 base64url characters. Pushes about one chat on one device
  replace each other while it is offline, but nobody outside can link the
  same chat across two devices or learn the session key.

They never see the title, the text, the session or the daemon's address
(except the relay, which sees the daemon's IP).

Relayed plaintext is capped at 2 400 bytes so the ciphertext fits APNS and
FCM's 4 KiB limit. Longer previews are shortened (body first, then title)
before encryption.

### Decrypted payload

```json
{
  "title": "Antre",
  "body": "Your build finished: 3 tests failed",
  "url": "/chats/main",
  "sessionKey": "main",
  "order": 42,
  "notificationId": "4f1d…",
  "timestamp": "2026-11-28T09:12:44Z"
}
```

`url`, `sessionKey` and `order` may be absent. `notificationId` lets a client
drop a redelivered push it already showed; `order` lets it drop a push older
than one it already showed for the same session.

## Push relay (Antre Courier)

### What it does

- `POST /v1/daemons` issues a **daemon token**. There are no accounts and
  nothing is stored: the token is `v1.<daemon_id>.<key_tag>.<mac>`, an
  HMAC-SHA-256 under the relay secret that the relay verifies on its own.
- `POST /v1/push` with `Authorization: Bearer <token>` delivers one encrypted
  push to APNS, FCM or a UnifiedPush endpoint and answers right away. Nothing
  is queued or kept.
- `GET /health` for monitoring.

Request and error shapes are defined once in the `antre-push-protocol`
crate and shared by the daemon and the relay.

| Error `code` | HTTP | Daemon reaction |
|--------------|------|-----------------|
| `unauthorized` | 401 | register again, retry once |
| `target_gone` | 410 | drop the transport |
| `rate_limited` | 429 | next transport (`Retry-After` set) |
| `transport_unavailable` | 501 | next transport (the relay does not serve it) |
| `upstream_unavailable` | 502 | next transport |
| `upstream_rejected` | 422 | next transport |
| `invalid_request` | 400 | next transport |

### Abuse limits

- Registration: open by default, limited per client IP (10 per hour). An
  operator can require a **registration key** instead; removing a key from
  the list revokes every daemon registered with it.
- Pushes: limited per daemon (120 per minute) and per IP (600 per minute).
- Individual daemons can be revoked by id; rotating the relay secret revokes
  all of them.
- UnifiedPush endpoints resolving to loopback, private, link-local or CGNAT
  addresses are refused and redirects are not followed, so the relay cannot
  be used to reach internal networks.
- Request bodies are capped at 8 KiB.

### Logs

The relay logs its configuration at startup and, at debug level, the
transport and outcome of each push. It never logs device tokens, endpoints,
ciphertext, daemon tokens or client addresses.

### Pointing a daemon at a relay

```toml
[push.relay]
url = "https://push.example.org"
# registration_key = "..."   # only if the relay requires one
```

Without `url`, APNS, FCM and relayed UnifiedPush transports fail and devices
fall back to their direct transports. The daemon registers on the first
relayed push and keeps the token in `push.json`.

### Running your own relay

Self-hosters can run Courier themselves, for example to serve their own build
of the app (their own APNS key and Firebase project) or only UnifiedPush.
Deployment files live in `apps/courier/deploy/` (Docker Compose, or Ansible
with Caddy for TLS). See `apps/courier/README.md` for every option.

```bash
antre-courier \
  --token-secret-file /etc/antre-courier/token-secret \
  --apns-key-path /etc/antre-courier/AuthKey_ABC123.p8 \
  --apns-key-id ABC123 --apns-team-id TEAM123 --apns-topic ai.antre.mobile \
  --fcm-service-account-path /etc/antre-courier/fcm.json \
  --trust-forwarded-for
```

## Daemon API

| Endpoint | Method | Scope | Description |
|----------|--------|-------|-------------|
| `/api/push/devices` | GET | `operator.admin` | List registered devices (with tokens) |
| `/api/push/devices/{id}` | PUT | `operator.write` | Register or replace a device |
| `/api/push/devices/{id}` | DELETE | `operator.write` | Unregister a device |
| `/api/push/devices/{id}/presence` | POST | `operator.write` | Report what the device is showing |
| `/api/push/vapid-key` | GET | `operator.read` | Daemon VAPID public key (for direct UnifiedPush) |
| `/api/push/test` | POST | `operator.write` | Send a test push to every browser and device |

`PUT` answers `200` with the stored device, `400` for an invalid registration
(the message says which field), `429` past 100 devices. The `id` in the path
must match the body.

Presence body:

```json
{ "client_id": "main-window", "sequence": 17, "session_key": "main", "visible": true }
```

`sequence` must grow for each `client_id`; an older report answers `409`.
Presence expires after two minutes without a report.

## Client contract (native apps)

This is what a native app must do. The daemon and relay sides are
implemented and tested; the Antre iOS app implements the client side (see
[Mobile App](mobile-app.md)).

### 1. Create the device keys once

- Generate a P-256 key pair and a 16-byte random `auth` secret.
- Store the private key and `auth` in the platform keystore (iOS Keychain
  with an access group shared with the Notification Service Extension;
  Android Keystore or EncryptedSharedPreferences).
- Generate a random device `id` (`[A-Za-z0-9_-]`, max 64) and keep it.

### 2. Collect transports and register

- **iOS**: request notification permission, get the APNS token, register
  `{ "kind": "apns", "token": "<hex>", "environment": "production" }`
  (`sandbox` for development builds).
- **Android with Play services**: get the FCM token and register
  `{ "kind": "fcm", "token": "…" }`.
- **Android with a UnifiedPush distributor**: register with the distributor
  using the daemon's VAPID key from `/api/push/vapid-key`, then add
  `{ "kind": "unified_push", "endpoint": "…" }`. Use `"route": "relay"` only
  if you want the relay to post instead of the daemon.
- `PUT /api/push/devices/{id}` with the full record, transports in the order
  the user prefers. Register again whenever a token or endpoint changes, the
  user changes the order, or the app starts (cheap and idempotent).

### 3. Receive and decrypt

- **APNS**: pushes arrive as alerts with `mutable-content: 1`, a placeholder
  body and the ciphertext in the `p` key. A **Notification Service
  Extension** must decrypt `p`, set title and body from the payload, and set
  `threadIdentifier` to `sessionKey`. If decryption fails or times out, iOS
  shows the placeholder.
- **FCM**: data-only messages with the ciphertext in `data.p`. The app's
  `FirebaseMessagingService.onMessageReceived` decrypts and posts the
  notification itself.
- **UnifiedPush**: the distributor hands over the raw `aes128gcm` bytes
  (direct or relayed, the format is the same).
- Decrypt with RFC 8291 using the stored private key and `auth`. Any Web
  Push decryption library works (for example `ece` in Rust).
- Drop the push if `notificationId` was already shown, or if `order` is lower
  than the last one shown for that `sessionKey`.
- Opening the notification navigates to `url`.

### 4. Report presence and unregister

- While a conversation is on screen, post presence every minute and on every
  change; post `visible: false` when the app goes to the background.
- On sign-out, `DELETE /api/push/devices/{id}` and delete the keys.

## Storage

`push.json` in the data directory (mode `0600`) holds the VAPID keys, browser
subscriptions, native devices and the relay token. Relay tokens and device
tokens are secrets: anyone holding both could push to the device, although
only ciphertext the device cannot decrypt.

## Accepted limits

- The relay sees which daemon (by IP and daemon id) pushes to which device
  token, and when. It cannot read content.
- A daemon token lets its holder send pushes to any token of the app. The
  device drops anything it cannot decrypt, and rate limits cap the battery
  cost, but the push still wakes the device.
- Apple shows the placeholder text when the extension cannot decrypt in time
  (a few seconds, low memory).
- Relayed UnifiedPush carries no VAPID signature: distributors that require
  one need `route: "direct"`.
