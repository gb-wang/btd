//! The owner's own sites open inside btd instead of the default browser: today p.hax429.me,
//! the owner's public tools, which bots link to from the Agents tab. The viewer's browser adds
//! `BtdAgent/<version>` to its user agent, so those sites can tell they are shown in btd.
//! btd's own windows keep the web view's usual user agent.
//!
//! On the Mac the viewer is one window, reused for each link. It loads whatever it is sent to,
//! as a browser would, and sends links that ask for a new window to the default browser unless
//! they are in-app sites. On iOS it is a sheet over btd (gen/apple/Sources/btd-shell/InAppBrowser.swift)
//! with Done and Open in Safari; there, links to other sites open in Safari.

use tauri::{AppHandle, Runtime, Url};

/// Sites that open inside btd.
pub const IN_APP_HOSTS: &[&str] = &["p.hax429.me"];
/// The token in the viewer's user agent.
pub const AGENT_TOKEN: &str = concat!("BtdAgent/", env!("CARGO_PKG_VERSION"));

pub fn in_app(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|host| IN_APP_HOSTS.contains(&host))
}

#[cfg(desktop)]
const LABEL: &str = "web";

/// WebKit's own user agent on the Mac, as btd's windows send it, with the token after it.
#[cfg(desktop)]
fn user_agent() -> String {
    format!("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) {AGENT_TOKEN}")
}

#[cfg(desktop)]
pub fn is_viewer(label: &str) -> bool {
    label == LABEL
}

/// Opens `url` in the viewer, or sends it there if the viewer is open.
#[cfg(desktop)]
pub fn open<R: Runtime>(app: &AppHandle<R>, url: Url) {
    use tauri::webview::NewWindowResponse;
    use tauri::{ActivationPolicy, Manager, WebviewUrl, WebviewWindowBuilder};
    let app = app.clone();
    // Off the web view's own callback, so building a window never waits on itself.
    std::thread::spawn(move || {
        if let Some(viewer) = app.get_webview_window(LABEL) {
            let _ = viewer.navigate(url);
            let _ = viewer.unminimize();
            let _ = viewer.show();
            let _ = viewer.set_focus();
            return;
        }
        let _ = app.set_activation_policy(ActivationPolicy::Regular);
        let windows = app.clone();
        let built = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(url))
            .title("btd")
            .inner_size(1100.0, 800.0)
            .min_inner_size(480.0, 400.0)
            .user_agent(&user_agent())
            .on_document_title_changed(|window, title| {
                let _ = window.set_title(if title.is_empty() { "btd" } else { &title });
            })
            .on_new_window(move |url, _| {
                if in_app(&url) {
                    if let Some(viewer) = windows.get_webview_window(LABEL) {
                        let _ = viewer.navigate(url);
                    }
                } else {
                    crate::open_externally(&url);
                }
                NewWindowResponse::Deny
            })
            .build();
        if let Ok(viewer) = built {
            let _ = viewer.set_focus();
        }
    });
}

#[cfg(target_os = "ios")]
extern "C" {
    /// gen/apple/Sources/btd-shell/InAppBrowser.swift.
    fn btd_open_in_app(url: *const std::ffi::c_char, agent: *const std::ffi::c_char, hosts: *const std::ffi::c_char);
}

#[cfg(target_os = "ios")]
pub fn open<R: Runtime>(_app: &AppHandle<R>, url: Url) {
    let (Ok(url), Ok(agent), Ok(hosts)) = (
        std::ffi::CString::new(url.as_str()),
        std::ffi::CString::new(AGENT_TOKEN),
        std::ffi::CString::new(IN_APP_HOSTS.join(",")),
    ) else {
        return;
    };
    // The Swift side copies the strings before it returns.
    unsafe { btd_open_in_app(url.as_ptr(), agent.as_ptr(), hosts.as_ptr()) }
}

#[cfg(all(mobile, not(target_os = "ios")))]
pub fn open<R: Runtime>(_app: &AppHandle<R>, _url: Url) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_owners_sites_over_https_open_in_app() {
        let url = |s: &str| Url::parse(s).unwrap();
        assert!(in_app(&url("https://p.hax429.me/chats")));
        assert!(!in_app(&url("http://p.hax429.me/chats")));
        assert!(!in_app(&url("https://a.hax429.me/app")));
        assert!(!in_app(&url("https://p.hax429.me.example.com/")));
        assert!(AGENT_TOKEN.starts_with("BtdAgent/"));
    }
}
