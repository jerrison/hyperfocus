//! Parses `superfocus://` deep links into a resolved intent, matching
//! `resolveMobileIntent` in `packages/core/src/mobile.ts` for the URL form.

use crate::domain::DateKey;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MobileTab {
    Calendar,
    Tasks,
    Coach,
    Journal,
    Stats,
    Focus,
    Settings,
    Blocking,
    Braindump,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FocusAction {
    Pause,
    End,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MobileIntentResult {
    pub tab: Option<MobileTab>,
    pub open_block: Option<(String, Option<DateKey>)>,
    pub brain_dump_text: Option<String>,
    pub toggle_habit_id: Option<String>,
    pub start_focus_block_id: Option<String>,
    pub open_task_id: Option<String>,
    pub focus_action: Option<FocusAction>,
    pub quick_add: bool,
    pub open_report_id: Option<String>,
}

const TAB_NAMES: &[(&str, MobileTab)] = &[
    ("calendar", MobileTab::Calendar),
    ("tasks", MobileTab::Tasks),
    ("coach", MobileTab::Coach),
    ("journal", MobileTab::Journal),
    ("stats", MobileTab::Stats),
    ("focus", MobileTab::Focus),
    ("settings", MobileTab::Settings),
    ("blocking", MobileTab::Blocking),
    ("braindump", MobileTab::Braindump),
];

fn as_tab(value: &str) -> Option<MobileTab> {
    TAB_NAMES.iter().find(|(name, _)| *name == value).map(|(_, tab)| *tab)
}

/// Accepts only a real calendar date in `YYYY-MM-DD` form; `2026-02-31` is null.
fn as_date_key(value: Option<&str>) -> Option<DateKey> {
    let value = value?;
    DateKey::new(value.to_string()).ok()
}

fn safe_decode(value: &str) -> String {
    percent_decode(value).unwrap_or_else(|| value.to_string())
}

/// Minimal percent-decoder matching `decodeURIComponent`: invalid escapes fail
/// and leave the raw text in place, as the TypeScript parser does.
fn percent_decode(value: &str) -> Option<String> {
    let bytes = value.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = value.get(i + 1..i + 3)?;
            let byte = u8::from_str_radix(hex, 16).ok()?;
            out.push(byte);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
        if name == key {
            return Some(value.replace('+', " "));
        }
    }
    None
}

pub fn resolve_mobile_url(url: &str) -> MobileIntentResult {
    let mut result = MobileIntentResult::default();
    let trimmed = url.trim();
    let Some(without_scheme) = trimmed.strip_prefix("superfocus://") else {
        return result;
    };
    let (path_part, query_part) = without_scheme.split_once('?').unwrap_or((without_scheme, ""));
    let segments: Vec<&str> = path_part.split('/').filter(|s| !s.is_empty()).collect();
    let head = segments.first().copied().unwrap_or("");
    let second = segments.get(1).copied();
    match head {
        "block" if second.is_some() => {
            result.tab = Some(MobileTab::Calendar);
            let date = query_param(query_part, "date");
            result.open_block = Some((safe_decode(second.unwrap_or("")), as_date_key(date.as_deref())));
        }
        "focus" if matches!(second, Some("pause") | Some("end")) => {
            result.tab = Some(MobileTab::Focus);
            result.focus_action = Some(if second == Some("pause") { FocusAction::Pause } else { FocusAction::End });
        }
        "focus" if second.is_some() => {
            result.tab = Some(MobileTab::Focus);
            result.start_focus_block_id = Some(safe_decode(second.unwrap_or("")));
        }
        "habit" if second.is_some() => {
            result.tab = Some(MobileTab::Tasks);
            result.toggle_habit_id = Some(safe_decode(second.unwrap_or("")));
        }
        "task" if second.is_some() => {
            result.tab = Some(MobileTab::Tasks);
            result.open_task_id = Some(safe_decode(second.unwrap_or("")));
        }
        "braindump" => {
            result.tab = Some(MobileTab::Braindump);
            result.brain_dump_text = query_param(query_part, "text").map(|text| safe_decode(&text));
        }
        "quick-add" | "quickadd" => result.quick_add = true,
        "report" if second.is_some() => {
            result.tab = Some(MobileTab::Coach);
            result.open_report_id = Some(safe_decode(second.unwrap_or("")));
        }
        "coach" if query_param(query_part, "report").is_some() => {
            result.tab = Some(MobileTab::Coach);
            result.open_report_id = query_param(query_part, "report").map(|text| safe_decode(&text));
        }
        other => result.tab = as_tab(other),
    }
    result
}
