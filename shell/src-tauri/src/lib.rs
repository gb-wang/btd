//! btd's Mac shell (docs/adr/0004-stable-recorder.md).
//!
//! It loads the web UI from the server, so a UI change ships with the server and never
//! needs a new shell. It holds no macOS privacy grants: recording belongs to btd Recorder,
//! which this shell only starts. The page gets no bridge into Rust; the shell only tells
//! it, through two DOM events, when the Mac locks, unlocks or wakes.

mod session;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// The UI the window shows. Builds for development name a local server.
const UI_URL: &str = match option_env!("BTD_SHELL_URL") {
    Some(url) => url,
    None => "https://btd.gbwang.me",
};
/// The recorder this shell starts: by its installed path, since stale builds can share
/// its bundle id; by bundle id when it is not there (development builds).
const RECORDER_PATH: &str = "/Applications/btd Recorder.app";
const RECORDER_ID: &str = match option_env!("BTD_RECORDER_ID") {
    Some(id) => id,
    None => "btd.gbwang.me",
};

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

fn show(app: &AppHandle) {
    if let Some(window) = window(app) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn toggle(app: &AppHandle) {
    if let Some(window) = window(app) {
        if window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
            let _ = window.hide();
        } else {
            show(app);
        }
    }
}

/// Starts btd Recorder in the background if it is installed and not running.
fn open_recorder(foreground: bool) {
    let mut command = std::process::Command::new("/usr/bin/open");
    if !foreground {
        command.arg("-g");
    }
    if option_env!("BTD_RECORDER_ID").is_none() && std::path::Path::new(RECORDER_PATH).exists() {
        command.arg(RECORDER_PATH);
    } else {
        command.args(["-b", RECORDER_ID]);
    }
    let _ = command.spawn();
}

fn dispatch(app: &AppHandle, name: &str, detail: String) {
    if let Some(window) = window(app) {
        let _ = window.eval(&format!("window.dispatchEvent(new CustomEvent('{name}', {{ detail: {detail} }}))"));
    }
}

pub fn run() {
    let toggle_shortcut = Shortcut::new(Some(Modifiers::CONTROL), Code::KeyQ);
    tauri::Builder::default()
        // First, so a second launch only brings the window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show(app)))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if shortcut == &toggle_shortcut && event.state() == ShortcutState::Pressed {
                        toggle(app);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let url = UI_URL.parse().expect("BTD_SHELL_URL is a URL");
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("btd")
                .inner_size(1380.0, 880.0)
                .min_inner_size(1050.0, 700.0)
                .build()?;

            let handle = app.handle().clone();
            let show_item = MenuItem::with_id(&handle, "show", "Show btd", true, Some("Ctrl+Q"))?;
            let recorder_item = MenuItem::with_id(&handle, "recorder", "Open btd Recorder", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(&handle, "quit", "Quit btd", true, None::<&str>)?;
            let menu = Menu::with_items(&handle, &[&show_item, &recorder_item, &PredefinedMenuItem::separator(&handle)?, &quit_item])?;
            TrayIconBuilder::with_id("btd")
                .icon(app.default_window_icon().cloned().expect("bundled icon"))
                .tooltip("btd")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show(app),
                    "recorder" => open_recorder(true),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        toggle(tray.app_handle());
                    }
                })
                .build(app)?;

            app.global_shortcut().register(toggle_shortcut)?;

            #[cfg(not(debug_assertions))]
            {
                use tauri_plugin_autostart::ManagerExt;
                let launcher = app.autolaunch();
                if !launcher.is_enabled().unwrap_or(false) {
                    let _ = launcher.enable();
                }
            }
            open_recorder(false);

            let events = handle.clone();
            session::watch(move |change| match change {
                session::Change::Away { at } => dispatch(&events, "btd:away", format!("{{ at: {at} }}")),
                session::Change::Back { since } => dispatch(&events, "btd:back", format!("{{ since: {since} }}")),
            });
            Ok(())
        })
        // Closing the window keeps btd running in the menu bar, as the native app did.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("btd shell failed to start");
}
