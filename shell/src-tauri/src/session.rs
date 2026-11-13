//! Screen lock and sleep, read by polling the login session (no Objective-C bridge).
//! The page owns the project timer, so the shell only tells it what happened.

use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::string::CFString;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGSessionCopyCurrentDictionary() -> CFDictionaryRef;
}

/// Whether the screen is locked (or the session switched away) right now.
pub fn locked() -> bool {
    unsafe {
        let raw = CGSessionCopyCurrentDictionary();
        if raw.is_null() {
            // No console session: another user is in front of the Mac.
            return true;
        }
        let dictionary: CFDictionary<CFString, CFType> = CFDictionary::wrap_under_create_rule(raw);
        let key = CFString::from_static_string("CGSSessionScreenIsLocked");
        dictionary
            .find(&key)
            .and_then(|value| value.downcast::<CFBoolean>())
            .map(bool::from)
            .unwrap_or(false)
    }
}

pub enum Change {
    /// The Mac locked; `at` is milliseconds since the epoch.
    Away { at: u128 },
    /// The Mac unlocked or woke; `since` is when it went away.
    Back { since: u128 },
}

fn now_ms() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0)
}

/// Polls every two seconds. A pause much longer than that means the Mac slept.
pub fn watch(mut notify: impl FnMut(Change) + Send + 'static) {
    std::thread::spawn(move || {
        let period = Duration::from_secs(2);
        let mut was_locked = locked();
        let mut away_since: Option<u128> = if was_locked { Some(now_ms()) } else { None };
        let mut last = Instant::now();
        let mut last_wall = now_ms();
        loop {
            std::thread::sleep(period);
            let wall = now_ms();
            let slept = last.elapsed() > period * 5 || wall.saturating_sub(last_wall) > (period * 5).as_millis();
            let is_locked = locked();
            if is_locked && !was_locked {
                let at = wall;
                away_since = Some(at);
                notify(Change::Away { at });
            } else if !is_locked && (was_locked || slept) {
                notify(Change::Back { since: away_since.take().unwrap_or(last_wall) });
            }
            was_locked = is_locked;
            last = Instant::now();
            last_wall = wall;
        }
    });
}
