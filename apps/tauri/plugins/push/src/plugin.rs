use tauri::{
    AppHandle, Manager, Runtime,
    plugin::{Builder, TauriPlugin},
};

use crate::{NativeRegistration, OpenedNotification, Result};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_antre_push);

/// Access to the native push side, from Rust.
pub struct AntrePush<R: Runtime> {
    #[cfg(any(target_os = "ios", target_os = "android"))]
    handle: tauri::plugin::PluginHandle<R>,
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    _app: AppHandle<R>,
}

impl<R: Runtime> AntrePush<R> {
    /// Create the device keys on first use, ask for notification permission
    /// and wait (bounded) for the APNS or FCM token.
    pub fn registration(&self) -> Result<NativeRegistration> {
        #[cfg(any(target_os = "ios", target_os = "android"))]
        return Ok(self.handle.run_mobile_plugin("registration", ())?);
        #[cfg(not(any(target_os = "ios", target_os = "android")))]
        Err(crate::Error::Unsupported)
    }

    /// Delete the device keys and the APNS or FCM registration (sign-out).
    pub fn forget(&self) -> Result<()> {
        #[cfg(any(target_os = "ios", target_os = "android"))]
        return Ok(self.handle.run_mobile_plugin("forget", ())?);
        #[cfg(not(any(target_os = "ios", target_os = "android")))]
        Err(crate::Error::Unsupported)
    }

    /// Call `on_open` for every notification the user taps, including the
    /// one that launched the app.
    pub fn on_notification_opened(
        &self,
        on_open: impl Fn(OpenedNotification) + Send + Sync + 'static,
    ) -> Result<()> {
        #[cfg(any(target_os = "ios", target_os = "android"))]
        {
            let channel = tauri::ipc::Channel::<()>::new(move |body| {
                if let Ok(opened) = body.deserialize::<OpenedNotification>() {
                    on_open(opened);
                }
                Ok(())
            });
            #[derive(serde::Serialize)]
            struct Listen {
                channel: tauri::ipc::Channel<()>,
            }
            self.handle
                .run_mobile_plugin::<()>("listenOpened", Listen { channel })?;
            Ok(())
        }
        #[cfg(not(any(target_os = "ios", target_os = "android")))]
        {
            drop(on_open);
            Err(crate::Error::Unsupported)
        }
    }
}

/// Extension to reach [`AntrePush`] from any manager.
pub trait AntrePushExt<R: Runtime> {
    fn antre_push(&self) -> &AntrePush<R>;
}

impl<R: Runtime, T: Manager<R>> AntrePushExt<R> for T {
    fn antre_push(&self) -> &AntrePush<R> {
        self.state::<AntrePush<R>>().inner()
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("antre-push")
        .setup(|app: &AppHandle<R>, api| {
            #[cfg(target_os = "ios")]
            let push = AntrePush {
                handle: api.register_ios_plugin(init_plugin_antre_push)?,
            };
            #[cfg(target_os = "android")]
            let push = AntrePush {
                handle: api.register_android_plugin("ai.antre.push", "PushPlugin")?,
            };
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            let push = {
                drop(api);
                AntrePush::<R> { _app: app.clone() }
            };
            app.manage(push);
            Ok(())
        })
        .build()
}
