//! btd's Mac shell (docs/adr/0004-stable-recorder.md), and on iOS the same page in one
//! full-screen window with the same navigation rules and nothing else.
//!
//! It loads the web UI from the server, so a UI change ships with the server and never
//! needs a new shell. It holds no macOS privacy grants: recording belongs to btd Recorder,
//! which this shell only starts. The page gets no bridge into Rust. The shell tells it,
//! through two DOM events, when the Mac locks, unlocks or wakes; the page asks the shell
//! for things through btd-shell:// links, which are intercepted and never loaded.

#![cfg_attr(mobile, allow(dead_code))]

mod browser;
#[cfg(desktop)]
mod downloads;
#[cfg(any(target_os = "macos", target_os = "ios"))]
mod notify;
#[cfg(desktop)]
mod session;
#[cfg(target_os = "macos")]
mod status;

#[cfg(desktop)]
use tauri::image::Image;
#[cfg(desktop)]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
#[cfg(desktop)]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::NewWindowResponse;
#[cfg(desktop)]
use tauri::{ActivationPolicy, LogicalSize, PhysicalPosition, Rect, WindowEvent};
use tauri::{AppHandle, Manager, Runtime, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
#[cfg(desktop)]
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// The UI the windows show. Builds for development name a local server.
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
const PANEL_WIDTH: f64 = 320.0;
const PANEL_HEIGHT: f64 = 640.0;

fn window<R: Runtime>(app: &AppHandle<R>, label: &str) -> Option<WebviewWindow<R>> {
    app.get_webview_window(label)
}

#[cfg(desktop)]
/// The main window. The Dock icon comes back with it and leaves when it is hidden,
/// so btd lives in the menu bar while its window is away.
fn show<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.set_activation_policy(ActivationPolicy::Regular);
    if let Some(main) = window(app, "main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

#[cfg(desktop)]
fn hide<R: Runtime>(app: &AppHandle<R>) {
    if let Some(main) = window(app, "main") {
        let _ = main.hide();
    }
    // The Dock icon stays while the viewer (browser.rs) is open.
    if app.webview_windows().keys().all(|label| !browser::is_viewer(label)) {
        let _ = app.set_activation_policy(ActivationPolicy::Accessory);
    }
}

#[cfg(desktop)]
fn window_visible<R: Runtime>(app: &AppHandle<R>, label: &str) -> bool {
    window(app, label).is_some_and(|w| w.is_visible().unwrap_or(false))
}

#[cfg(desktop)]
fn toggle<R: Runtime>(app: &AppHandle<R>) {
    let visible = window(app, "main").map(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false)).unwrap_or(false);
    if visible { hide(app) } else { show(app) }
}

#[cfg(desktop)]
/// The menu bar panel, under the menu bar icon.
fn toggle_panel<R: Runtime>(app: &AppHandle<R>, icon: Rect) {
    let Some(panel) = window(app, "panel") else { return };
    if panel.is_visible().unwrap_or(false) {
        let _ = panel.hide();
        return;
    }
    let scale = panel.scale_factor().unwrap_or(2.0);
    // As tall as there is room for under the menu bar, up to PANEL_HEIGHT.
    if let Ok(Some(monitor)) = panel.current_monitor() {
        let room = monitor.size().height as f64 / scale - 60.0;
        let _ = panel.set_size(LogicalSize::new(PANEL_WIDTH, PANEL_HEIGHT.min(room.max(360.0))));
    }
    let position = icon.position.to_physical::<f64>(scale);
    let size = icon.size.to_physical::<f64>(scale);
    let x = position.x + size.width / 2.0 - PANEL_WIDTH * scale / 2.0;
    let y = position.y + size.height + 6.0 * scale;
    let _ = panel.set_position(PhysicalPosition::new(x.max(8.0 * scale), y));
    let _ = panel.show();
    let _ = panel.set_focus();
}

#[cfg(desktop)]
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

#[cfg(desktop)]
fn open_externally(url: &Url) {
    let _ = std::process::Command::new("/usr/bin/open").arg(url.as_str()).spawn();
}

/// iOS has no `open`; another site stays out of the window rather than replacing btd.
#[cfg(mobile)]
fn open_externally(_url: &Url) {}

/// Whether `url` loads in place: btd's own pages, and any page of the same site, which is how
/// the Agents tab's rakazo front (agents.<btd's domain>, docs/RAKAZO.md) shows inside the window.
/// The navigation handler sees frames too, so without this the frame would open in the browser.
fn same_site(url: &Url) -> bool {
    Url::parse(UI_URL).map(|ui| same_site_as(&ui, url)).unwrap_or(false)
}

/// Same scheme and the same registrable name. Ports never matter for a site. Names compare by
/// their last two labels, which fits btd's names; IP addresses and localhost compare whole.
fn same_site_as(ui: &Url, url: &Url) -> bool {
    fn site(url: &Url) -> Option<String> {
        let host = url.host_str()?;
        let whole = host == "localhost" || host.starts_with('[') || host.parse::<std::net::IpAddr>().is_ok();
        let name = if whole { host.to_string() } else { host.rsplit('.').take(2).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(".") };
        Some(format!("{}://{}", url.scheme(), name))
    }
    matches!((site(ui), site(url)), (Some(a), Some(b)) if a == b)
}

#[cfg(desktop)]
/// What a page asked for with a btd-shell:// link.
fn handle<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    match url.host_str() {
        Some("open") => {
            if let Some(panel) = window(app, "panel") {
                let _ = panel.hide();
            }
            show(app);
            let hash = url.query_pairs().find(|(k, _)| k == "hash").map(|(_, v)| v.into_owned()).unwrap_or_default();
            // Only a plain route, so nothing from the link can run as script.
            if hash.starts_with('#') && hash.chars().all(|c| c.is_ascii_alphanumeric() || "#/-_".contains(c)) {
                if let Some(main) = window(app, "main") {
                    let _ = main.eval(&format!("location.hash = '{hash}'"));
                }
            }
        }
        Some("recorder") => {
            if let Some(panel) = window(app, "panel") {
                let _ = panel.hide();
            }
            open_recorder(true);
        }
        Some("downloads") => downloads_request(app, url),
        // The timer and the next meeting beside the menu bar icon (status.rs).
        #[cfg(target_os = "macos")]
        Some("status") => status::handle(url),
        Some("hide") => {
            if let Some(panel) = window(app, "panel") {
                let _ = panel.hide();
            }
        }
        _ => {}
    }
}

#[cfg(desktop)]
/// Settings › General › Downloads: `btd-shell://downloads` reports the folder; `?choose` asks
/// with the Mac's folder picker; `?folder=<path>` sets it; `?reset` goes back to ~/Downloads.
/// Every request answers with a `btd:downloads` event.
fn downloads_request<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    let query: Vec<(String, String)> = url.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
    let has = |key: &str| query.iter().any(|(k, _)| k == key);
    if has("choose") {
        let app = app.clone();
        std::thread::spawn(move || {
            let error = downloads::choose(&downloads::folder(&app)).and_then(|path| downloads::set(&app, Some(&path)).err());
            dispatch(&app, "btd:downloads", downloads::state(&app, error.as_deref()));
        });
        return;
    }
    let error = if has("reset") {
        downloads::set(app, None).err()
    } else if let Some((_, path)) = query.iter().find(|(k, _)| k == "folder") {
        downloads::set(app, Some(std::path::Path::new(path))).err()
    } else {
        None
    };
    dispatch(app, "btd:downloads", downloads::state(app, error.as_deref()));
}

/// btd's own site loads in place (with rakazo's blob: previews); btd-shell:// links are requests; anything else opens in the browser.
/// Files dragged in reach the page as a drop, so rakazo's chat can take them as attachments.
/// On the Mac, downloads save to the chosen folder without asking (downloads.rs), and the page
/// learns that it runs in the shell from `window.btdShell`, which carries no way into Rust.
fn build<'a, R: Runtime>(app: &'a AppHandle<R>, label: &'a str, url: Url) -> WebviewWindowBuilder<'a, R, AppHandle<R>> {
    let requests = app.clone();
    let popups = app.clone();
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(url)).disable_drag_drop_handler();
    // What the page may ask for: downloads and the menu bar title on the Mac (status.rs), system notifications on both (notify.rs).
    let builder = builder.initialization_script(if cfg!(target_os = "macos") {
        "Object.defineProperty(window, 'btdShell', { value: Object.freeze({ downloads: true, notifications: true, menuBar: true }) });"
    } else if cfg!(desktop) {
        "Object.defineProperty(window, 'btdShell', { value: Object.freeze({ downloads: true, notifications: true }) });"
    } else {
        "Object.defineProperty(window, 'btdShell', { value: Object.freeze({ notifications: true }) });"
    });
    #[cfg(desktop)]
    let builder = {
        let saves = app.clone();
        let pending = std::sync::Arc::new(std::sync::Mutex::new(std::collections::HashMap::<String, String>::new()));
        builder
            .on_download(move |_, event| {
                match event {
                    tauri::webview::DownloadEvent::Requested { url, destination } => {
                        let folder = downloads::folder(&saves);
                        let name = downloads::requested_name(&downloads::default_folder(&saves), &folder, destination);
                        *destination = downloads::free_path(&folder, &name);
                        let saved = destination.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                        if let Ok(mut pending) = pending.lock() {
                            pending.insert(url.to_string(), saved);
                        }
                    }
                    tauri::webview::DownloadEvent::Finished { url, success, .. } => {
                        let name = pending.lock().ok().and_then(|mut p| p.remove(url.as_str())).unwrap_or_default();
                        let folder = downloads::folder(&saves);
                        dispatch(&saves, "btd:downloaded", format!(
                            "{{ name: {}, folder: {}, ok: {success} }}",
                            downloads::js_string(&name),
                            downloads::js_string(&folder.to_string_lossy()),
                        ));
                    }
                    _ => {}
                }
                true
            })
    };
    builder
        .on_navigation(move |url| {
            if url.scheme() == "btd-shell" {
                #[cfg(any(target_os = "macos", target_os = "ios"))]
                if url.host_str() == Some("notify") {
                    notify::handle(url);
                }
                #[cfg(desktop)]
                handle(&requests, url);
                let _ = &requests;
                false
            } else if same_site(url) || url.scheme() == "about" || url.scheme() == "blob" {
                true
            } else if browser::in_app(url) {
                // The owner's own sites open in btd's viewer, not in place of btd (browser.rs).
                browser::open(&requests, url.clone());
                false
            } else {
                open_externally(url);
                false
            }
        })
        .on_new_window(move |url, _| {
            if browser::in_app(&url) {
                browser::open(&popups, url);
            } else {
                open_externally(&url);
            }
            NewWindowResponse::Deny
        })
}

#[cfg(desktop)]
fn dispatch<R: Runtime>(app: &AppHandle<R>, name: &str, detail: String) {
    if let Some(main) = window(app, "main") {
        let _ = main.eval(&format!("window.dispatchEvent(new CustomEvent('{name}', {{ detail: {detail} }}))"));
    }
}

/// A click on a notification: btd comes forward at the notification's route, and the page hears
/// `btd:notification-click` with its id (rakazo's own click handler opens the chat). What the
/// system allows reaches the page as `btd:notification-status`.
#[cfg(any(target_os = "macos", target_os = "ios"))]
fn notification_clicks<R: Runtime>(app: &AppHandle<R>) {
    let clicks = app.clone();
    let statuses = app.clone();
    let snoozes = app.clone();
    notify::install(move |hash, id| {
        let app = clicks.clone();
        let _ = app.clone().run_on_main_thread(move || {
            #[cfg(desktop)]
            {
                if let Some(panel) = window(&app, "panel") {
                    let _ = panel.hide();
                }
                show(&app);
            }
            let Some(main) = window(&app, "main") else { return };
            if notify::plain_route(&hash) {
                let _ = main.eval(&format!("if (location.hash !== '{hash}') location.hash = '{hash}'"));
            }
            let id = serde_json::to_string(&id).unwrap_or_else(|_| "\"\"".into());
            let _ = main.eval(&format!("window.dispatchEvent(new CustomEvent('btd:notification-click', {{ detail: {{ id: {id} }} }}))"));
        });
    }, {
        // What the system allows, for Settings › General › Notifications. The JSON is built by notify.rs.
        move |status| {
            let app = statuses.clone();
            let _ = app.clone().run_on_main_thread(move || {
                if let Some(main) = window(&app, "main") {
                    let _ = main.eval(&format!("window.dispatchEvent(new CustomEvent('btd:notification-status', {{ detail: {status} }}))"));
                }
            });
        }
    }, {
        // A reminder snoozed from its notification, so the page keeps it (calendar/snoozes.ts). The JSON is built by notify.rs.
        move |snoozed| {
            let app = snoozes.clone();
            let _ = app.clone().run_on_main_thread(move || {
                if let Some(main) = window(&app, "main") {
                    let _ = main.eval(&format!("window.dispatchEvent(new CustomEvent('btd:reminder-snoozed', {{ detail: {snoozed} }}))"));
                }
            });
        }
    });
}

#[cfg(target_os = "ios")]
extern "C" {
    /// gen/apple/Sources/btd-shell/NativeTabs.swift: UIKit's tab bar over the web view.
    fn btd_native_tabs_attach(web_view: *mut std::ffi::c_void, controller: *mut std::ffi::c_void, host: *const std::ffi::c_char);
}

/// iOS: the page, full screen. It owns its safe areas (web/src/mobile.css); its tab bar is
/// drawn natively, in Liquid Glass, from what the page posts (NativeTabs.swift).
#[cfg(mobile)]
#[tauri::mobile_entry_point]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            let url = Url::parse(UI_URL).expect("BTD_SHELL_URL is a URL");
            let host = std::ffi::CString::new(url.host_str().unwrap_or_default()).unwrap_or_default();
            let main = build(&handle, "main", url).build()?;
            #[cfg(target_os = "ios")]
            notification_clicks(&handle);
            #[cfg(target_os = "ios")]
            main.with_webview(move |webview| unsafe { btd_native_tabs_attach(webview.inner(), webview.view_controller(), host.as_ptr()) })?;
            #[cfg(not(target_os = "ios"))]
            let _ = (main, host);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("btd shell failed to start");
}

#[cfg(desktop)]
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
            let handle = app.handle().clone();
            let base = Url::parse(UI_URL).expect("BTD_SHELL_URL is a URL");
            build(&handle, "main", base.clone()).title("btd").inner_size(1380.0, 880.0).min_inner_size(1050.0, 700.0).build()?;
            #[cfg(target_os = "macos")]
            notification_clicks(&handle);
            let mut panel_url = base;
            panel_url.set_query(Some("panel"));
            panel_url.set_fragment(Some("menubar"));
            build(&handle, "panel", panel_url)
                .title("btd")
                .inner_size(PANEL_WIDTH, PANEL_HEIGHT)
                .resizable(false)
                .decorations(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .visible(false)
                .shadow(true)
                // Transparent, so the page's rounded edge is the panel's edge.
                .transparent(true)
                .build()?;

            let show_item = MenuItem::with_id(&handle, "show", "Show btd", true, Some("Ctrl+Q"))?;
            let recorder_item = MenuItem::with_id(&handle, "recorder", "Open btd Recorder", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(&handle, "quit", "Quit btd", true, None::<&str>)?;
            let menu = Menu::with_items(&handle, &[&show_item, &recorder_item, &PredefinedMenuItem::separator(&handle)?, &quit_item])?;
            // A template image: macOS tints it to match the menu bar, like other apps' icons.
            TrayIconBuilder::with_id("btd")
                .icon(Image::from_bytes(include_bytes!("../icons/menubar.png"))?)
                .icon_as_template(true)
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
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, rect, .. } = event {
                        toggle_panel(tray.app_handle(), rect);
                    }
                })
                .build(app)?;
            #[cfg(target_os = "macos")]
            status::watch(&handle);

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
        .on_window_event(|window, event| match event {
            // Closing the main window keeps btd in the menu bar, as the native app did.
            WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                api.prevent_close();
                hide(window.app_handle());
            }
            // Closing the viewer while the main window is hidden leaves the Dock again.
            WindowEvent::Destroyed if browser::is_viewer(window.label()) => {
                let app = window.app_handle();
                if !window_visible(app, "main") {
                    let _ = app.set_activation_policy(ActivationPolicy::Accessory);
                }
            }
            // The panel goes away when you click elsewhere, like a menu.
            WindowEvent::Focused(false) if window.label() == "panel" => {
                let _ = window.hide();
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("btd shell failed to start");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn site(a: &str, b: &str) -> bool {
        same_site_as(&Url::parse(a).unwrap(), &Url::parse(b).unwrap())
    }

    #[test]
    fn the_rakazo_front_loads_in_place_and_other_sites_do_not() {
        assert!(site("https://btd.gbwang.me", "https://btd.gbwang.me/#agents"));
        assert!(site("https://btd.gbwang.me", "https://agents.gbwang.me/app/x"));
        assert!(site("https://btd.gbwang.me", "https://btd.gbwang.me:8443/"));
        assert!(!site("https://btd.gbwang.me", "https://a.hax429.me/"));
        assert!(!site("https://btd.gbwang.me", "http://agents.gbwang.me/"));
        assert!(!site("https://btd.gbwang.me", "https://gbwang.me.evil.test/"));
        assert!(site("http://127.0.0.1:5173", "http://127.0.0.1:3001/"));
        assert!(!site("http://127.0.0.1:5173", "http://localhost:3001/"));
    }
}
