//! The Tauri application: one window, pointed at a daemon or a bench page.

use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

use crate::{
    bench::{self, BenchOutput},
    cli::Mode,
    desktop::{self, MAIN_WINDOW as WINDOW},
    event_watch, page_script, render_scheme,
    server_switch::{self, ServerSwitch},
};

pub fn run(mode: Mode) -> anyhow::Result<()> {
    let app = match mode {
        Mode::Bench { page, out } => tauri::Builder::default()
            .manage(BenchOutput(out))
            .invoke_handler(tauri::generate_handler![
                bench::bench_report,
                bench::bench_log
            ])
            // The canvas page measures designs served through it too.
            .register_asynchronous_uri_scheme_protocol(
                render_scheme::SCHEME,
                |_context, request, responder| {
                    tauri::async_runtime::spawn(async move {
                        responder.respond(render_scheme::proxy(request).await);
                    });
                },
            )
            .setup(move |app| {
                WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App(page.path().into()))
                    .title(format!("Antre bench: {}", page.path()))
                    .inner_size(1280.0, 900.0)
                    // An occluded or unfocused WKWebView throttles timers and
                    // requestAnimationFrame, which would skew frame timings.
                    .focused(true)
                    .always_on_top(true)
                    .build()?
                    .set_focus()?;
                Ok(())
            }),
        // The single-instance plugin must be registered first: a second
        // launch focuses this window instead of starting a second daemon.
        mode => tauri::Builder::default()
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                desktop::show_main_window(app);
            }))
            .plugin(tauri_plugin_notification::init())
            .invoke_handler(tauri::generate_handler![
                server_switch::servers_state,
                server_switch::check_address,
                server_switch::add_server,
                server_switch::open_server,
                server_switch::cancel_open,
                server_switch::forget_server
            ])
            .on_window_event(desktop::on_window_event)
            .register_asynchronous_uri_scheme_protocol(
                render_scheme::SCHEME,
                |_context, request, responder| {
                    tauri::async_runtime::spawn(async move {
                        responder.respond(render_scheme::proxy(request).await);
                    });
                },
            )
            .setup(move |app| {
                desktop::install_tray(app.handle())?;
                event_watch::install(app.handle());
                let paths = app.path();
                let (config_dir, app_data) = (paths.app_config_dir()?, paths.app_data_dir()?);
                app.manage(ServerSwitch::new(mode, config_dir, app_data)?);
                // The page reaches the daemon itself, with `server_switch`.
                let mut builder =
                    WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
                        .title("Antre")
                        .inner_size(1280.0, 860.0)
                        .initialization_script(page_script::init_script(
                            std::env::consts::OS,
                            "{}",
                        )?)
                        .on_new_window(crate::external_links::on_new_window);
                if let Some(script) = render_scheme::init_script() {
                    builder = builder.initialization_script(script);
                }
                builder.build()?;
                tauri::async_runtime::spawn(exit_on_signal(app.handle().clone()));
                Ok(())
            }),
    }
    .build(tauri::generate_context!())?;

    app.run(|handle, event| {
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen { .. } = event {
            desktop::show_main_window(handle);
        }
        if let RunEvent::Exit = event
            && let Some(switch) = handle.try_state::<ServerSwitch>()
        {
            switch.shutdown();
        }
    });
    Ok(())
}

/// SIGTERM/SIGINT end the process without `RunEvent::Exit`, which would
/// orphan the sidecar; turn them into a normal exit instead.
async fn exit_on_signal(handle: tauri::AppHandle) {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let (Ok(mut term), Ok(mut interrupt)) = (
            signal(SignalKind::terminate()),
            signal(SignalKind::interrupt()),
        ) else {
            return;
        };
        tokio::select! {
            _ = term.recv() => {},
            _ = interrupt.recv() => {},
        }
    }
    #[cfg(not(unix))]
    if tokio::signal::ctrl_c().await.is_err() {
        return;
    }
    tracing::info!("signal received, quitting");
    handle.exit(0);
}
