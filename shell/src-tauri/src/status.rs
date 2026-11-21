//! The title beside btd's menu bar icon: the project timer, counting, and the next meeting as
//! it comes close. The main window sends `btd-shell://status?value=<json>` whenever the timer
//! or the day's events change (web/src/ui/menubar-status.tsx); this counts the seconds and
//! picks the meeting itself once a second, so the title stays right while the page sleeps.

use serde::Deserialize;
use std::sync::Mutex;
use tauri::{AppHandle, Runtime, Url};

#[derive(Deserialize, Default, Clone, Debug, PartialEq)]
pub struct Status {
    #[serde(default)]
    timer: Option<Timer>,
    #[serde(default)]
    meetings: Vec<Meeting>,
}

/// Running: counting from `since` (milliseconds since 1970). Paused: `seconds` worked.
#[derive(Deserialize, Clone, Debug, PartialEq)]
struct Timer {
    running: bool,
    #[serde(default)]
    since: f64,
    #[serde(default)]
    seconds: f64,
    #[serde(default)]
    label: String,
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
struct Meeting {
    title: String,
    start: f64,
    end: f64,
}

/// A meeting shows from this long before it starts. With the timer on, only from SOON.
const AHEAD_MS: f64 = 60.0 * 60_000.0;
const SOON_MS: f64 = 10.0 * 60_000.0;
const TITLE_CHARS: usize = 18;

static STATE: Mutex<Status> = Mutex::new(Status { timer: None, meetings: Vec::new() });

fn clock(seconds: f64) -> String {
    let s = seconds.max(0.0) as u64;
    if s >= 3600 { format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60) } else { format!("{}:{:02}", s / 60, s % 60) }
}

fn short(title: &str) -> String {
    let title = title.trim();
    if title.chars().count() <= TITLE_CHARS { title.to_string() } else { format!("{}…", title.chars().take(TITLE_CHARS - 1).collect::<String>().trim_end()) }
}

/// "in 12m", "in 1h 5m", "now".
fn until(ms: f64) -> String {
    if ms <= 0.0 {
        return "now".into();
    }
    let m = (ms / 60_000.0).ceil() as u64;
    if m < 60 { format!("in {m}m") } else if m % 60 == 0 { format!("in {}h", m / 60) } else { format!("in {}h {}m", m / 60, m % 60) }
}

/// What the menu bar says at `now` (milliseconds); empty for just the icon.
pub fn title(status: &Status, now: f64) -> String {
    let mut parts = Vec::new();
    if let Some(t) = &status.timer {
        let seconds = if t.running { (now - t.since) / 1000.0 } else { t.seconds };
        let label = if t.label.is_empty() { String::new() } else { format!("{} ", t.label) };
        parts.push(format!("{}{label}{}", if t.running { "" } else { "⏸ " }, clock(seconds)));
    }
    let reach = if status.timer.is_some() { SOON_MS } else { AHEAD_MS };
    if let Some(m) = status.meetings.iter().filter(|m| m.end > now && m.start - now <= reach).min_by(|a, b| a.start.total_cmp(&b.start)) {
        parts.push(format!("{} {}", short(&m.title), until(m.start - now)));
    }
    parts.join(" · ")
}

/// A status link from the page. Anything that does not read as one changes nothing.
pub fn handle(url: &Url) {
    let Some((_, value)) = url.query_pairs().find(|(k, _)| k == "value") else { return };
    if let Ok(status) = serde_json::from_str::<Status>(&value) {
        if let Ok(mut state) = STATE.lock() {
            *state = status;
        }
    }
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

/// Sets the tray's title once a second, when it changes.
pub fn watch<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut shown = String::new();
        loop {
            let next = STATE.lock().map(|s| title(&s, now_ms())).unwrap_or_default();
            if next != shown {
                shown = next.clone();
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if let Some(tray) = handle.tray_by_id("btd") {
                        let _ = tray.set_title(if next.is_empty() { None } else { Some(next.as_str()) });
                    }
                });
            }
            // Wake near the turn of the second, so the count ticks evenly.
            let ms = 1000 - (now_ms() as u64 % 1000);
            std::thread::sleep(std::time::Duration::from_millis(ms.max(50)));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: f64 = 60_000.0;

    fn status(json: &str) -> Status {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn the_timer_counts_and_a_pause_holds() {
        let s = status(r#"{"timer":{"running":true,"since":0,"seconds":0,"label":"BTD"},"meetings":[]}"#);
        assert_eq!(title(&s, 25.0 * MIN + 13_000.0), "BTD 25:13");
        assert_eq!(title(&s, 62.0 * MIN + 5_000.0), "BTD 1:02:05");
        let p = status(r#"{"timer":{"running":false,"since":0,"seconds":90,"label":""}}"#);
        assert_eq!(title(&p, 1e12), "⏸ 1:30");
        assert_eq!(title(&Status::default(), 0.0), "");
    }

    #[test]
    fn a_meeting_shows_as_it_comes_close() {
        let m = r#"[{"title":"Synthetic planning with a long name","start":3600000,"end":5400000},{"title":"Later","start":9900000,"end":10800000}]"#;
        let s = status(&format!(r#"{{"timer":null,"meetings":{m}}}"#));
        assert_eq!(title(&s, 0.0), "Synthetic plannin… in 1h");
        assert_eq!(title(&s, 3600000.0 - 12.0 * MIN), "Synthetic plannin… in 12m");
        assert_eq!(title(&s, 3600000.0 + MIN), "Synthetic plannin… now");
        // Over, and the next is more than an hour off.
        assert_eq!(title(&s, 5400000.0), "");
        // With the timer on, only the last ten minutes.
        let t = status(&format!(r#"{{"timer":{{"running":true,"since":0,"label":"BTD"}},"meetings":{m}}}"#));
        assert_eq!(title(&t, 3600000.0 - 12.0 * MIN), "BTD 48:00");
        assert_eq!(title(&t, 3600000.0 - 5.0 * MIN), "BTD 55:00 · Synthetic plannin… in 5m");
    }

    #[test]
    fn only_a_status_link_changes_it() {
        handle(&Url::parse("btd-shell://status?value=not-json").unwrap());
        handle(&Url::parse("btd-shell://status?value=%7B%22timer%22%3Anull%7D").unwrap());
        assert_eq!(*STATE.lock().unwrap(), Status::default());
    }
}
