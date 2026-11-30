# Mobile App (preview)

The Antre mobile app is the Tauri shell (`apps/tauri`) built for iOS and
Android. It is a thin client: no agent runs on the phone. It connects to
your Antre daemon, signs in by [device pairing](device-pairing.md) and shows
the daemon's web UI, with native push notifications.

Status: the iOS and Android apps build and run in the simulator and the
emulator, and pair with a daemon. They are not published, and Android has no
push yet (see [Android](#android)). Until then the [PWA](mobile-pwa.md) is
the supported way to use Antre on a phone.

## First launch

1. The app asks for the server address (`https://` is assumed). It checks
   that the address answers before going on. Plain `http://` is only
   accepted for a daemon on the phone itself or the simulator's host.
2. The app opens the daemon's pairing page, with the session named
   "Antre on iPhone" (or "Antre on Android"):
   - type the code shown by **Settings → Devices → Connect a device** on a
     device that is already signed in, or scan its QR code with the camera;
   - or choose **Show a code** and approve the code from a signed-in device.
3. The app shows the daemon's web UI. No password is typed on the phone.

The session is listed in **Settings → Devices** on any signed-in device,
where it can be signed out.

```mermaid
sequenceDiagram
    participant App as Antre app
    participant D as Daemon
    participant Old as Signed-in device
    App->>D: GET /health (reachable?)
    App->>D: /login?pair&device_kind=mobile
    Old->>D: Connect a device (or approve the phone's code)
    App->>D: POST /api/auth/pairing/redeem
    D-->>App: session cookie
    App->>App: keep the session in the Keychain
    App->>D: PUT /api/push/devices/{id} (from the daemon page)
```

## Later launches

The app checks that the saved server answers, then opens it. When the
server does not answer, it says so and offers **Try again** and **Change
server**. Once the page is open, the web UI reconnects on its own after a
network change.

The daemon's sign-in page shows a **Change server** link in the app. Changing
or forgetting the server deletes the saved session and the push keys on the
phone. The session itself stays valid on the daemon until it expires or is
signed out from **Settings → Devices**.

## Where things are stored

| What | iOS | Android |
|------|-----|---------|
| Server address | app config directory (`server.json`) | app config directory |
| Device session | web view cookie store, copied to the Keychain and restored from it | web view cookie store |
| Push keys and device id | Keychain, shared with the notification extension | not built yet |

The session cookie is the device's credential. The app never sees a
password and holds no API key. On iOS the Keychain copy is put back when the
web view's store has lost it, so the phone stays paired after its web data
is cleared.

## Push notifications

The app implements the native client side of
[Push Notifications](push-notifications.md#client-contract-native-apps):

1. On first use the app creates a P-256 key pair, a 16-byte auth secret and
   a random device id, and keeps them in the Keychain.
2. Once signed in, it asks for notification permission, gets the APNS token
   and registers the device with the daemon (`PUT /api/push/devices/{id}`,
   transport `apns`, `sandbox` for debug builds). The request is sent from
   the daemon page with its session, so the app needs no credential of its
   own; registering again on each launch keeps the token current.
3. The relay delivers an alert with a placeholder text and the encrypted
   payload. The **notification service extension** decrypts it (RFC 8291,
   CryptoKit) and replaces the title and body, and groups notifications by
   chat. Apple and the relay only see ciphertext.
4. Tapping a notification opens its chat. While a chat is on screen the
   app reports presence, so the daemon does not push about it.

The daemon needs `[push.relay] url` set for APNS (see
[Pointing a daemon at a relay](push-notifications.md#pointing-a-daemon-at-a-relay)).
Without it, the app works but gets no notifications.

Pushes need a signed build: the APNS token, the `aps-environment`
entitlement and the Keychain group shared with the extension all come from
the Apple team that signs the app. An unsigned simulator build runs and
pairs, and reports "no APNS token" instead of registering.

## In the app

- The daemon's pages get no Tauri IPC; only the app's own server page does.
- Pages are marked with the `antre-app` class on `<html>` and expose
  `window.__ANTRE_APP__` (`platform`, `deviceName`), so the web UI can adapt:
  it hides the PWA install banner, names the session after the app when
  pairing starts from the sign-in page, and says in **Settings →
  Notifications** that the app handles notifications.
- Safe areas and the keyboard are handled by the web UI's mobile styles
  (`viewport-fit=cover`), as in the PWA.
- Android's back button goes back in the web view's history before leaving
  the app (Tauri's default).

## Building

```bash
cd apps/tauri
npm ci                                   # pins the Tauri CLI
npm run tauri -- ios dev "iPhone 18 Pro" # simulator, debug
npm run tauri -- ios build               # device build, needs a signing team
```

Requirements: Xcode selected with `xcode-select` (Tauri does not pass
`DEVELOPER_DIR` on to `xcodebuild`), the
Rust targets `aarch64-apple-ios` and `aarch64-apple-ios-sim`, XcodeGen and
CocoaPods (`brew install xcodegen cocoapods`). Signing: set
`bundle.iOS.developmentTeam` or `APPLE_DEVELOPMENT_TEAM`.

The Xcode project lives in `apps/tauri/gen/apple`. `project.yml` is the
source: it adds the notification service extension
(`gen/apple/NotificationService`), the entitlements and the Info.plist keys.
Running `tauri ios init` again overwrites it; reapply those changes.

The push crypto is tested on macOS without a simulator:

```bash
apps/tauri/plugins/push/ios/Tests/run.sh
```

## Android

The Android project lives in `apps/tauri/gen/android` (icons from
`apps/tauri/icons/android`). It needs the Android SDK and NDK (Android Studio
→ SDK Manager → SDK Tools → NDK, Side by side):

```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"
export NDK_HOME="$ANDROID_HOME/ndk/$(ls "$ANDROID_HOME/ndk" | sort -V | tail -1)"
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
cd apps/tauri
npm run tauri -- android dev                                # emulator, debug
npm run tauri -- android build --debug --target aarch64 --apk
```

To reach a daemon running on the computer from the emulator, forward its
port (`adb reverse tcp:18789 tcp:18789`) and use `http://127.0.0.1:18789`.
Release builds refuse plain `http://`, loopback included.

`MainActivity.kt` pads the web view by the keyboard height: edge-to-edge
display turns off Android's own resizing. Running `tauri android init` again
overwrites it; reapply that change.

Pairing, the server page and the back button work as on iOS. Still missing:

- push (FCM and UnifiedPush registration, decryption in a
  `FirebaseMessagingService` or UnifiedPush receiver);
- a Keystore copy of the session (the web view store is the only copy).

## Accepted limits

- One server at a time.
- A daemon behind a self-signed certificate is refused unless the phone
  trusts its CA.
- No share sheet, widget or Siri shortcut yet.
