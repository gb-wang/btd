//! System notifications for the page (web/src/notifications.ts): rakazo's messages, shown at
//! once, and event and due-date reminders, scheduled ahead with the system so they arrive while the page
//! sleeps or the iPhone app is in the background. The same code runs on macOS and iOS, through
//! UNUserNotificationCenter.
//!
//! The page asks with `btd-shell://notify?show=<json>` (one `{id,title,body,hash}`) and
//! `btd-shell://notify?schedule=<json>` (a list of those with `at`, Unix milliseconds), which
//! replaces every reminder still pending. Only reminders are ever pending, so replacing them
//! clears all pending requests. A notification's identifier carries its route and id, so a
//! click still opens the right place after the shell restarts.
//!
//! Every request asks the system once for permission, and `btd-shell://notify?status` asks what
//! it allows. The answer goes back to the page (Settings › General › Notifications) as
//! `allowed`, `denied`, `undecided` or `refused`, the last with the system's error. "Refused"
//! means the system would not even ask: it does that to a build signed under another identifier
//! than its bundle id (scripts/sign-shell.sh), so no notification can show.

use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AllocAnyThread};
use objc2_foundation::{NSBundle, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotification, UNNotificationPresentationOptions, UNNotificationRequest,
    UNAuthorizationStatus, UNNotificationResponse, UNNotificationSettings, UNNotificationSound, UNNotificationTrigger,
    UNTimeIntervalNotificationTrigger, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use serde::Deserialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use tauri::Url;

/// What a click hands back: the page's route and the notification's id.
type OnClick = Box<dyn Fn(String, String) + Send + Sync>;
static ON_CLICK: OnceLock<OnClick> = OnceLock::new();
/// What the system allows, as JSON for the page.
type OnStatus = Box<dyn Fn(String) + Send + Sync>;
static ON_STATUS: OnceLock<OnStatus> = OnceLock::new();
static ASKED: AtomicBool = AtomicBool::new(false);
const PREFIX: &str = "btd";
/// iOS keeps 64 pending requests.
const MOST: usize = 60;

#[derive(Deserialize)]
struct Note {
    id: String,
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    hash: String,
    /// Unix milliseconds, for a reminder.
    #[serde(default)]
    at: Option<f64>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "BtdNotificationDelegate"]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        /// Shown while btd is in front too; the page already drops what the owner is looking at.
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(&self, _center: &UNUserNotificationCenter, _notification: &UNNotification, handler: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>) {
            handler.call((UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List | UNNotificationPresentationOptions::Sound,));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(&self, _center: &UNUserNotificationCenter, response: &UNNotificationResponse, handler: &block2::DynBlock<dyn Fn()>) {
            let identifier = response.notification().request().identifier().to_string();
            if let (Some((hash, id)), Some(on_click)) = (parse_identifier(&identifier), ON_CLICK.get()) {
                on_click(hash, id);
            }
            handler.call(());
        }
    }
);

impl Delegate {
    fn new() -> Retained<Self> {
        let this = Self::alloc().set_ivars(());
        unsafe { msg_send![super(this), init] }
    }
}

/// The notification centre needs a bundled app; a bare development binary has none and would throw.
fn available() -> bool {
    NSBundle::mainBundle().bundleIdentifier().is_some()
}

/// `btd|<hash>|<id>`. The route is a plain one, so nothing in it can run as script.
fn identifier(note: &Note) -> String {
    let hash = if plain_route(&note.hash) { note.hash.as_str() } else { "" };
    format!("{PREFIX}|{hash}|{}", note.id.replace('|', "-"))
}
fn parse_identifier(identifier: &str) -> Option<(String, String)> {
    let mut parts = identifier.splitn(3, '|');
    if parts.next()? != PREFIX {
        return None;
    }
    Some((parts.next()?.to_string(), parts.next()?.to_string()))
}
pub fn plain_route(hash: &str) -> bool {
    hash.starts_with('#') && hash.len() < 100 && hash.chars().all(|c| c.is_ascii_alphanumeric() || "#/-_".contains(c))
}

/// Sets the delegate that shows notifications while btd is in front and routes their clicks, and
/// where the system's permission goes.
pub fn install(on_click: impl Fn(String, String) + Send + Sync + 'static, on_status: impl Fn(String) + Send + Sync + 'static) {
    if !available() {
        return;
    }
    let _ = ON_CLICK.set(Box::new(on_click));
    let _ = ON_STATUS.set(Box::new(on_status));
    let center = UNUserNotificationCenter::currentNotificationCenter();
    let delegate = Delegate::new();
    center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    // The centre holds its delegate weakly; this one lives as long as the app.
    std::mem::forget(delegate);
}

/// The system asks the owner once; later calls return what they chose.
fn ask(center: &UNUserNotificationCenter) {
    if ASKED.swap(true, Ordering::SeqCst) {
        return;
    }
    let done = block2::RcBlock::new(|granted: Bool, error: *mut NSError| {
        // SAFETY: the system hands a valid NSError or null.
        let error = unsafe { error.as_ref() }.map(|e| format!("{} {}: {}", e.domain(), e.code(), e.localizedDescription()));
        match error {
            // Asked before and still undecided or denied is not an error; a refusal comes with one.
            Some(error) if !granted.as_bool() => report("refused", Some(&error)),
            _ => report(if granted.as_bool() { "allowed" } else { "denied" }, None),
        }
    });
    center.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound, &done);
}

fn report(status: &str, error: Option<&str>) {
    if let Some(on_status) = ON_STATUS.get() {
        on_status(status_json(status, error));
    }
}
fn status_json(status: &str, error: Option<&str>) -> String {
    serde_json::json!({ "status": status, "error": error }).to_string()
}

/// What the system allows now. An answer to `ask` that arrives later replaces it.
fn report_settings(center: &UNUserNotificationCenter) {
    let done = block2::RcBlock::new(|settings: std::ptr::NonNull<UNNotificationSettings>| {
        // SAFETY: the system hands valid settings for the length of the call.
        let status = unsafe { settings.as_ref() }.authorizationStatus();
        report(
            if status == UNAuthorizationStatus::Denied {
                "denied"
            } else if status == UNAuthorizationStatus::NotDetermined {
                "undecided"
            } else {
                "allowed"
            },
            None,
        );
    });
    center.getNotificationSettingsWithCompletionHandler(&done);
}

fn add(center: &UNUserNotificationCenter, note: &Note, trigger: Option<&UNNotificationTrigger>) {
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(&note.title.chars().take(200).collect::<String>()));
    content.setBody(&NSString::from_str(&note.body.chars().take(1000).collect::<String>()));
    content.setSound(Some(&UNNotificationSound::defaultSound()));
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(&identifier(note)), &content, trigger);
    center.addNotificationRequest_withCompletionHandler(&request, None);
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

/// A `btd-shell://notify` request from the page.
pub fn handle(url: &Url) {
    if !available() {
        return;
    }
    let center = UNUserNotificationCenter::currentNotificationCenter();
    ask(&center);
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "status" => report_settings(&center),
            "show" => {
                if let Ok(note) = serde_json::from_str::<Note>(&value) {
                    add(&center, &note, None);
                }
            }
            "schedule" => {
                let Ok(notes) = serde_json::from_str::<Vec<Note>>(&value) else { continue };
                center.removeAllPendingNotificationRequests();
                let now = now_ms();
                for note in notes.iter().filter(|n| n.at.is_some_and(|at| at > now + 1000.0)).take(MOST) {
                    let seconds = (note.at.unwrap_or(now) - now) / 1000.0;
                    let trigger = UNTimeIntervalNotificationTrigger::triggerWithTimeInterval_repeats(seconds, false);
                    add(&center, note, Some(&trigger));
                }
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifiers_carry_a_plain_route_and_the_id() {
        let note = Note { id: "event:a|b".into(), title: "t".into(), body: String::new(), hash: "#calendar".into(), at: None };
        assert_eq!(identifier(&note), "btd|#calendar|event:a-b");
        assert_eq!(parse_identifier("btd|#calendar|event:a-b"), Some(("#calendar".into(), "event:a-b".into())));
        let hostile = Note { hash: "#x';alert(1)//".into(), ..note };
        assert_eq!(identifier(&hostile), "btd||event:a-b");
        assert_eq!(parse_identifier("other|#a|b"), None);
    }

    #[test]
    fn status_is_json_with_an_optional_error() {
        assert_eq!(status_json("allowed", None), r#"{"error":null,"status":"allowed"}"#);
        let refused: serde_json::Value = serde_json::from_str(&status_json("refused", Some("UNErrorDomain 1: \"no\""))).unwrap();
        assert_eq!(refused["error"], "UNErrorDomain 1: \"no\"");
    }
}
