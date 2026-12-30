use sf_core::PrivacyBlocklist;
use sf_helper::args::{ParseOutcome, parse_args, usage};
use sf_helper::contract::{RequestScreenDryRun, composite_dry_run};
use sf_helper::frames::list_composite_frames;
use sf_helper::privacy::load_privacy_rules;
use sf_helper::HELPER_VERSION;

#[cfg(target_os = "macos")]
use sf_helper::mac as platform;

#[cfg(not(target_os = "macos"))]
mod platform {
    use sf_core::PrivacyBlocklist;

    use sf_helper::contract::{
        AppListing, CompositeResult, FrontApp, ShieldDryRun, WatchDryRun, build_heartbeat,
        screenshots_dry_run,
    };

    fn unsupported() -> ! {
        fail("this helper build only supports macOS", 1);
    }

    pub fn run_installed_apps() {
        let apps: Vec<AppListing> = Vec::new();
        super::emit_json(&apps);
    }

    pub fn run_list_apps() {
        let apps: Vec<AppListing> = Vec::new();
        super::emit_json(&apps);
    }

    pub fn shield(
        apps: &[String],
        allow: &[String],
        _allow_specified: bool,
        block_all: bool,
        _exempt_extra: &[String],
        dry_run: bool,
    ) {
        if !dry_run {
            unsupported();
        }
        let mut sorted_apps = apps.to_vec();
        sorted_apps.sort();
        let mut sorted_allow = allow.to_vec();
        sorted_allow.sort();
        super::emit_json(&ShieldDryRun {
            dry_run: true,
            apps: sorted_apps,
            allow: sorted_allow,
            block_all,
            targets: Vec::new(),
        });
    }

    pub fn watch(_apps: &[String], dry_run: bool) {
        if !dry_run {
            unsupported();
        }
        super::emit_json(&WatchDryRun {
            dry_run: true,
            front: None,
            name: None,
        });
    }

    pub fn screenshots(
        dir: &str,
        rules: &PrivacyBlocklist,
        rules_path: Option<&str>,
        dry_run: bool,
    ) -> Result<(), String> {
        if !dry_run {
            unsupported();
        }
        let heartbeat = build_heartbeat(
            "1970-01-01T00:00:00.000Z".to_string(),
            None::<FrontApp<'_>>,
            None,
            0.0,
            false,
            rules,
        );
        super::emit_json(&screenshots_dry_run(dir, rules_path, rules, heartbeat));
        Ok(())
    }

    pub fn composite(_dir: &str, _out: &str) -> Result<CompositeResult, String> {
        unsupported();
    }

    pub fn request_screen() -> i32 {
        unsupported();
    }
}

fn fail(message: &str, code: i32) -> ! {
    eprintln!("sffocuswatch: {message}");
    std::process::exit(code);
}

fn emit_json<T: serde::Serialize>(value: &T) {
    if let Ok(text) = serde_json::to_string(value) {
        println!("{text}");
    }
}

fn main() {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let parsed = match parse_args(&arguments) {
        ParseOutcome::Version => {
            println!("sffocuswatch {HELPER_VERSION}");
            return;
        }
        ParseOutcome::Help => {
            println!("{}", usage());
            return;
        }
        ParseOutcome::Run(parsed) => parsed,
    };

    match parsed.command.as_str() {
        "installed-apps" => platform::run_installed_apps(),
        "list-apps" => platform::run_list_apps(),
        "shield" => platform::shield(
            &parsed.apps,
            &parsed.allow,
            parsed.allow_specified,
            parsed.block_all,
            &parsed.exempt,
            parsed.dry_run,
        ),
        "watch" => platform::watch(&parsed.apps, parsed.dry_run),
        "screenshots" => {
            let Some(dir) = parsed.screenshots_dir.as_deref().filter(|dir| !dir.is_empty()) else {
                fail("--screenshots requires a directory", 2);
            };
            let rules = match parsed.privacy_rules_path.as_deref() {
                Some(path) => match load_privacy_rules(path) {
                    Some(rules) => rules,
                    None => fail(&format!("failed to load privacy rules at {path}"), 2),
                },
                None => PrivacyBlocklist::default(),
            };
            if let Err(message) = platform::screenshots(
                dir,
                &rules,
                parsed.privacy_rules_path.as_deref(),
                parsed.dry_run,
            ) {
                fail(&message, 1);
            }
        }
        "composite" => {
            let Some(dir) = parsed.composite_dir.as_deref().filter(|dir| !dir.is_empty()) else {
                fail("composite requires --dir and --out", 2);
            };
            let Some(out) = parsed.composite_out.as_deref().filter(|out| !out.is_empty()) else {
                fail("composite requires --dir and --out", 2);
            };
            if parsed.dry_run {
                let frames = list_composite_frames(dir);
                emit_json(&composite_dry_run(dir, out, &frames));
            } else {
                match platform::composite(dir, out) {
                    Ok(result) => emit_json(&result),
                    Err(message) => fail(&message, 1),
                }
            }
        }
        "request-screen" => {
            if parsed.dry_run {
                emit_json(&RequestScreenDryRun {
                    dry_run: true,
                    mode: "request-screen",
                    would_prompt: true,
                });
            } else {
                std::process::exit(platform::request_screen());
            }
        }
        "" => fail(&usage(), 2),
        other => fail(&format!("unknown command \"{other}\"\n{}", usage()), 2),
    }
}
