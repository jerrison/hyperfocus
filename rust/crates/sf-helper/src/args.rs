use crate::HELPER_VERSION;

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct ParsedArgs {
    pub command: String,
    pub apps: Vec<String>,
    pub allow: Vec<String>,
    pub allow_specified: bool,
    pub block_all: bool,
    pub exempt: Vec<String>,
    pub dry_run: bool,
    pub screenshots_dir: Option<String>,
    pub privacy_rules_path: Option<String>,
    pub composite_dir: Option<String>,
    pub composite_out: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParseOutcome {
    Run(ParsedArgs),
    Version,
    Help,
}

pub fn split_list(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(|item| item.trim().to_lowercase())
        .filter(|item| !item.is_empty())
        .collect()
}

pub fn parse_args(arguments: &[String]) -> ParseOutcome {
    let mut parsed = ParsedArgs::default();
    let mut index = 0;
    while index < arguments.len() {
        let arg = arguments[index].as_str();
        match arg {
            "--apps" => {
                index += 1;
                if index < arguments.len() {
                    parsed.apps = split_list(&arguments[index]);
                }
            }
            "--allow" => {
                parsed.allow_specified = true;
                index += 1;
                if index < arguments.len() {
                    parsed.allow = split_list(&arguments[index]);
                }
            }
            "--block-all" => parsed.block_all = true,
            "--exempt" => {
                index += 1;
                if index < arguments.len() {
                    parsed.exempt = split_list(&arguments[index]);
                }
            }
            "--screenshots" => {
                if parsed.command.is_empty() {
                    parsed.command = "screenshots".to_string();
                }
                index += 1;
                if index < arguments.len() {
                    parsed.screenshots_dir = Some(arguments[index].clone());
                }
            }
            "--privacy-rules" => {
                index += 1;
                if index < arguments.len() {
                    parsed.privacy_rules_path = Some(arguments[index].clone());
                }
            }
            "--dir" => {
                index += 1;
                if index < arguments.len() {
                    parsed.composite_dir = Some(arguments[index].clone());
                }
            }
            "--out" => {
                index += 1;
                if index < arguments.len() {
                    parsed.composite_out = Some(arguments[index].clone());
                }
            }
            "--dry-run" => parsed.dry_run = true,
            "--version" | "-v" => return ParseOutcome::Version,
            "--help" | "-h" => return ParseOutcome::Help,
            _ => {
                if parsed.command.is_empty() && !arg.starts_with('-') {
                    parsed.command = arg.to_string();
                }
            }
        }
        index += 1;
    }
    ParseOutcome::Run(parsed)
}

pub fn usage() -> String {
    format!(
        "sffocuswatch {HELPER_VERSION}\n\
         Usage:\n\
         \x20 sffocuswatch installed-apps\n\
         \x20 sffocuswatch list-apps\n\
         \x20 sffocuswatch shield --apps <bundleIds> [--allow <bundleIds>] [--block-all] [--exempt <bundleIds>] [--dry-run]\n\
         \x20 sffocuswatch watch --apps <bundleIds> [--dry-run]\n\
         \x20 sffocuswatch --screenshots <dir> --privacy-rules <file> [--dry-run]\n\
         \x20 sffocuswatch composite --dir <chunkDir> --out <mp4> [--dry-run]\n\
         \x20 sffocuswatch request-screen [--dry-run]\n\
         \x20 sffocuswatch --version"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    fn run(values: &[&str]) -> ParsedArgs {
        match parse_args(&args(values)) {
            ParseOutcome::Run(parsed) => parsed,
            other => panic!("expected run outcome, got {other:?}"),
        }
    }

    #[test]
    fn splits_comma_separated_lists_like_the_swift_helper() {
        assert_eq!(split_list(" Slack , Zoom,, "), vec!["slack".to_string(), "zoom".to_string()]);
        assert_eq!(split_list(""), Vec::<String>::new());
    }

    #[test]
    fn parses_shield_flags() {
        let parsed = run(&[
            "shield",
            "--apps",
            "com.tinyspeck.slackmacgap",
            "--allow",
            "",
            "--exempt",
            "com.example.a",
            "--dry-run",
        ]);
        assert_eq!(parsed.command, "shield");
        assert_eq!(parsed.apps, vec!["com.tinyspeck.slackmacgap".to_string()]);
        assert!(parsed.allow_specified);
        assert!(parsed.allow.is_empty());
        assert_eq!(parsed.exempt, vec!["com.example.a".to_string()]);
        assert!(parsed.dry_run);
        assert!(!parsed.block_all);
    }

    #[test]
    fn screenshots_flag_implies_the_screenshots_command() {
        let parsed = run(&["--screenshots", "/tmp/frames", "--privacy-rules", "/tmp/rules.json", "--dry-run"]);
        assert_eq!(parsed.command, "screenshots");
        assert_eq!(parsed.screenshots_dir.as_deref(), Some("/tmp/frames"));
        assert_eq!(parsed.privacy_rules_path.as_deref(), Some("/tmp/rules.json"));
        assert!(parsed.dry_run);
    }

    #[test]
    fn parses_composite_and_request_screen() {
        let composite = run(&["composite", "--dir", "/tmp/chunk", "--out", "/tmp/chunk.mp4", "--dry-run"]);
        assert_eq!(composite.command, "composite");
        assert_eq!(composite.composite_dir.as_deref(), Some("/tmp/chunk"));
        assert_eq!(composite.composite_out.as_deref(), Some("/tmp/chunk.mp4"));
        assert!(composite.dry_run);

        let request = run(&["request-screen", "--dry-run"]);
        assert_eq!(request.command, "request-screen");
        assert!(request.dry_run);
    }

    #[test]
    fn version_and_help_short_circuit() {
        assert_eq!(parse_args(&args(&["--version"])), ParseOutcome::Version);
        assert_eq!(parse_args(&args(&["shield", "-v"])), ParseOutcome::Version);
        assert_eq!(parse_args(&args(&["-h"])), ParseOutcome::Help);
        assert_eq!(parse_args(&args(&["watch", "--help"])), ParseOutcome::Help);
    }

    #[test]
    fn ignores_unknown_flags_and_later_positional_words() {
        let parsed = run(&["watch", "--bogus", "extra", "--apps", "com.a"]);
        assert_eq!(parsed.command, "watch");
        assert_eq!(parsed.apps, vec!["com.a".to_string()]);
    }

    #[test]
    fn usage_lists_every_subcommand() {
        let text = usage();
        assert!(text.starts_with("sffocuswatch 1.1.0\nUsage:\n"));
        for needle in [
            "installed-apps",
            "list-apps",
            "shield --apps",
            "--allow",
            "--block-all",
            "--exempt",
            "watch --apps",
            "--screenshots",
            "--privacy-rules",
            "composite --dir",
            "request-screen",
            "--version",
        ] {
            assert!(text.contains(needle), "missing {needle}");
        }
    }
}
