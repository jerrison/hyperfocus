//! Desktop shell for the Rust rewrite: windows, tray, shortcuts, blocking,
//! and the helper bridge (GTD-404+).

use sf_core::{
    create_local_store, ensure_sample_data, today_key, JsonFileStorageAdapter, Timestamp, Workspace,
};
use sf_desktop::app::DesktopApp;
use sf_desktop::audio::RodioAudio;
use sf_ui::SfApp;
use std::path::PathBuf;

fn fallback_home() -> PathBuf {
    std::env::home_dir()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| PathBuf::from("/"))
}

fn user_data_dir_for(platform: &str, get: impl Fn(&str) -> Option<std::ffi::OsString>) -> PathBuf {
    let get_path = |name: &str| {
        get(name)
            .map(PathBuf::from)
            .filter(|path| !path.as_os_str().is_empty())
    };
    if let Some(override_dir) = get_path("SUPERFOCUS_USER_DATA_DIR") {
        return override_dir;
    }
    match platform {
        "macos" => {
            let home = get_path("HOME").unwrap_or_else(fallback_home);
            home.join("Library")
                .join("Application Support")
                .join("superfocus-clone")
        }
        "windows" => {
            let base = get_path("APPDATA").unwrap_or_else(|| {
                get_path("USERPROFILE")
                    .unwrap_or_else(fallback_home)
                    .join("AppData")
                    .join("Roaming")
            });
            base.join("superfocus-clone")
        }
        _ => {
            let base = get_path("XDG_CONFIG_HOME").unwrap_or_else(|| {
                get_path("HOME")
                    .unwrap_or_else(fallback_home)
                    .join(".config")
            });
            base.join("superfocus-clone")
        }
    }
}

fn user_data_dir() -> PathBuf {
    user_data_dir_for(std::env::consts::OS, |name| std::env::var_os(name))
}

fn default_data_path() -> PathBuf {
    user_data_dir().join("store.json")
}

fn parse_data_path() -> PathBuf {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--data" {
            if let Some(path) = args.next() {
                return PathBuf::from(path);
            }
        } else if let Some(path) = arg.strip_prefix("--data=") {
            return PathBuf::from(path);
        }
    }
    default_data_path()
}

fn main() -> eframe::Result<()> {
    if std::env::args().any(|arg| arg == "--version" || arg == "-V") {
        println!("sf-desktop {}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }

    let data_path = parse_data_path();
    let adapter = JsonFileStorageAdapter::from_path(&data_path);
    let store = create_local_store(adapter);
    let today = today_key();
    if let Err(error) = ensure_sample_data(&store, &today, &Timestamp::now()) {
        eprintln!("failed to seed {}: {error}", data_path.display());
    }
    let workspace = match Workspace::open(store, today) {
        Ok(workspace) => workspace,
        Err(error) => {
            eprintln!("failed to open {}: {error}", data_path.display());
            std::process::exit(1);
        }
    };
    let app = SfApp::new(workspace)
        .with_live_today()
        .with_detached_windows()
        .with_journal_host(Box::new(sf_desktop::journal::NativeJournalHost::new()))
        .with_audio(Box::new(RodioAudio::new()));
    let app = DesktopApp::new(app);
    if let Some(url) = sf_desktop::native::deep_link_from_args(std::env::args().skip(1)) {
        sf_desktop::native::push_deep_link(&url);
    }

    let options = eframe::NativeOptions {
        viewport: eframe::egui::ViewportBuilder::default()
            .with_inner_size([1440.0, 900.0])
            .with_min_inner_size([960.0, 640.0])
            .with_title("Superfocus"),
        ..Default::default()
    };
    eframe::run_native(
        "Superfocus",
        options,
        Box::new(|_cc| Ok(Box::new(app))),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn resolver(values: &[(&str, &str)]) -> impl Fn(&str) -> Option<std::ffi::OsString> {
        let map: HashMap<String, std::ffi::OsString> = values
            .iter()
            .map(|(key, value)| (key.to_string(), std::ffi::OsString::from(value)))
            .collect();
        move |name| map.get(name).cloned()
    }

    #[test]
    fn user_data_dir_honors_override_on_every_platform() {
        for platform in ["macos", "windows", "linux"] {
            let dir = user_data_dir_for(
                platform,
                resolver(&[
                    ("SUPERFOCUS_USER_DATA_DIR", "/tmp/custom"),
                    ("HOME", "/Users/maya"),
                    ("APPDATA", "C:\\Users\\maya\\AppData\\Roaming"),
                    ("XDG_CONFIG_HOME", "/home/maya/.config"),
                ]),
            );
            assert_eq!(dir, PathBuf::from("/tmp/custom"), "{platform}");
        }
    }

    #[test]
    fn user_data_dir_treats_empty_env_values_as_unset() {
        let win = user_data_dir_for(
            "windows",
            resolver(&[("APPDATA", ""), ("USERPROFILE", "C:\\Users\\maya")]),
        );
        assert_eq!(
            win,
            PathBuf::from("C:\\Users\\maya")
                .join("AppData")
                .join("Roaming")
                .join("superfocus-clone")
        );
        let mac = user_data_dir_for("macos", resolver(&[("HOME", "")]));
        assert!(!mac.is_relative());
        assert!(mac
            .to_string_lossy()
            .ends_with("Library/Application Support/superfocus-clone"));
        let linux = user_data_dir_for(
            "linux",
            resolver(&[("HOME", ""), ("XDG_CONFIG_HOME", "")]),
        );
        assert!(!linux.is_relative());
        assert!(linux.to_string_lossy().ends_with(".config/superfocus-clone"));
        let xdg = user_data_dir_for(
            "linux",
            resolver(&[("HOME", ""), ("XDG_CONFIG_HOME", "/tmp/config")]),
        );
        assert_eq!(xdg, PathBuf::from("/tmp/config/superfocus-clone"));
    }

    #[test]
    fn user_data_dir_matches_electron_app_data_paths() {
        let mac = user_data_dir_for("macos", resolver(&[("HOME", "/Users/maya")]));
        assert_eq!(
            mac,
            PathBuf::from("/Users/maya/Library/Application Support/superfocus-clone")
        );
        let win = user_data_dir_for(
            "windows",
            resolver(&[("APPDATA", "C:\\Users\\maya\\AppData\\Roaming")]),
        );
        assert_eq!(
            win,
            PathBuf::from("C:\\Users\\maya\\AppData\\Roaming").join("superfocus-clone")
        );
        let linux = user_data_dir_for("linux", resolver(&[("HOME", "/home/maya")]));
        assert_eq!(linux, PathBuf::from("/home/maya/.config/superfocus-clone"));
        let linux_xdg = user_data_dir_for(
            "linux",
            resolver(&[("HOME", "/home/maya"), ("XDG_CONFIG_HOME", "/tmp/config")]),
        );
        assert_eq!(linux_xdg, PathBuf::from("/tmp/config/superfocus-clone"));
        let empty_override = user_data_dir_for(
            "linux",
            resolver(&[("SUPERFOCUS_USER_DATA_DIR", ""), ("HOME", "/home/maya")]),
        );
        assert_eq!(
            empty_override,
            PathBuf::from("/home/maya/.config/superfocus-clone")
        );
        let win_profile = user_data_dir_for("windows", resolver(&[("USERPROFILE", "C:\\Users\\maya")]));
        assert_eq!(
            win_profile,
            PathBuf::from("C:\\Users\\maya")
                .join("AppData")
                .join("Roaming")
                .join("superfocus-clone")
        );
    }
}
