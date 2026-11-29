use tauri::{
    AppHandle, Manager, Runtime,
    plugin::{Builder, TauriPlugin},
};

use crate::{NativeRegistration, OpenedNotification, Result};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_antre_push);

/// Access to the native push side, from Rust.
pub struct AntrePush<R: Runtime> {
    #[cfg(target_os = "ios")]
    handle: tauri::plugin::PluginHandle<R>,
    #[cfg(not(target_os = "ios"))]
    _app: AppHandle<R>,
}

impl<R: Runtime> AntrePush<R> {
    /// Create the device keys on first use, ask for notification permission
    /// and wait (bounded) for the APNS token.
    pub fn registration(&self) -> Result<NativeRegistration> {
        #[cfg(target_os = "ios")]
        return Ok(self.handle.run_mobile_plugin("registration", ())?);
        #[cfg(not(target_os = "ios"))]
        Err(crate::Error::Unsupported)
    }

    /// Delete the device keys and stop APNS registration (sign-out).
    pub fn forget(&self) -> Result<()> {
        #[cfg(target_os = "ios")]
        return Ok(self.handle.run_mobile_plugin("forget", ())?);
        #[cfg(not(target_os = "ios"))]
        Err(crate::Error::Unsupported)
    }

    /// Call `on_open` for every notification the user taps, including the
    /// one that launched the app.
    pub fn on_notification_opened(
        &self,
        on_open: impl Fn(OpenedNotification) + Send + Sync + 'static,
    ) -> Result<()> {
        #[cfg(target_os = "ios")]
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
        #[cfg(not(target_os = "ios"))]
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
            #[cfg(not(target_os = "ios"))]
            let push = {
                drop(api);
                AntrePush::<R> { _app: app.clone() }
            };
            app.manage(push);
            Ok(())
        })
        .build()
}
