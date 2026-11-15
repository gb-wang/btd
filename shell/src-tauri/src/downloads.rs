//! Where the Mac shell saves downloads: ~/Downloads, or the folder chosen in btd › Settings ›
//! General › Downloads. Downloads save straight there, without asking each time; a name
//! that is taken gets " (2)", " (3)" and so on. The choice lives in a file of the shell's own,
//! so the page never touches the disk; it asks with btd-shell://downloads links and hears back
//! through the `btd:downloads` and `btd:downloaded` DOM events.

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime};

fn setting_file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join("downloads-folder"))
}

pub fn default_folder<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    app.path().download_dir().unwrap_or_else(|_| PathBuf::from("/tmp"))
}

/// The chosen folder, if it is set and still a folder; otherwise ~/Downloads.
pub fn folder<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    chosen(app).unwrap_or_else(|| default_folder(app))
}

fn chosen<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let text = std::fs::read_to_string(setting_file(app)?).ok()?;
    let path = PathBuf::from(text.trim());
    (path.is_absolute() && path.is_dir()).then_some(path)
}

/// Saves the folder, or clears it with `None`. Only an existing absolute folder is kept.
pub fn set<R: Runtime>(app: &AppHandle<R>, path: Option<&Path>) -> Result<(), String> {
    let file = setting_file(app).ok_or("No config folder")?;
    match path {
        None => {
            let _ = std::fs::remove_file(file);
            Ok(())
        }
        Some(path) if path.is_absolute() && path.is_dir() => {
            if let Some(dir) = file.parent() {
                std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            }
            std::fs::write(file, path.to_string_lossy().as_bytes()).map_err(|e| e.to_string())
        }
        Some(_) => Err("Not a folder".into()),
    }
}

/// The page's view of the setting, as a JS object literal for a DOM event.
pub fn state<R: Runtime>(app: &AppHandle<R>, error: Option<&str>) -> String {
    let current = folder(app);
    let fallback = default_folder(app);
    format!(
        "{{ folder: {}, defaultFolder: {}, custom: {}, error: {} }}",
        js_string(&current.to_string_lossy()),
        js_string(&fallback.to_string_lossy()),
        chosen(app).is_some(),
        error.map(js_string).unwrap_or_else(|| "null".into()),
    )
}

/// The name a download asked for. WebKit's default destination is ~/Downloads, already
/// numbered against what is there; that number means nothing in another folder.
pub fn requested_name(default_folder: &Path, folder: &Path, proposed: &Path) -> String {
    let name = proposed.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if folder == default_folder {
        return name;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name.as_str(), ""),
    };
    if let Some(open) = stem.rfind(" (") {
        let number = &stem[open + 2..];
        if number.ends_with(')') && number[..number.len() - 1].chars().all(|c| c.is_ascii_digit()) && number.len() > 1 {
            let original = format!("{}{ext}", &stem[..open]);
            if default_folder.join(&original).exists() {
                return original;
            }
        }
    }
    name
}

/// `name` in `folder`, with " (n)" before the extension when the name is taken.
pub fn free_path(folder: &Path, name: &str) -> PathBuf {
    let name = Path::new(name).file_name().map(|n| n.to_string_lossy().into_owned()).filter(|n| !n.is_empty()).unwrap_or_else(|| "download".into());
    let first = folder.join(&name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name.as_str(), ""),
    };
    (2..10_000).map(|n| folder.join(format!("{stem} ({n}){ext}"))).find(|p| !p.exists()).unwrap_or(first)
}

/// Asks for a folder with the Mac's own picker. `None` when cancelled.
pub fn choose(start: &Path) -> Option<PathBuf> {
    let script = format!(
        "POSIX path of (choose folder with prompt \"Save btd downloads to\" default location (POSIX file {}))",
        apple_string(&start.to_string_lossy())
    );
    let out = std::process::Command::new("/usr/bin/osascript").args(["-e", &script]).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() {
        return None;
    }
    let trimmed = text.trim_end_matches('/');
    Some(PathBuf::from(if trimmed.is_empty() { "/" } else { trimmed }))
}

pub fn js_string(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 || c == '\u{2028}' || c == '\u{2029}' || c == '<' => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn apple_string(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_taken_name_gets_a_number_before_its_extension() {
        let dir = std::env::temp_dir().join(format!("btd-downloads-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(free_path(&dir, "notes.md"), dir.join("notes.md"));
        std::fs::write(dir.join("notes.md"), "").unwrap();
        assert_eq!(free_path(&dir, "notes.md"), dir.join("notes (2).md"));
        std::fs::write(dir.join("notes (2).md"), "").unwrap();
        assert_eq!(free_path(&dir, "notes.md"), dir.join("notes (3).md"));
        std::fs::write(dir.join("README"), "").unwrap();
        assert_eq!(free_path(&dir, "README"), dir.join("README (2)"));
        assert_eq!(free_path(&dir, "../../etc/passwd"), dir.join("passwd"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn webkits_numbering_for_downloads_is_dropped_in_another_folder() {
        let base = std::env::temp_dir().join(format!("btd-downloads-name-{}", std::process::id()));
        let (downloads, other) = (base.join("Downloads"), base.join("Other"));
        std::fs::create_dir_all(&downloads).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(downloads.join("notes.md"), "").unwrap();
        assert_eq!(requested_name(&downloads, &other, &downloads.join("notes (1).md")), "notes.md");
        assert_eq!(requested_name(&downloads, &downloads, &downloads.join("notes (1).md")), "notes (1).md");
        assert_eq!(requested_name(&downloads, &other, &downloads.join("plan (2).md")), "plan (2).md");
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn strings_reach_the_page_as_inert_literals() {
        assert_eq!(js_string("a\"b\\c"), "\"a\\\"b\\\\c\"");
        assert_eq!(js_string("</script>\n"), "\"\\u003c/script>\\u000a\"");
    }
}
