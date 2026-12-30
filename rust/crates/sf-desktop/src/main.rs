//! Desktop shell for the Rust rewrite: windows, tray, shortcuts, blocking,
//! and the helper bridge (GTD-404+).

use sf_core::{
    create_local_store, ensure_sample_data, today_key, JsonFileStorageAdapter, Timestamp, Workspace,
};
use sf_ui::SfApp;
use std::path::PathBuf;

fn default_data_path() -> PathBuf {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    home.join("Library")
        .join("Application Support")
        .join("superfocus-clone")
        .join("store.json")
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
    let app = SfApp::new(workspace);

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
