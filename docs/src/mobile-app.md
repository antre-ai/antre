# Mobile App (preview)

The Antre mobile app is the Tauri shell (`apps/tauri`) built for iOS and
Android. It is a thin client: no agent runs on the phone. It connects to
your Antre daemon, signs in by [device pairing](device-pairing.md) and shows
the daemon's web UI, with native push notifications.

Status: the iOS and Android apps build and run in the simulator and the
emulator, and pair with a daemon. Push needs a signed build on iOS and a
Firebase project on Android ([Push on Android](#push-on-android-fcm)), and
has not been tested end to end on either yet. The apps are not published;
until then the [PWA](mobile-pwa.md) is the supported way to use Antre on a
phone.

Both apps use the bundle id / application id `ai.antre.mobile` (the
desktop shell is `ai.antre.desktop`).

## First launch

1. The app asks for the server address (`https://` is assumed). It checks
   that the address answers before it saves it. Plain `http://` is only
   accepted for a daemon on the phone itself or the simulator's host.
2. The app opens the daemon's pairing page, with the session named
   "Antre on iPhone" (or "Antre on Android"):
   - type the code shown by **Connect a device** in **Settings › Devices** on a
     device that is already logged in, or scan its QR code with the camera;
   - or choose **Show a code** and approve the code from a logged-in device.
3. The app shows the daemon's web UI. No password is typed on the phone.

The session is listed in **Settings › Devices** on any logged-in device,
where it can be logged out.

```mermaid
sequenceDiagram
    participant App as Antre app
    participant D as Daemon
    participant Old as Logged-in device
    App->>D: GET /health (reachable?)
    App->>D: /login?pair&device_kind=mobile
    Old->>D: Connect a device (or approve the phone's code)
    App->>D: POST /api/auth/pairing/redeem
    D-->>App: session cookie
    App->>App: keep the session in the Keychain
    App->>D: PUT /api/push/devices/{id} (from the daemon page)
```

## Later launches

The app checks that the server used last answers, then opens it. After four
seconds it offers **Change server**. When the server does not answer, the app
says so and tries again every 10 seconds; **Try again now** does not wait.
Once the page is open, the web UI reconnects on its own after a network
change.

## Several servers

The app keeps a list of servers and shows one at a time. **Change server**
opens the list, where a tap opens another server and **Add a server** adds
one. It is in **Settings › This app**, on the daemon's login page, and on the
app's page when a server is slow or down. A server is named after the first
part of its host name (`box` for `https://box.example.org`). Each server has
its own session: going back to one does not ask for a new code.

**Forget this server** asks first, then deletes the server and its session
from the phone, and the push keys: a forgotten server can no longer notify
the phone. The other servers get the new keys the next time they are opened.
The session itself stays valid on the daemon until it expires or is logged
out from **Settings › Devices**. Two servers on the same host name, on
different ports, share one cookie: forgetting one logs out of both.

A notification always opens in the current server.

## Where things are stored

| What | iOS | Android |
|------|-----|---------|
| Servers | app config directory (`servers.json`) | app config directory |
| Device session | web view cookie store, copied to the Keychain and restored from it | web view cookie store |
| Push keys and device id | Keychain, shared with the notification extension | app preferences, encrypted with an Android Keystore key |

The session cookie is the device's credential. The app never sees a
password and holds no API key. On iOS the Keychain copy is put back when the
web view's store has lost it, so the phone stays paired after its web data
is cleared.

## Push notifications

The app implements the native client side of
[Push Notifications](push-notifications.md#client-contract-native-apps):

1. On first use the app creates a P-256 key pair, a 16-byte auth secret and
   a random device id, and keeps them in the Keychain (iOS) or encrypted
   with a Keystore key (Android).
2. Once logged in, it asks for notification permission, gets the APNS token
   (iOS) or FCM token (Android) and registers the device with the daemon
   (`PUT /api/push/devices/{id}`, transport `apns`, `sandbox` for debug
   builds, or `fcm`). The request is sent from
   the daemon page with its session, so the app needs no credential of its
   own; registering again on each launch keeps the token current.
3. On iOS the relay delivers an alert with a placeholder text and the
   encrypted payload. The **notification service extension** decrypts it
   (RFC 8291, CryptoKit) and replaces the title and body, and groups
   notifications by chat. On Android the relay sends a data-only FCM message;
   the app's `FirebaseMessagingService` decrypts it and posts the
   notification. When decryption fails, both show "New message". Apple,
   Google and the relay only see ciphertext.
4. Tapping a notification opens its chat. While a chat is on screen the
   app reports presence, so the daemon does not push about it.

The daemon needs `[push.relay] url` set for APNS and FCM (see
[Pointing a daemon at a relay](push-notifications.md#pointing-a-daemon-at-a-relay)).
Without it, the app works but gets no notifications.

Pushes need a signed build: the APNS token, the `aps-environment`
entitlement and the Keychain group shared with the extension all come from
the Apple team that signs the app. An unsigned simulator build runs and
pairs, and reports "no APNS token" instead of registering.

## In the app

- The daemon's pages get no Tauri IPC; only the app's own server page does.
- Pages are marked with the `antre-app` class on `<html>` and expose
  `window.__ANTRE_APP__` (`platform`, `deviceName`, `version`,
  `serversUrl`), so the web UI can adapt:
  it hides the PWA install banner, names the session after the app when
  pairing starts from the login page, and says in **Settings ›
  Notifications** that the app handles notifications.
- `serversUrl` is the address of the app's list of servers. A page may open
  it; with `&forget` the app asks whether to forget the current server. No
  page can change or forget a server without a tap in the app's own page.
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

- UnifiedPush, for phones without Google Play services;
- a Keystore copy of the session (the web view store is the only copy).

### Release builds

Each release attaches `antre-mobile-<version>-android.apk`, to install
directly, and the `.aab` that stores take, built by the `Android release`
workflow for arm64, armv7 and x86_64. The version `YYYYMMDD.NN` becomes the
version name `YY.MM.(DD*100+NN)` and the version code `YYMMDDNN`.

The APK is signed with the project's release key when the repository has
these Actions secrets, and named `-unsigned.apk` otherwise (Android refuses
to install it):

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | the keystore, `base64 -i antre-release.jks` |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password |
| `ANDROID_KEY_ALIAS` | the key's alias |
| `ANDROID_KEY_PASSWORD` | the key's password |

Create the key once and keep a copy outside GitHub: every update must be
signed with the same key, or phones refuse it.

```bash
keytool -genkeypair -keystore antre-release.jks -alias antre \
  -keyalg RSA -keysize 4096 -validity 10000
```

Locally, the same build reads `ANTRE_ANDROID_KEYSTORE` (the keystore's path),
`ANTRE_ANDROID_KEYSTORE_PASSWORD`, `ANTRE_ANDROID_KEY_ALIAS` and
`ANTRE_ANDROID_KEY_PASSWORD`:

```bash
npm run tauri -- android build --apk --aab --target aarch64
```

### Push on Android (FCM)

FCM needs a Firebase project, created once by whoever publishes the app:

1. In the [Firebase console](https://console.firebase.google.com), create a
   project. Google Analytics is not needed.
2. **Add app → Android**, package name `ai.antre.mobile`. No SHA-1
   certificate is needed for FCM.
3. Download `google-services.json` and put it at
   `apps/tauri/gen/android/app/google-services.json`. It is gitignored. The
   build applies the Google services Gradle plugin only when the file is
   there: without it the app builds and runs, and reports "this build has
   no Firebase configuration" instead of registering for push.
4. **Project settings → Cloud Messaging**: check that *Firebase Cloud
   Messaging API (V1)* is enabled (it is on new projects).
5. **Project settings → Service accounts → Generate new private key**. This
   JSON is the relay's credential: give it to Courier
   (`--fcm-service-account-path`, see
   [Running the relay](push-notifications.md#running-your-own-relay)) and keep it
   secret. The `firebase-adminsdk` account Firebase creates already has the
   role FCM needs.
6. Point the daemon at that Courier with `[push.relay] url`.

`google-services.json` only identifies the app to Firebase (its API key is
restricted to it); the service account key is the secret one.

On Android 13 and later the app asks for the notification permission the
first time it registers. Tapping a notification opens its chat.

## Accepted limits

- One server on screen at a time, and no name of your own for a server yet.
- A daemon behind a self-signed certificate is refused unless the phone
  trusts its CA.
- No share sheet, widget or Siri shortcut yet.
