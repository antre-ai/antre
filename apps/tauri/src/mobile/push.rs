//! Push registration with the daemon (docs/src/push-notifications.md,
//! "Client contract").
//!
//! The app holds no daemon credential of its own: the registration and the
//! presence reports are sent by small scripts run in the daemon's page,
//! with the page's own session. Daemon pages still get no Tauri IPC.

use {
    antre_push_protocol::{
        ApnsEnvironment, DeviceKeys, DevicePlatform, DeviceRegistration, PushTransport,
    },
    tauri_plugin_antre_push::{NativeRegistration, NotificationPermission},
    url::Url,
};

/// Same client id on every launch: the daemon keeps one presence per client.
const PRESENCE_CLIENT: &str = "app";
/// The app's own page, opened to pick another server.
pub const CHANGE_SERVER_URL: &str = if cfg!(target_os = "android") {
    "http://tauri.localhost/index.html?change"
} else {
    "tauri://localhost/index.html?change"
};
/// The daemon forgets presence after two minutes.
const PRESENCE_INTERVAL_MS: u32 = 60_000;

/// The device record for the daemon, or why there is none.
pub fn device_registration(
    native: &NativeRegistration,
    label: &str,
    platform: DevicePlatform,
) -> Result<DeviceRegistration, String> {
    if native.permission == NotificationPermission::Denied {
        return Err("notifications are turned off for Antre".to_owned());
    }
    let missing = |what: &str| {
        native
            .error
            .clone()
            .unwrap_or_else(|| format!("no {what} token"))
    };
    let transport = if platform == DevicePlatform::Android {
        PushTransport::Fcm {
            token: native.fcm_token.clone().ok_or_else(|| missing("FCM"))?,
        }
    } else {
        PushTransport::Apns {
            token: native.apns_token.clone().ok_or_else(|| missing("APNS"))?,
            environment: if native.apns_sandbox {
                ApnsEnvironment::Sandbox
            } else {
                ApnsEnvironment::Production
            },
        }
    };
    let registration = DeviceRegistration {
        id: native.id.clone(),
        label: Some(label.to_owned()),
        platform,
        keys: DeviceKeys {
            p256dh: native.p256dh.clone(),
            auth: native.auth.clone(),
        },
        transports: vec![transport],
    };
    registration.validate().map_err(|error| error.to_string())?;
    Ok(registration)
}

/// Script for the daemon page: register the device, then report presence.
pub fn register_script(server: &Url, registration: &DeviceRegistration) -> anyhow::Result<String> {
    let endpoint = device_endpoint(server, &registration.id)?;
    let body = serde_json::to_string(registration)?;
    let id = serde_json::to_string(&registration.id)?;
    let devices = serde_json::to_string(server.join("api/push/devices/")?.as_str())?;
    let chats = serde_json::to_string(&format!("{}chats/", server.path()))?;
    Ok(format!(
        r#"(async () => {{
  try {{
    const response = await fetch({endpoint}, {{
      method: "PUT",
      credentials: "same-origin",
      headers: {{ "content-type": "application/json" }},
      body: JSON.stringify({body}),
    }});
    if (response.ok) window.__ANTRE_APP__?.startPresence({id}, {devices}, {chats});
    else console.warn("Antre push registration refused", response.status);
  }} catch (error) {{
    console.warn("Antre push registration failed", error);
  }}
}})();"#,
        endpoint = serde_json::to_string(endpoint.as_str())?,
    ))
}

/// Run before every page's own scripts. On the app's own pages it does
/// nothing. On the daemon it marks the page as shown in the app, offers a
/// way back to the server choice from the sign-in page, and, once the device
/// is registered, reports which chat is on screen so the daemon does not
/// push about it. It knows no server: the window outlives a server change.
pub fn init_script(platform: &str) -> anyhow::Result<String> {
    let device_name = serde_json::to_string(&crate::pairing::device_name(platform))?;
    let platform = serde_json::to_string(platform)?;
    let client = serde_json::to_string(PRESENCE_CLIENT)?;
    Ok(format!(
        r#"(() => {{
  if (location.protocol !== "https:" && location.protocol !== "http:") return;
  const markPage = () => document.documentElement?.classList.add("antre-app");
  markPage();
  addEventListener("DOMContentLoaded", markPage);
  let devices = null;
  let chats = null;
  let deviceId = null;
  let timer = null;
  let sequence = Date.now();
  const sessionKey = () => {{
    const path = location.pathname;
    if (!chats || !path.startsWith(chats)) return null;
    const key = path.slice(chats.length).split("/")[0];
    return key ? decodeURIComponent(key) : null;
  }};
  const report = () => {{
    if (!deviceId) return;
    sequence += 1;
    fetch(devices + encodeURIComponent(deviceId) + "/presence", {{
      method: "POST",
      credentials: "same-origin",
      keepalive: true,
      headers: {{ "content-type": "application/json" }},
      body: JSON.stringify({{
        client_id: {client},
        sequence,
        session_key: sessionKey(),
        visible: document.visibilityState === "visible",
      }}),
    }}).catch(() => {{}});
  }};
  window.__ANTRE_APP__ = Object.freeze({{
    platform: {platform},
    deviceName: {device_name},
    startPresence(id, devicesBase, chatsPrefix) {{
      deviceId = id;
      devices = devicesBase;
      chats = chatsPrefix;
      report();
      clearInterval(timer);
      timer = setInterval(report, {PRESENCE_INTERVAL_MS});
    }},
  }});
  document.addEventListener("visibilitychange", report);
  addEventListener("popstate", report);
  for (const name of ["pushState", "replaceState"]) {{
    const original = history[name];
    history[name] = function (...args) {{
      const result = original.apply(this, args);
      report();
      return result;
    }};
  }}
  if (location.pathname.endsWith("/login")) {{
    addEventListener("DOMContentLoaded", () => {{
      const change = document.createElement("a");
      change.href = {change_server};
      change.textContent = "Change server";
      change.className = "antre-app-change-server";
      change.setAttribute("style", "position:fixed;top:calc(env(safe-area-inset-top) + 12px);right:16px;z-index:1000;font:500 14px/1 system-ui;color:inherit;opacity:.7");
      document.body.append(change);
    }});
  }}
}})();"#,
        change_server = serde_json::to_string(CHANGE_SERVER_URL)?,
    ))
}

fn device_endpoint(server: &Url, id: &str) -> anyhow::Result<Url> {
    let mut url = server.join("api/push/devices/")?;
    url.path_segments_mut()
        .map_err(|()| anyhow::anyhow!("the server address cannot carry a path"))?
        .pop_if_empty()
        .push(id);
    Ok(url)
}

#[allow(clippy::unwrap_used, clippy::expect_used)]
#[cfg(test)]
mod tests {
    use super::*;

    fn native() -> NativeRegistration {
        NativeRegistration {
            id: "ios-AbC_123-xyz".to_owned(),
            // The RFC 8291 example receiver key and auth secret.
            p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
                .to_owned(),
            auth: "BTBZMqHH6r4Tts7J_aSIgg".to_owned(),
            permission: NotificationPermission::Granted,
            apns_token: Some("a1".repeat(32)),
            apns_sandbox: true,
            fcm_token: None,
            error: None,
        }
    }

    fn server() -> Url {
        Url::parse("https://box.example/antre/").unwrap()
    }

    #[test]
    fn a_device_with_a_token_registers_for_apns() {
        let registration =
            device_registration(&native(), "Antre on iPhone", DevicePlatform::Ios).unwrap();
        assert_eq!(registration.platform, DevicePlatform::Ios);
        assert_eq!(registration.label.as_deref(), Some("Antre on iPhone"));
        assert_eq!(registration.transports, vec![PushTransport::Apns {
            token: "a1".repeat(32),
            environment: ApnsEnvironment::Sandbox,
        }]);
        let release = NativeRegistration {
            apns_sandbox: false,
            ..native()
        };
        let registration = device_registration(&release, "x", DevicePlatform::Ios).unwrap();
        assert!(matches!(&registration.transports[0], PushTransport::Apns {
            environment: ApnsEnvironment::Production,
            ..
        }));
    }

    #[test]
    fn an_android_device_with_a_token_registers_for_fcm() {
        let android = NativeRegistration {
            id: "android-AbC_123-xyz".to_owned(),
            apns_token: None,
            apns_sandbox: false,
            fcm_token: Some("fcm:Token_123-abc".to_owned()),
            ..native()
        };
        let registration =
            device_registration(&android, "Antre on Android", DevicePlatform::Android).unwrap();
        assert_eq!(registration.platform, DevicePlatform::Android);
        assert_eq!(registration.transports, vec![PushTransport::Fcm {
            token: "fcm:Token_123-abc".to_owned(),
        }]);
        let script = register_script(&server(), &registration).unwrap();
        assert!(script.contains(r#""kind":"fcm""#));
    }

    #[test]
    fn an_android_device_without_firebase_does_not_register() {
        let unconfigured = NativeRegistration {
            fcm_token: None,
            error: Some("this build has no Firebase configuration".to_owned()),
            ..native()
        };
        assert_eq!(
            device_registration(&unconfigured, "x", DevicePlatform::Android).unwrap_err(),
            "this build has no Firebase configuration"
        );
        let silent = NativeRegistration {
            fcm_token: None,
            error: None,
            ..native()
        };
        assert_eq!(
            device_registration(&silent, "x", DevicePlatform::Android).unwrap_err(),
            "no FCM token"
        );
    }

    #[test]
    fn no_registration_without_permission_or_token() {
        let denied = NativeRegistration {
            permission: NotificationPermission::Denied,
            ..native()
        };
        assert!(
            device_registration(&denied, "x", DevicePlatform::Ios)
                .unwrap_err()
                .contains("turned off")
        );
        let failed = NativeRegistration {
            apns_token: None,
            error: Some("no aps-environment entitlement".to_owned()),
            ..native()
        };
        assert_eq!(
            device_registration(&failed, "x", DevicePlatform::Ios).unwrap_err(),
            "no aps-environment entitlement"
        );
    }

    #[test]
    fn invalid_native_data_is_not_sent() {
        let broken = NativeRegistration {
            p256dh: "short".to_owned(),
            ..native()
        };
        assert!(device_registration(&broken, "x", DevicePlatform::Ios).is_err());
        let bad_id = NativeRegistration {
            id: "has space".to_owned(),
            ..native()
        };
        assert!(device_registration(&bad_id, "x", DevicePlatform::Ios).is_err());
    }

    #[test]
    fn the_register_script_puts_the_record_on_the_daemon() {
        let registration =
            device_registration(&native(), "Antre on iPhone", DevicePlatform::Ios).unwrap();
        let script = register_script(&server(), &registration).unwrap();
        assert!(script.contains(r#""https://box.example/antre/api/push/devices/ios-AbC_123-xyz""#));
        assert!(script.contains(r#"method: "PUT""#));
        assert!(script.contains(r#""kind":"apns""#));
        assert!(script.contains(
            r#"startPresence("ios-AbC_123-xyz", "https://box.example/antre/api/push/devices/", "/antre/chats/")"#
        ));
    }

    #[test]
    fn the_init_script_leaves_the_app_pages_alone() {
        let script = init_script("ios").unwrap();
        assert!(script.contains(
            r#"if (location.protocol !== "https:" && location.protocol !== "http:") return;"#
        ));
        assert!(script.contains(r#"platform: "ios""#));
        assert!(script.contains(r#"deviceName: "Antre on iPhone""#));
        assert!(script.contains(r#"client_id: "app""#));
        assert!(script.contains(r#""tauri://localhost/index.html?change""#));
    }
}
