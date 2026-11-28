# Device Pairing

Sign a phone, the desktop shell or another browser in without typing your
password on it. A device that is already signed in vouches for the new one
with a short code, in either direction:

- **Connect a device**: the signed-in device shows a code and a QR code. The
  new device scans the QR code, or opens the sign-in page, chooses
  **Connect this device without a password** and types the code.
- **Approve a device**: the new device shows its own code and QR code. The
  signed-in device scans it (the QR code opens Settings → Devices with the
  code filled in) or types the code, checks the device's name and address,
  and approves.

Either way the new device gets an ordinary browser session, named after the
device. **Settings → Devices** lists every signed-in session and signs any of
them out.

Pairing needs a password or a passkey to be set: before that, sign-in is not
required and there is nothing to pair.

## Connect a device (the signed-in device shows the code)

```mermaid
sequenceDiagram
    participant Old as Signed-in device
    participant D as Daemon
    participant New as New device
    Old->>D: POST /api/auth/pairing/offers {base_url}
    D-->>Old: code ABCD-EF12, QR code of /login?pair=ABCD-EF12
    New->>D: POST /api/auth/pairing/redeem {code, device_name, device_kind}
    D-->>New: redeem_path (single-use ticket)
    New->>D: GET redeem_path
    D-->>New: session cookie, redirect to /
    Old->>D: GET /api/auth/pairing/offers/{id}
    D-->>Old: used by "Pixel 9"
```

## Approve a device (the new device shows the code)

```mermaid
sequenceDiagram
    participant New as New device
    participant D as Daemon
    participant Old as Signed-in device
    New->>D: POST /api/auth/pairing/requests {device_name, device_kind, base_url}
    D-->>New: code, poll_token, QR code of /settings/devices?approve=code
    loop every 2 s
        New->>D: POST /api/auth/pairing/requests/poll {poll_token}
    end
    Old->>D: POST /api/auth/pairing/requests/inspect {code}
    D-->>Old: name, kind, address, age
    Old->>D: POST /api/auth/pairing/requests/approve {code}
    New->>D: POST /api/auth/pairing/requests/poll
    D-->>New: approved, redeem_path
    New->>D: GET redeem_path
    D-->>New: session cookie, redirect to /
```

## Codes and limits

| Rule | Value |
|------|-------|
| Code format | 8 characters, Crockford base32 (no I, L, O, U), shown as `XXXX-XXXX`; case, dashes and spaces are ignored when typed |
| Lifetime of a code shown by a signed-in device | 3 minutes |
| Lifetime of a code shown by a new device | 5 minutes |
| Uses | One. A used, cancelled or expired code is refused |
| Wrong codes | Count against the login rate limit of the address (same lockout as wrong passwords) |
| Wrong codes from all addresses together | After 20 while codes are pending, every pending code shown by signed-in devices is cancelled |
| Codes waiting for approval | At most 3 per address and 32 in all |
| Session ticket after a successful pairing | Single use, 60 seconds |

Codes live in memory: restarting the daemon cancels the ones in flight.

Creating a code to show, checking, approving and denying need a full
session or an API key with `operator.admin`. Redeeming a code, asking for
approval and polling need nothing: the code or the 256-bit poll token is the
credential. Every step is written to the auth audit log
(`pairing_offer_created`, `pairing_code_redeemed`, `pairing_code_rejected`,
`pairing_codes_cancelled`, `pairing_request_created`,
`pairing_request_approved`, `pairing_request_denied`, `session_revoked`).

## Remote URLs and reverse proxies

The QR code points at the address the page was loaded from
(`window.location.origin`, sent as `base_url`), so it works through a
reverse proxy, Tailscale Serve or a public domain as long as the new device
can reach that address. Client addresses for rate limits come from the proxy
headers when `behind_proxy` is set, as for password sign-in.

## Signed-in devices

**Settings → Devices** lists the active browser sessions with their name,
kind (desktop, mobile, browser), when they signed in and when they last
connected. Sessions from a password or passkey sign-in show as "Browser
session". **Sign out** deletes the session and closes its open WebSocket
connections at once; signing out the current device returns it to the
sign-in page.

At most 20 sessions are kept. When a new one would exceed that, unnamed
sessions go first, oldest first, so paired devices are not pushed out by
repeated browser sign-ins. Sessions last 30 days, then the device pairs again.

| Operation | Endpoint | Auth required |
|-----------|----------|---------------|
| Show a code | `POST /api/auth/pairing/offers` | Session or `operator.admin` key |
| Check a shown code | `GET /api/auth/pairing/offers/{id}` | Session or `operator.admin` key |
| Cancel a shown code | `DELETE /api/auth/pairing/offers/{id}` | Session or `operator.admin` key |
| Redeem a code | `POST /api/auth/pairing/redeem` | No (the code) |
| Ask for approval | `POST /api/auth/pairing/requests` | No |
| Wait for approval | `POST /api/auth/pairing/requests/poll` | No (the poll token) |
| Check a request | `POST /api/auth/pairing/requests/inspect` | Session or `operator.admin` key |
| Approve / deny | `POST /api/auth/pairing/requests/{approve,deny}` | Session or `operator.admin` key |
| List sessions | `GET /api/auth/devices` | Session or `operator.admin` key |
| Sign a session out | `DELETE /api/auth/devices/{id}` | Session or `operator.admin` key |

## Desktop shell

`antre-shell --remote https://host:port` opens the daemon's sign-in page
with the pairing panel open and the session named "Antre desktop on
macOS" (or Linux, Windows). An API key with `operator.admin` in
`ANTRE_API_KEY` skips pairing; keep that for unattended clients (see
[Authentication](authentication.md#session-from-an-api-key-webview-clients)).

## Accepted limits

- Approving a device gives it full access, like a password sign-in. Approve
  only a device you are holding: someone could ask a user to approve a code
  shown on their own machine.
- A paired session lasts 30 days and is not extended by use.
- Unlocking the encryption vault after a restart still needs the password
  (see [Encryption at Rest](authentication.md#encryption-at-rest)).
