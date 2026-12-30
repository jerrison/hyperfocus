//! Best-effort journal importers and deduplicated store import.
//!
//! Ported from `packages/core/src/journalImport.ts` for GTD-407. The parsers
//! accept the same twelve source choices, preserve photo/voice data URLs, and
//! retain the TypeScript preview and dedupe semantics.

use crate::date::to_date_key;
use crate::domain::{
    DateKey, JournalAttachment, JournalAttachmentKind, JournalEntry, JournalEntryFormat,
    JournalEntryKind, JournalEntrySource, Timestamp,
};
use crate::error::{CoreError, Result};
use crate::journal::create_journal_entry;
use crate::journal::CreateJournalEntryInput;
use crate::store::LocalStore;
use base64::Engine;
use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, Utc};
use regex::{Captures, Regex};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Cursor, Read};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedJournalEntry {
    pub external_id: Option<String>,
    pub date: DateKey,
    pub body: String,
    pub title: Option<String>,
    pub kind: JournalEntryKind,
    pub format: JournalEntryFormat,
    pub source: JournalEntrySource,
    pub created_at: Timestamp,
    pub tags: Vec<String>,
    pub show_on_calendar: bool,
    #[serde(default)]
    pub attachments: Vec<JournalAttachment>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalImportResult {
    pub format: String,
    pub source: Option<JournalImportSource>,
    pub entries: Vec<ImportedJournalEntry>,
    pub skipped: usize,
    pub undated: usize,
    pub too_long: usize,
    pub photos: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct JournalImportFile {
    pub name: String,
    pub bytes: Vec<u8>,
}

impl JournalImportFile {
    pub fn text(name: impl Into<String>, contents: impl Into<String>) -> Self {
        Self { name: name.into(), bytes: contents.into().into_bytes() }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JournalImportSource {
    DayOne,
    AppleJournal,
    Notion,
    Obsidian,
    Daylio,
    Evernote,
    GoogleKeep,
    Bear,
    AppleNotes,
    Markdown,
    Superfocus,
    Csv,
}

pub const JOURNAL_IMPORT_SOURCES: [JournalImportSource; 12] = [
    JournalImportSource::DayOne,
    JournalImportSource::AppleJournal,
    JournalImportSource::Notion,
    JournalImportSource::Obsidian,
    JournalImportSource::Daylio,
    JournalImportSource::Evernote,
    JournalImportSource::GoogleKeep,
    JournalImportSource::Bear,
    JournalImportSource::AppleNotes,
    JournalImportSource::Markdown,
    JournalImportSource::Superfocus,
    JournalImportSource::Csv,
];

pub const MAX_IMPORT_BODY_CHARS: usize = 20_000;
pub const MAX_IMPORT_PHOTO_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_IMPORT_PHOTOS_PER_ENTRY: usize = 10;
const MAX_ARCHIVE_ENTRIES: usize = 2000;
const MAX_ARCHIVE_BYTES: usize = 256 * 1024 * 1024;
const MAX_ARCHIVE_DEPTH: usize = 3;

fn has_extension(name: &str, extensions: &[&str]) -> bool {
    let lower = name.to_lowercase();
    extensions.iter().any(|extension| lower.ends_with(extension))
}

fn normalize_path(value: &str) -> String {
    let mut stack = Vec::new();
    let replaced = value.replace('\\', "/");
    for part in replaced.trim_start_matches("./").split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            stack.pop();
        } else {
            stack.push(part);
        }
    }
    stack.join("/")
}

fn is_junk_path(path: &str) -> bool {
    Regex::new(r"(^|/)(__MACOSX|\.DS_Store)(/|$)")
        .unwrap()
        .is_match(path)
}

fn basename(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn dirname(path: &str) -> &str {
    path.rsplit_once('/').map(|(dir, _)| dir).unwrap_or("")
}

fn strip_extension(name: &str) -> &str {
    let base = basename(name);
    base.rsplit_once('.')
        .filter(|(prefix, _)| !prefix.is_empty())
        .map(|(prefix, _)| prefix)
        .unwrap_or(base)
}

fn resolve_path(base_dir: &str, relative: &str) -> String {
    if relative.is_empty() {
        return String::new();
    }
    let clean = relative.replace('\\', "/");
    if clean.starts_with('/') {
        normalize_path(&clean)
    } else if base_dir.is_empty() {
        normalize_path(&clean)
    } else {
        normalize_path(&format!("{base_dir}/{clean}"))
    }
}

fn mime_from_name(name: &str) -> Option<&'static str> {
    match name.rsplit('.').next()?.to_lowercase().as_str() {
        "jpg" | "jpeg" => Some("image/jpeg"),
        "png" => Some("image/png"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "heic" => Some("image/heic"),
        "heif" => Some("image/heif"),
        _ => None,
    }
}

fn decode_text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .trim_start_matches('\u{feff}')
        .to_string()
}

pub fn bytes_to_base64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

pub fn base64_to_bytes(value: &str) -> Vec<u8> {
    let clean = value.chars().filter(|ch| !ch.is_whitespace()).collect::<String>();
    base64::engine::general_purpose::STANDARD
        .decode(clean)
        .unwrap_or_default()
}

fn make_photo_attachment(
    bytes: &[u8],
    name: &str,
    mime_type: &str,
    created_at: Timestamp,
) -> Option<JournalAttachment> {
    if bytes.is_empty() || bytes.len() > MAX_IMPORT_PHOTO_BYTES {
        return None;
    }
    Some(JournalAttachment {
        id: uuid::Uuid::new_v4().to_string(),
        kind: JournalAttachmentKind::Photo,
        data_url: format!("data:{mime_type};base64,{}", bytes_to_base64(bytes)),
        name: name.to_string(),
        mime_type: mime_type.to_string(),
        duration_ms: None,
        transcript: None,
        created_at,
    })
}

#[derive(Default)]
struct ParserOutput {
    entries: Vec<ImportedJournalEntry>,
    skipped: usize,
    undated: usize,
    too_long: usize,
}

fn count_photos(entries: &[ImportedJournalEntry]) -> usize {
    entries
        .iter()
        .map(|entry| {
            entry
                .attachments
                .iter()
                .filter(|attachment| attachment.kind == JournalAttachmentKind::Photo)
                .count()
        })
        .sum()
}

fn finalize_output(
    output: ParserOutput,
    format: impl Into<String>,
    source: Option<JournalImportSource>,
) -> JournalImportResult {
    let mut entries = Vec::new();
    let mut skipped = output.skipped;
    let mut too_long = output.too_long;
    for mut entry in output.entries {
        if entry.body.chars().count() > MAX_IMPORT_BODY_CHARS {
            too_long += 1;
            continue;
        }
        if entry.body.trim().is_empty() && entry.attachments.is_empty() {
            skipped += 1;
            continue;
        }
        let mut photos = 0;
        entry.attachments.retain(|attachment| {
            if attachment.kind != JournalAttachmentKind::Photo {
                return true;
            }
            photos += 1;
            photos <= MAX_IMPORT_PHOTOS_PER_ENTRY
        });
        entries.push(entry);
    }
    let photos = count_photos(&entries);
    JournalImportResult {
        format: format.into(),
        source,
        entries,
        skipped,
        undated: output.undated,
        too_long,
        photos,
    }
}

fn read_archive_entry(reader: impl Read, remaining: usize) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    reader
        .take(remaining.saturating_add(1) as u64)
        .read_to_end(&mut data)
        .map_err(|_| CoreError::import("That archive could not be opened."))?;
    if data.len() > remaining {
        return Err(CoreError::import("That archive is too large."));
    }
    Ok(data)
}

pub fn expand_journal_import_files(files: &[JournalImportFile]) -> Result<BTreeMap<String, Vec<u8>>> {
    fn add(
        output: &mut BTreeMap<String, Vec<u8>>,
        budget_entries: &mut usize,
        budget_bytes: &mut usize,
        raw_name: &str,
        bytes: &[u8],
        depth: usize,
    ) -> Result<()> {
        let name = normalize_path(raw_name);
        if name.is_empty() || is_junk_path(&name) {
            return Ok(());
        }
        if has_extension(&name, &[".zip", ".bear2bk"]) {
            if depth >= MAX_ARCHIVE_DEPTH {
                return Err(CoreError::import("That archive is nested too deeply."));
            }
            let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
                .map_err(|_| CoreError::import("That archive could not be opened."))?;
            let mut entries = Vec::new();
            for index in 0..archive.len() {
                let file = archive
                    .by_index(index)
                    .map_err(|_| CoreError::import("That archive could not be opened."))?;
                if file.name().ends_with('/') {
                    continue;
                }
                *budget_entries = budget_entries
                    .checked_sub(1)
                    .ok_or_else(|| CoreError::import("That archive has too many files."))?;
                if file.size() > *budget_bytes as u64 {
                    return Err(CoreError::import("That archive is too large."));
                }
                let entry_name = file.name().to_string();
                let data = read_archive_entry(file, *budget_bytes)?;
                *budget_bytes -= data.len();
                entries.push((entry_name, data));
            }
            let parent = dirname(&name).to_string();
            let mut prefix = parent.clone();
            let target_name = |entry_name: &str, base: &str| {
                let safe = normalize_path(entry_name);
                if safe.is_empty() {
                    String::new()
                } else if base.is_empty() {
                    normalize_path(&safe)
                } else {
                    normalize_path(&format!("{base}/{safe}"))
                }
            };
            if entries
                .iter()
                .any(|(entry_name, _)| output.contains_key(&target_name(entry_name, &prefix)))
            {
                let stem = strip_extension(basename(&name));
                let mut counter = 2;
                let mut candidate = if parent.is_empty() {
                    format!("{stem}-{counter}")
                } else {
                    format!("{parent}/{stem}-{counter}")
                };
                while counter < 10_000
                    && entries
                        .iter()
                        .any(|(entry_name, _)| output.contains_key(&target_name(entry_name, &candidate)))
                {
                    counter += 1;
                    candidate = if parent.is_empty() {
                        format!("{stem}-{counter}")
                    } else {
                        format!("{parent}/{stem}-{counter}")
                    };
                }
                prefix = candidate;
            }
            for (entry_name, data) in entries {
                let target = target_name(&entry_name, &prefix);
                if !target.is_empty() {
                    add(output, budget_entries, budget_bytes, &target, &data, depth + 1)?;
                }
            }
            return Ok(());
        }
        output.insert(name, bytes.to_vec());
        Ok(())
    }

    let mut output = BTreeMap::new();
    let mut entries = MAX_ARCHIVE_ENTRIES;
    let mut bytes = MAX_ARCHIVE_BYTES;
    for file in files {
        add(&mut output, &mut entries, &mut bytes, &file.name, &file.bytes, 0)?;
    }
    Ok(output)
}

fn valid_date_key(year: i32, month: u32, day: u32) -> Option<DateKey> {
    NaiveDate::from_ymd_opt(year, month, day).map(to_date_key)
}

pub fn parse_date_text(text: &str) -> Option<DateKey> {
    let trimmed = text.trim();
    let iso = Regex::new(r"^(\d{4})-(\d{2})-(\d{2})").unwrap();
    if let Some(captures) = iso.captures(trimmed) {
        return valid_date_key(captures[1].parse().ok()?, captures[2].parse().ok()?, captures[3].parse().ok()?);
    }
    let ymd_slash = Regex::new(r"^(\d{4})/(\d{1,2})/(\d{1,2})").unwrap();
    if let Some(captures) = ymd_slash.captures(trimmed) {
        return valid_date_key(captures[1].parse().ok()?, captures[2].parse().ok()?, captures[3].parse().ok()?);
    }
    let slash = Regex::new(r"^(\d{1,2})/(\d{1,2})/(\d{4})").unwrap();
    if let Some(captures) = slash.captures(trimmed) {
        let first = captures[1].parse().ok()?;
        let second = captures[2].parse().ok()?;
        let year = captures[3].parse().ok()?;
        return if first > 12 && second <= 12 {
            valid_date_key(year, second, first)
        } else {
            valid_date_key(year, first, second)
        };
    }
    let month_day_year = Regex::new(r"(?i)^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})").unwrap();
    if let Some(captures) = month_day_year.captures(trimmed) {
        let month = month_number(&captures[1])?;
        return valid_date_key(captures[3].parse().ok()?, month, captures[2].parse().ok()?);
    }
    let day_month_year = Regex::new(r"(?i)^(\d{1,2})\s+([A-Za-z]+)\.?,?\s+(\d{4})").unwrap();
    if let Some(captures) = day_month_year.captures(trimmed) {
        let month = month_number(&captures[2])?;
        return valid_date_key(captures[3].parse().ok()?, month, captures[1].parse().ok()?);
    }
    None
}

fn parse_date_from_file_name(file_name: &str) -> Option<DateKey> {
    let iso = Regex::new(r"(\d{4})[-_.](\d{2})[-_.](\d{2})").unwrap();
    if let Some(captures) = iso.captures(basename(file_name)) {
        return valid_date_key(captures[1].parse().ok()?, captures[2].parse().ok()?, captures[3].parse().ok()?);
    }
    parse_date_text(file_name)
}

fn date_key_from_timestamp(value: &Value) -> Option<DateKey> {
    if let Some(number) = value.as_f64() {
        if !number.is_finite() {
            return None;
        }
        let ms = if number > 1e14 {
            (number / 1000.0).floor()
        } else if number > 1e11 {
            number
        } else {
            number * 1000.0
        };
        return DateTime::<Utc>::from_timestamp_millis(ms as i64)
            .map(|date| to_date_key(date.with_timezone(&Local).date_naive()));
    }
    if let Some(text) = value.as_str().filter(|value| !value.trim().is_empty()) {
        if let Some(direct) = parse_date_text(text) {
            return Some(direct);
        }
        if let Ok(parsed) = DateTime::parse_from_rfc3339(text) {
            return Some(to_date_key(parsed.with_timezone(&Local).date_naive()));
        }
    }
    None
}

fn iso_for_date(date: &DateKey, created_at: Option<&Value>) -> Timestamp {
    if let Some(text) = created_at.and_then(Value::as_str) {
        if let Ok(parsed) = DateTime::parse_from_rfc3339(text) {
            return Timestamp::from_utc(parsed.with_timezone(&Utc));
        }
    }
    Timestamp::new(format!("{}T12:00:00.000Z", date.as_str())).unwrap()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum DateOrder {
    DayFirst,
    MonthFirst,
}

fn month_number(name: &str) -> Option<u32> {
    let normalized = name.to_lowercase().replace('.', "").trim().to_string();
    let months = [
        ("january", 1), ("jan", 1), ("february", 2), ("feb", 2), ("march", 3), ("mar", 3),
        ("april", 4), ("apr", 4), ("may", 5), ("june", 6), ("jun", 6), ("july", 7),
        ("jul", 7), ("august", 8), ("aug", 8), ("september", 9), ("sep", 9), ("sept", 9),
        ("october", 10), ("oct", 10), ("november", 11), ("nov", 11), ("december", 12), ("dec", 12),
        ("janvier", 1), ("février", 2), ("fevrier", 2), ("mars", 3), ("avril", 4), ("mai", 5),
        ("juin", 6), ("juillet", 7), ("août", 8), ("aout", 8), ("septembre", 9), ("octobre", 10),
        ("novembre", 11), ("décembre", 12), ("decembre", 12), ("enero", 1), ("febrero", 2),
        ("marzo", 3), ("abril", 4), ("mayo", 5), ("junio", 6), ("julio", 7), ("agosto", 8),
        ("septiembre", 9), ("octubre", 10), ("noviembre", 11), ("diciembre", 12), ("januar", 1),
        ("februar", 2), ("märz", 3), ("maerz", 3), ("april", 4), ("juni", 6), ("juli", 7),
        ("oktober", 10), ("dezember", 12),
    ];
    months.iter().find(|(name, _)| *name == normalized).map(|(_, number)| *number)
}

fn default_date_order_for_locale(locale: Option<&str>) -> DateOrder {
    let Some(locale) = locale else { return DateOrder::MonthFirst; };
    let normalized = locale.to_lowercase().replace('_', "-");
    let mut parts = normalized.split('-');
    let language = parts.next().unwrap_or("");
    let region = parts.find(|part| part.len() == 2 && part.chars().all(|ch| ch.is_ascii_alphabetic()));
    match (language, region) {
        ("en", Some("ca" | "za")) | ("fr", Some("ca")) => return DateOrder::MonthFirst,
        ("zh", Some("hk")) => return DateOrder::DayFirst,
        _ => {}
    }
    match language {
        "en" if region.is_none_or(|region| region == "us") => DateOrder::MonthFirst,
        "en" => DateOrder::DayFirst,
        "zh" | "ja" | "ko" | "hu" => DateOrder::MonthFirst,
        "" => DateOrder::MonthFirst,
        _ => DateOrder::DayFirst,
    }
}

fn default_date_order() -> DateOrder {
    default_date_order_for_locale(sys_locale::get_locale().as_deref())
}

fn detect_date_order(texts: &[String], fallback: DateOrder) -> DateOrder {
    let pattern = Regex::new(r"^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$").unwrap();
    let mut seen = HashSet::new();
    for text in texts {
        let first = text.trim_start_matches('@').trim().split_whitespace().next().unwrap_or("");
        if let Some(captures) = pattern.captures(first) {
            let left = captures[1].parse::<u32>().unwrap();
            let right = captures[2].parse::<u32>().unwrap();
            if left > 12 && right <= 12 {
                seen.insert(DateOrder::DayFirst);
            }
            if right > 12 && left <= 12 {
                seen.insert(DateOrder::MonthFirst);
            }
        }
    }
    if seen.len() == 1 {
        seen.into_iter().next().unwrap()
    } else {
        fallback
    }
}

#[derive(Clone, Debug)]
struct ParsedDate {
    date: NaiveDateTime,
    has_time: bool,
}

fn parse_flexible_date(text: &str, order: DateOrder) -> Option<ParsedDate> {
    let trimmed = text.trim();
    if Regex::new(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$")
        .unwrap()
        .is_match(trimmed)
    {
        let normalized = if trimmed.ends_with('Z') || trimmed.rfind(['+', '-']).is_some_and(|index| trimmed[index..].contains(':')) {
            trimmed.to_string()
        } else if let Some(index) = trimmed.rfind(['+', '-']) {
            let mut value = trimmed.to_string();
            value.insert(index + 3, ':');
            value
        } else {
            trimmed.to_string()
        };
        let parsed = DateTime::parse_from_rfc3339(&normalized).ok()?;
        return Some(ParsedDate {
            date: parsed.with_timezone(&Local).naive_local(),
            has_time: true,
        });
    }
    let trailing_zone = Regex::new(r"\s*\((?:(?:GMT|UTC)[^)]*|[A-Z]{2,5})\)\s*$").unwrap();
    let leading_weekday = Regex::new(r"^[^\d\s,]+,\s+").unwrap();
    let mut cleaned = trimmed.trim_start_matches('@').trim().to_string();
    cleaned = trailing_zone.replace(&cleaned, "").split_whitespace().collect::<Vec<_>>().join(" ");
    if leading_weekday.is_match(&cleaned) && !cleaned.chars().next().is_some_and(|ch| ch.is_ascii_digit()) {
        let without = leading_weekday.replace(&cleaned, "").into_owned();
        if without.chars().any(|ch| ch.is_ascii_digit()) {
            cleaned = without;
        }
    }
    let time_suffix = Regex::new(r"(?i)[\sT,]+(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?$").unwrap();
    let mut hours = 0;
    let mut minutes = 0;
    let mut has_time = false;
    if let Some(captures) = time_suffix.captures(&cleaned) {
        let mut parsed_hours = captures[1].parse::<u32>().ok()?;
        let parsed_minutes = captures[2].parse::<u32>().ok()?;
        let suffix = captures.get(3).map(|value| value.as_str().to_lowercase().replace('.', ""));
        if suffix.as_deref() == Some("pm") && parsed_hours < 12 {
            parsed_hours += 12;
        }
        if suffix.as_deref() == Some("am") && parsed_hours == 12 {
            parsed_hours = 0;
        }
        if parsed_hours <= 23 && parsed_minutes <= 59 {
            hours = parsed_hours;
            minutes = parsed_minutes;
            has_time = true;
            let matched = captures.get(0).unwrap();
            cleaned = cleaned[..matched.start()].trim().to_string();
        }
    }
    let date_text = cleaned.trim_end_matches(',').trim().replace(" de ", " ");
    let iso = Regex::new(r"^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$").unwrap();
    let local = Regex::new(r"^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$").unwrap();
    let day_month = Regex::new(r"^(\d{1,2})\.?\s+([\p{L}][\p{L}.]*)(?:\s+(\d{4}))?$").unwrap();
    let month_day = Regex::new(r"^([\p{L}][\p{L}.]*)\s+(\d{1,2})(?:,?\s+(\d{4}))?$").unwrap();
    let (year, month, day) = if let Some(captures) = iso.captures(&date_text) {
        (captures[1].parse().ok()?, captures[2].parse().ok()?, captures[3].parse().ok()?)
    } else if let Some(captures) = local.captures(&date_text) {
        let first = captures[1].parse::<u32>().ok()?;
        let second = captures[2].parse::<u32>().ok()?;
        let year = captures[3].parse().ok()?;
        let day_first = if first > 12 { true } else if second > 12 { false } else { order == DateOrder::DayFirst };
        if day_first { (year, second, first) } else { (year, first, second) }
    } else if let Some(captures) = day_month.captures(&date_text) {
        if captures.get(3).is_none() { return None; }
        (captures[3].parse().ok()?, month_number(&captures[2])?, captures[1].parse().ok()?)
    } else if let Some(captures) = month_day.captures(&date_text) {
        if captures.get(3).is_none() { return None; }
        (captures[3].parse().ok()?, month_number(&captures[1])?, captures[2].parse().ok()?)
    } else {
        return None;
    };
    let date = NaiveDate::from_ymd_opt(year, month, day)?.and_hms_opt(hours, minutes, 0)?;
    Some(ParsedDate { date, has_time })
}

fn decode_entities(value: &str) -> String {
    let mut output = value
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&hellip;", "…")
        .replace("&mdash;", "—")
        .replace("&ndash;", "–")
        .replace("&rsquo;", "’")
        .replace("&lsquo;", "‘")
        .replace("&ldquo;", "“")
        .replace("&rdquo;", "”");
    for (pattern, radix) in [(r"(?i)&#x([0-9a-f]+);", 16), (r"&#(\d+);", 10)] {
        output = Regex::new(pattern)
            .unwrap()
            .replace_all(&output, |captures: &Captures<'_>| {
                u32::from_str_radix(&captures[1], radix)
                    .ok()
                    .and_then(char::from_u32)
                    .map(|ch| ch.to_string())
                    .unwrap_or_default()
            })
            .into_owned();
    }
    output
}

fn html_to_text(html: &str) -> String {
    let without_scripts = Regex::new(r"(?is)<script[\s\S]*?</script>")
        .unwrap()
        .replace_all(html, "");
    let without_scripts = Regex::new(r"(?is)<style[\s\S]*?</style>")
        .unwrap()
        .replace_all(&without_scripts, "");
    let tokens = Regex::new(r"(<[^>]+>)").unwrap();
    let block_tags = [
        "P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "TR", "BLOCKQUOTE", "PRE",
        "SECTION", "ARTICLE",
    ];
    let mut output = String::new();
    let mut cursor = 0;
    for matched in tokens.find_iter(&without_scripts) {
        output.push_str(&decode_entities(&without_scripts[cursor..matched.start()]));
        let token = matched.as_str();
        if let Some(captures) = Regex::new(r"^</?\s*([a-zA-Z][\w-]*)").unwrap().captures(token) {
            let tag = captures[1].to_uppercase();
            if tag == "BR" {
                output.push('\n');
            } else {
                if block_tags.contains(&tag.as_str()) {
                    output.push('\n');
                }
                if tag == "LI" && !token.starts_with("</") {
                    output.push_str("- ");
                }
            }
        }
        cursor = matched.end();
    }
    output.push_str(&decode_entities(&without_scripts[cursor..]));
    output
        .replace('\u{a0}', " ")
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
        .pipe(|text| Regex::new(r"\n{3,}").unwrap().replace_all(&text, "\n\n").trim().to_string())
}

trait Pipe: Sized {
    fn pipe<T>(self, f: impl FnOnce(Self) -> T) -> T {
        f(self)
    }
}
impl<T> Pipe for T {}

fn find_element_html_by_class(html: &str, class_name: &str) -> Option<String> {
    let open_tag = Regex::new(r#"(?i)<([a-zA-Z][\w-]*)\b[^>]*\bclass\s*=\s*("([^"]*)"|'([^']*)')[^>]*>"#).unwrap();
    for matched in open_tag.captures_iter(html) {
        let tag = matched.get(1)?.as_str();
        let classes = matched
            .get(3)
            .or_else(|| matched.get(4))
            .map(|value| value.as_str())
            .unwrap_or("")
            .split_whitespace()
            .collect::<Vec<_>>();
        if !classes.contains(&class_name) {
            continue;
        }
        let whole = matched.get(0).unwrap();
        let start = whole.end();
        let tag_pattern = Regex::new(&format!(r"(?i)<(/?){}\b[^>]*>", regex::escape(tag))).unwrap();
        let mut depth = 1;
        for inner in tag_pattern.captures_iter(&html[start..]) {
            if inner.get(1).is_some_and(|value| value.as_str() == "/") {
                depth -= 1;
            } else if !inner.get(0).unwrap().as_str().ends_with("/>") {
                depth += 1;
            }
            if depth == 0 {
                return Some(html[start..start + inner.get(0).unwrap().start()].to_string());
            }
        }
        return Some(html[start..].to_string());
    }
    None
}

fn text_by_class(html: &str, class_name: &str) -> String {
    find_element_html_by_class(html, class_name)
        .map(|inner| html_to_text(&inner))
        .unwrap_or_default()
}

fn texts_by_class(html: &str, class_names: &[&str]) -> Vec<String> {
    let mut texts = Vec::new();
    for class_name in class_names {
        let open_tag = Regex::new(r#"(?i)<[a-zA-Z][\w-]*\b[^>]*\bclass\s*=\s*("[^"]*"|'[^']*')[^>]*>"#).unwrap();
        for matched in open_tag.captures_iter(html) {
            let classes = matched
                .get(1)
                .map(|value| value.as_str().replace(['"', '\''], ""))
                .unwrap_or_default();
            if !classes.split_whitespace().any(|class| class == *class_name) {
                continue;
            }
            let start = matched.get(0).unwrap().start();
            if let Some(inner) = find_element_html_by_class(&html[start..], class_name) {
                let text = html_to_text(&inner);
                if !text.is_empty() {
                    texts.push(text);
                }
            }
        }
    }
    texts
}

fn parse_csv_rows(contents: &str) -> Vec<Vec<String>> {
    let text = contents.trim_start_matches('\u{feff}');
    let chars = text.chars().collect::<Vec<_>>();
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut cell = String::new();
    let mut quoted = false;
    let mut index = 0;
    while index < chars.len() {
        let ch = chars[index];
        if quoted {
            if ch == '"' && chars.get(index + 1) == Some(&'"') {
                cell.push('"');
                index += 1;
            } else if ch == '"' {
                quoted = false;
            } else {
                cell.push(ch);
            }
            index += 1;
            continue;
        }
        if ch == '"' {
            quoted = true;
        } else if ch == ',' {
            row.push(std::mem::take(&mut cell));
        } else if ch == '\n' || ch == '\r' {
            if ch == '\r' && chars.get(index + 1) == Some(&'\n') {
                index += 1;
            }
            row.push(std::mem::take(&mut cell));
            rows.push(std::mem::take(&mut row));
        } else {
            cell.push(ch);
        }
        index += 1;
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows
}

fn source_from_file_name(file_name: &str, fallback: JournalEntrySource) -> JournalEntrySource {
    let lower = file_name.to_lowercase();
    if lower.contains("day one") || lower.contains("dayone") {
        JournalEntrySource::DayOne
    } else if lower.contains("apple journal") {
        JournalEntrySource::AppleJournal
    } else if lower.contains("notion") {
        JournalEntrySource::Notion
    } else if lower.contains("obsidian") {
        JournalEntrySource::Obsidian
    } else if lower.contains("evernote") || lower.ends_with(".enex") {
        JournalEntrySource::Evernote
    } else if lower.contains("keep") {
        JournalEntrySource::GoogleKeep
    } else if lower.contains("daylio") {
        JournalEntrySource::Daylio
    } else if lower.contains("bear") {
        JournalEntrySource::Bear
    } else if lower.contains("apple notes") {
        JournalEntrySource::AppleNotes
    } else {
        fallback
    }
}

fn clean_markdown_body(markdown: &str) -> String {
    let mut text = markdown.replace("\r\n", "\n").replace('\r', "\n");
    for pattern in [
        r"(?m)[ \t]*!\[[^\]]*\]\([^)]*\)[ \t]*",
        r"(?m)[ \t]*!\[\[[^\]]+\]\][ \t]*",
        r"(?is)<script[\s\S]*?</script>",
        r"(?is)<style[\s\S]*?</style>",
        r"(?i)</?[a-z][^>]*>",
    ] {
        text = Regex::new(pattern).unwrap().replace_all(&text, " ").into_owned();
    }
    text = Regex::new(r"\\([\\`*_{}\[\]()#+\-.!>|~<])")
        .unwrap()
        .replace_all(&text, "$1")
        .into_owned();
    text = Regex::new(r"(?m)[ \t]+$")
        .unwrap()
        .replace_all(&text, "")
        .into_owned();
    Regex::new(r"\n{3,}")
        .unwrap()
        .replace_all(&text, "\n\n")
        .trim()
        .to_string()
}

fn join_body_parts(parts: &[String]) -> String {
    parts
        .iter()
        .map(|part| part.trim())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

fn hashtags(tags: &[String]) -> Vec<String> {
    tags.iter()
        .map(|tag| tag.trim())
        .filter(|tag| !tag.is_empty())
        .map(|tag| format!("#{}", tag.trim_start_matches('#').split_whitespace().collect::<Vec<_>>().join("-")))
        .collect()
}

fn parse_json_entries_from_text(contents: &str, file_name: &str) -> Result<Option<JournalImportResult>> {
    let lower = file_name.to_lowercase();
    let trimmed = contents.trim();
    if !lower.ends_with(".json") && !trimmed.starts_with('{') && !trimmed.starts_with('[') {
        return Ok(None);
    }
    let parsed = match serde_json::from_str::<Value>(trimmed) {
        Ok(parsed) => parsed,
        Err(_) if lower.ends_with(".json") => {
            return Err(CoreError::import("That file is not valid JSON."));
        }
        Err(_) => return Ok(None),
    };
    parse_json_import_value(&parsed, file_name)
}

fn string_field(raw: &Map<String, Value>, names: &[&str]) -> String {
    names
        .iter()
        .find_map(|name| raw.get(*name).and_then(Value::as_str))
        .unwrap_or("")
        .trim()
        .to_string()
}

fn parse_json_import_value(parsed: &Value, file_name: &str) -> Result<Option<JournalImportResult>> {
    fn push(
        raw: &Map<String, Value>,
        source: JournalEntrySource,
        entries: &mut Vec<ImportedJournalEntry>,
        skipped: &mut usize,
        undated: &mut usize,
    ) -> Result<()> {
        let body = string_field(raw, &["body", "text", "textContent", "content", "note", "richText"]);
        let attachments = raw
            .get("attachments")
            .cloned()
            .and_then(|value| serde_json::from_value::<Vec<JournalAttachment>>(value).ok())
            .unwrap_or_default();
        if body.is_empty() && attachments.is_empty() {
            *skipped += 1;
            return Ok(());
        }
        let date = ["date", "creationDate", "createdAt", "createdTimestampUsec", "timestamp", "day"]
            .iter()
            .find_map(|name| raw.get(*name).and_then(date_key_from_timestamp));
        let Some(date) = date else {
            *undated += 1;
            return Ok(());
        };
        let title = raw
            .get("title")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|title| !title.is_empty())
            .map(str::to_string);
        let kind = match raw.get("kind").and_then(Value::as_str) {
            Some("reflection") => JournalEntryKind::Reflection,
            Some("unlockReason") => JournalEntryKind::UnlockReason,
            Some("note") => JournalEntryKind::Note,
            _ => JournalEntryKind::Imported,
        };
        let format = if raw.get("format").and_then(Value::as_str) == Some("markdown") {
            JournalEntryFormat::Markdown
        } else {
            JournalEntryFormat::Plain
        };
        let external_id = ["externalId", "id", "uuid"]
            .iter()
            .find_map(|name| raw.get(*name).and_then(Value::as_str).filter(|value| !value.is_empty()))
            .map(str::to_string);
        let detected_source = if source == JournalEntrySource::Json {
            if raw.contains_key("textContent") || raw.contains_key("createdTimestampUsec") {
                JournalEntrySource::GoogleKeep
            } else if raw.contains_key("creationDate") {
                JournalEntrySource::DayOne
            } else {
                JournalEntrySource::Json
            }
        } else {
            source
        };
        let entry_source = raw
            .get("source")
            .and_then(Value::as_str)
            .and_then(|value| serde_json::from_value::<JournalEntrySource>(Value::String(value.to_string())).ok())
            .filter(|source| *source != JournalEntrySource::Local)
            .unwrap_or(detected_source);
        let tags = raw
            .get("tags")
            .and_then(Value::as_array)
            .map(|tags| {
                tags.iter()
                    .filter_map(Value::as_str)
                    .map(str::trim)
                    .filter(|tag| !tag.is_empty())
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        let created_value = raw.get("createdAt").or_else(|| raw.get("creationDate"));
        entries.push(ImportedJournalEntry {
            external_id,
            date: date.clone(),
            body,
            title,
            kind,
            format,
            source: entry_source,
            created_at: iso_for_date(&date, created_value),
            tags,
            show_on_calendar: raw.get("showOnCalendar").and_then(Value::as_bool) == Some(true),
            attachments,
        });
        Ok(())
    }

    let mut entries = Vec::new();
    let mut skipped = 0;
    let mut undated = 0;
    if let Some(items) = parsed.as_array() {
        for item in items {
            if let Some(raw) = item.as_object() {
                push(raw, source_from_file_name(file_name, JournalEntrySource::Json), &mut entries, &mut skipped, &mut undated)?;
            } else {
                skipped += 1;
            }
        }
        return Ok(Some(finalize_output(ParserOutput { entries, skipped, undated, too_long: 0 }, "json", None)));
    }
    let Some(record) = parsed.as_object() else { return Ok(None); };
    if record.get("format").and_then(Value::as_str) == Some("superfocus-journal") {
        if let Some(items) = record.get("entries").and_then(Value::as_array) {
            for item in items {
                if let Some(raw) = item.as_object() {
                    push(raw, JournalEntrySource::Json, &mut entries, &mut skipped, &mut undated)?;
                } else {
                    skipped += 1;
                }
            }
            return Ok(Some(finalize_output(
                ParserOutput { entries, skipped, undated, too_long: 0 },
                "superfocus-journal",
                Some(JournalImportSource::Superfocus),
            )));
        }
    }
    if let Some(items) = record.get("entries").and_then(Value::as_array) {
        let source = source_from_file_name(file_name, JournalEntrySource::Json);
        for item in items {
            if let Some(raw) = item.as_object() {
                push(raw, source, &mut entries, &mut skipped, &mut undated)?;
            } else {
                skipped += 1;
            }
        }
        return Ok(Some(finalize_output(
            ParserOutput { entries, skipped, undated, too_long: 0 },
            serde_json::to_value(source)?.as_str().unwrap().to_string(),
            if source == JournalEntrySource::DayOne { Some(JournalImportSource::DayOne) } else { None },
        )));
    }
    if let Some(items) = record
        .get("collections")
        .and_then(Value::as_object)
        .and_then(|collections| collections.get("journalEntries"))
        .and_then(Value::as_array)
    {
        for item in items {
            if let Some(raw) = item.as_object() {
                push(raw, JournalEntrySource::Json, &mut entries, &mut skipped, &mut undated)?;
            } else {
                skipped += 1;
            }
        }
        return Ok(Some(finalize_output(
            ParserOutput { entries, skipped, undated, too_long: 0 },
            "superfocus-journal",
            Some(JournalImportSource::Superfocus),
        )));
    }
    Ok(None)
}

fn resolve_day_one_date(entry: &Map<String, Value>) -> Option<DateKey> {
    let creation = entry.get("creationDate")?;
    let parsed = match creation {
        Value::String(value) => DateTime::parse_from_rfc3339(value).ok()?.with_timezone(&Utc),
        Value::Number(_) => return date_key_from_timestamp(creation),
        _ => return None,
    };
    if entry.get("isAllDay").and_then(Value::as_bool) == Some(true) {
        if let Some(zone) = entry.get("timeZone").and_then(Value::as_str) {
            if let Ok(zone) = zone.parse::<chrono_tz::Tz>() {
                return Some(to_date_key(parsed.with_timezone(&zone).date_naive()));
            }
        }
    }
    Some(to_date_key(parsed.with_timezone(&Local).date_naive()))
}

fn unescape_markdown(value: &str) -> String {
    Regex::new(r"\\([\\`*_{}\[\]()#+\-.!>|~<])")
        .unwrap()
        .replace_all(value, "$1")
        .into_owned()
}

fn parse_day_one_files(files: &BTreeMap<String, Vec<u8>>) -> JournalImportResult {
    let mut output = ParserOutput::default();
    let mut by_base_name = HashMap::new();
    for path in files.keys() {
        by_base_name.entry(basename(path).to_lowercase()).or_insert_with(|| path.clone());
    }
    for (path, bytes) in files {
        if !path.to_lowercase().ends_with(".json") {
            continue;
        }
        let Ok(parsed) = serde_json::from_str::<Value>(&decode_text(bytes)) else { continue; };
        let records = parsed
            .as_array()
            .cloned()
            .or_else(|| parsed.get("entries").and_then(Value::as_array).cloned());
        let Some(records) = records else { continue; };
        for item in records {
            let Some(raw) = item.as_object() else {
                output.skipped += 1;
                continue;
            };
            let Some(date) = resolve_day_one_date(raw) else {
                output.undated += 1;
                continue;
            };
            let text = raw.get("text").and_then(Value::as_str).map(unescape_markdown).unwrap_or_default();
            let tags = raw
                .get("tags")
                .and_then(Value::as_array)
                .map(|tags| tags.iter().filter_map(Value::as_str).map(str::to_string).collect::<Vec<_>>())
                .unwrap_or_default();
            let body = join_body_parts(&[text.trim().to_string(), hashtags(&tags).join(" ")]);
            let mut attachments = Vec::new();
            let mut seen = HashSet::new();
            for photo in raw.get("photos").and_then(Value::as_array).cloned().unwrap_or_default() {
                let Some(photo) = photo.as_object() else { continue; };
                let md5 = photo.get("md5").and_then(Value::as_str).unwrap_or("").trim();
                let kind = photo.get("type").and_then(Value::as_str).unwrap_or("").trim().trim_start_matches('.');
                if md5.is_empty() || kind.is_empty() || !seen.insert(md5.to_string()) {
                    continue;
                }
                let candidate = format!("{md5}.{kind}").to_lowercase();
                let Some(match_path) = by_base_name.get(&candidate) else { continue; };
                let Some(mime) = mime_from_name(match_path) else { continue; };
                if let Some(attachment) = make_photo_attachment(
                    files.get(match_path).map(Vec::as_slice).unwrap_or(&[]),
                    basename(match_path),
                    mime,
                    iso_for_date(&date, raw.get("creationDate")),
                ) {
                    attachments.push(attachment);
                }
            }
            if body.is_empty() && attachments.is_empty() {
                output.skipped += 1;
                continue;
            }
            output.entries.push(ImportedJournalEntry {
                external_id: raw.get("uuid").and_then(Value::as_str).filter(|value| !value.is_empty()).map(str::to_string),
                date: date.clone(),
                body,
                title: None,
                kind: JournalEntryKind::Imported,
                format: JournalEntryFormat::Markdown,
                source: JournalEntrySource::DayOne,
                created_at: iso_for_date(&date, raw.get("creationDate")),
                tags,
                show_on_calendar: false,
                attachments,
            });
        }
    }
    finalize_output(output, "day_one", Some(JournalImportSource::DayOne))
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut output = Vec::new();
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[index + 1..index + 3]) {
                if let Ok(byte) = u8::from_str_radix(hex, 16) {
                    output.push(byte);
                    index += 3;
                    continue;
                }
            }
        }
        output.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&output).into_owned()
}

fn apple_journal_photos(
    html: &str,
    path: &str,
    files: &BTreeMap<String, Vec<u8>>,
    date: &DateKey,
) -> Vec<JournalAttachment> {
    let mut attachments = Vec::new();
    let mut seen = HashSet::new();
    let grid = Regex::new(r#"(?i)<div\b[^>]*\bclass\s*=\s*("([^"]*)"|'([^']*)')[^>]*>"#).unwrap();
    for captures in grid.captures_iter(html) {
        let classes = captures.get(2).or_else(|| captures.get(3)).map(|value| value.as_str()).unwrap_or("");
        if !classes.split_whitespace().any(|class| class == "gridItem")
            || !classes.split_whitespace().any(|class| class == "assetType_photo" || class == "assetType_livePhoto")
        {
            continue;
        }
        let start = captures.get(0).unwrap().start();
        let chunk = &html[start..(start + 4000).min(html.len())];
        let src_match = Regex::new(r#"(?i)<img\b[^>]*\bsrc\s*=\s*("([^"]*)"|'([^']*)')"#).unwrap();
        let Some(src) = src_match.captures(chunk) else { continue; };
        let src = src.get(2).or_else(|| src.get(3)).map(|value| value.as_str()).unwrap_or("").trim();
        if src.is_empty() {
            continue;
        }
        let decoded = percent_decode(src);
        let resolved = resolve_path(dirname(path), &decoded);
        let bytes = files.get(&resolved).or_else(|| files.get(&normalize_path(&decoded)));
        let Some(bytes) = bytes else { continue; };
        let Some(mime) = mime_from_name(&resolved) else { continue; };
        if !seen.insert(resolved.clone()) {
            continue;
        }
        if let Some(attachment) = make_photo_attachment(bytes, basename(&resolved), mime, iso_for_date(date, None)) {
            attachments.push(attachment);
        }
    }
    attachments
}

fn parse_apple_journal_files(files: &BTreeMap<String, Vec<u8>>) -> JournalImportResult {
    let mut output = ParserOutput::default();
    for (path, bytes) in files {
        let base = basename(path);
        if !Regex::new(r"(?i)\.html?$").unwrap().is_match(base) || base.to_lowercase() == "index.html" {
            continue;
        }
        let Some(date) = parse_date_from_file_name(base) else {
            output.undated += 1;
            continue;
        };
        let html = decode_text(bytes);
        let title = match text_by_class(&html, "title") {
            value if value.is_empty() => None,
            value => Some(value),
        };
        let mut text = find_element_html_by_class(&html, "bodyText").map(|inner| html_to_text(&inner)).unwrap_or_default();
        if text.is_empty() {
            text = texts_by_class(&html, &["p2", "p3"])
                .iter()
                .map(|part| part.trim())
                .filter(|part| !part.is_empty())
                .collect::<Vec<_>>()
                .join("\n");
        }
        let attachments = apple_journal_photos(&html, path, files, &date);
        if text.trim().is_empty() && attachments.is_empty() {
            output.skipped += 1;
            continue;
        }
        output.entries.push(ImportedJournalEntry {
            external_id: Some(base.to_string()),
            date: date.clone(),
            body: text.trim().to_string(),
            title,
            kind: JournalEntryKind::Imported,
            format: JournalEntryFormat::Plain,
            source: JournalEntrySource::AppleJournal,
            created_at: iso_for_date(&date, None),
            tags: Vec::new(),
            show_on_calendar: false,
            attachments,
        });
    }
    finalize_output(output, "apple_journal", Some(JournalImportSource::AppleJournal))
}

fn parse_daylio_files(files: &BTreeMap<String, Vec<u8>>) -> JournalImportResult {
    let mut output = ParserOutput::default();
    for (path, bytes) in files {
        if !path.to_lowercase().ends_with(".csv") {
            continue;
        }
        let rows = parse_csv_rows(&decode_text(bytes));
        if rows.is_empty() {
            continue;
        }
        let header = rows[0].iter().map(|cell| cell.trim().to_lowercase()).collect::<Vec<_>>();
        let index_of = |name: &str| header.iter().position(|cell| cell == name);
        let Some(date_index) = index_of("full_date") else { continue; };
        let time_index = index_of("time");
        let mood_index = index_of("mood");
        let activities_index = index_of("activities");
        let title_index = index_of("note_title");
        let note_index = index_of("note");
        for row in rows.iter().skip(1) {
            if row.iter().all(|cell| cell.trim().is_empty()) {
                continue;
            }
            let cell = |index: Option<usize>| index.and_then(|index| row.get(index)).map(String::as_str).unwrap_or("").trim();
            let date_text = row.get(date_index).map(String::as_str).unwrap_or("").trim();
            let time_text = cell(time_index);
            let parsed = parse_flexible_date(&format!("{date_text} {time_text}").trim(), DateOrder::DayFirst)
                .or_else(|| parse_flexible_date(date_text, DateOrder::DayFirst));
            let Some(parsed) = parsed else {
                output.undated += 1;
                continue;
            };
            let date = to_date_key(parsed.date.date());
            let mood = cell(mood_index);
            let activities = cell(activities_index).split('|').map(str::trim).filter(|item| !item.is_empty()).collect::<Vec<_>>().join(", ");
            let title = cell(title_index);
            let note = cell(note_index);
            let mood_line = if mood.is_empty() { String::new() } else { format!("Mood: {mood}") };
            let activities_line = if activities.is_empty() {
                String::new()
            } else {
                format!("Activities: {activities}")
            };
            let details = [note, mood_line.as_str(), activities_line.as_str()]
                .iter()
                .filter(|part| !part.is_empty())
                .map(|part| *part)
                .collect::<Vec<_>>()
                .join("\n");
            let body = join_body_parts(&[title.to_string(), details]);
            if body.is_empty() {
                output.skipped += 1;
                continue;
            }
            output.entries.push(ImportedJournalEntry {
                external_id: Some(format!("{date_text} {time_text}").trim().to_string()).filter(|value| !value.is_empty()),
                date: date.clone(),
                body,
                title: None,
                kind: JournalEntryKind::Imported,
                format: JournalEntryFormat::Plain,
                source: JournalEntrySource::Daylio,
                created_at: iso_for_date(&date, None),
                tags: Vec::new(),
                show_on_calendar: false,
                attachments: Vec::new(),
            });
        }
    }
    finalize_output(output, "daylio", Some(JournalImportSource::Daylio))
}

fn parse_generic_csv_files(files: &BTreeMap<String, Vec<u8>>) -> JournalImportResult {
    let mut output = ParserOutput::default();
    for (path, bytes) in files {
        if !path.to_lowercase().ends_with(".csv") {
            continue;
        }
        let rows = parse_csv_rows(&decode_text(bytes));
        if rows.is_empty() {
            continue;
        }
        let header = rows[0].iter().map(|cell| cell.trim().to_lowercase()).collect::<Vec<_>>();
        let date_index = header.iter().position(|name| name == "full_date" || name == "date");
        let note_index = header.iter().position(|name| ["note", "notes", "body", "text"].contains(&name.as_str()));
        let title_index = header.iter().position(|name| name == "note_title" || name == "title");
        for row in rows.iter().skip(1) {
            if row.iter().all(|cell| cell.trim().is_empty()) {
                continue;
            }
            let body = note_index.and_then(|index| row.get(index)).map(|value| value.trim()).unwrap_or("");
            if body.is_empty() {
                output.skipped += 1;
                continue;
            }
            let date = date_index.and_then(|index| row.get(index)).and_then(|value| parse_date_text(value));
            let Some(date) = date else {
                output.undated += 1;
                continue;
            };
            let title = title_index.and_then(|index| row.get(index)).map(|value| value.trim()).unwrap_or("");
            output.entries.push(ImportedJournalEntry {
                external_id: None,
                date: date.clone(),
                body: body.to_string(),
                title: if title.is_empty() { None } else { Some(title.to_string()) },
                kind: JournalEntryKind::Imported,
                format: JournalEntryFormat::Plain,
                source: JournalEntrySource::Csv,
                created_at: iso_for_date(&date, None),
                tags: Vec::new(),
                show_on_calendar: false,
                attachments: Vec::new(),
            });
        }
    }
    finalize_output(output, "csv", Some(JournalImportSource::Csv))
}

fn parse_enex_date(value: &str) -> Option<DateKey> {
    let captures = Regex::new(r"^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$")
        .unwrap()
        .captures(value.trim())?;
    valid_date_key(captures[1].parse().ok()?, captures[2].parse().ok()?, captures[3].parse().ok()?)
}

fn parse_evernote_files(files: &BTreeMap<String, Vec<u8>>) -> JournalImportResult {
    let mut output = ParserOutput::default();
    for (path, bytes) in files {
        if !path.to_lowercase().ends_with(".enex") {
            continue;
        }
        let contents = decode_text(bytes);
        let notes = Regex::new(r"(?is)<note>[\s\S]*?</note>").unwrap();
        let file_date = parse_date_from_file_name(path);
        for note in notes.find_iter(&contents) {
            let note = note.as_str();
            let capture = |pattern: &str| Regex::new(pattern).unwrap().captures(note).map(|value| value[1].to_string());
            let title = capture(r"(?is)<title>([\s\S]*?)</title>")
                .map(|value| decode_entities(&html_to_text(&value)).trim().to_string())
                .unwrap_or_default();
            let mut raw_content = capture(r"(?is)<content>([\s\S]*?)</content>").unwrap_or_default();
            if let Some(captures) = Regex::new(r"(?is)^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$").unwrap().captures(&raw_content) {
                raw_content = captures[1].to_string();
            } else {
                raw_content = decode_entities(&raw_content);
            }
            let text = html_to_text(&raw_content);
            let resources = Regex::new(r"(?is)<resource>[\s\S]*?</resource>").unwrap();
            let has_resources = resources.is_match(note);
            if text.trim().is_empty() && !has_resources {
                output.skipped += 1;
                continue;
            }
            let created = capture(r"(?is)<created>([\s\S]*?)</created>");
            let date = created.as_deref().and_then(parse_enex_date).or_else(|| file_date.clone());
            let Some(date) = date else {
                output.undated += 1;
                continue;
            };
            let tags = Regex::new(r"(?is)<tag>([\s\S]*?)</tag>")
                .unwrap()
                .captures_iter(note)
                .map(|captures| decode_entities(&captures[1]).trim().to_string())
                .filter(|tag| !tag.is_empty())
                .collect::<Vec<_>>();
            let mut attachments = Vec::new();
            for resource in resources.find_iter(note) {
                let resource = resource.as_str();
                let field = |pattern: &str| Regex::new(pattern).unwrap().captures(resource).map(|value| value[1].to_string());
                let mime = field(r"(?is)<mime>([\s\S]*?)</mime>").unwrap_or_default().trim().to_lowercase();
                let Some(data) = field(r"(?is)<data>([\s\S]*?)</data>") else { continue; };
                if !["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"].contains(&mime.as_str()) {
                    continue;
                }
                let file_name = field(r"(?is)<file-name>([\s\S]*?)</file-name>")
                    .map(|value| value.trim().to_string())
                    .filter(|value| !value.is_empty())
                    .unwrap_or_else(|| format!("photo-{}", attachments.len() + 1));
                if let Some(attachment) = make_photo_attachment(&base64_to_bytes(&data), &file_name, &mime, iso_for_date(&date, None)) {
                    attachments.push(attachment);
                }
            }
            if text.trim().is_empty() && attachments.is_empty() {
                output.skipped += 1;
                continue;
            }
            output.entries.push(ImportedJournalEntry {
                external_id: Some(format!("{}-{title}", created.as_deref().unwrap_or("").trim())),
                date: date.clone(),
                body: join_body_parts(&[text, hashtags(&tags).join(" ")]),
                title: if title.is_empty() { None } else { Some(title) },
                kind: JournalEntryKind::Imported,
                format: JournalEntryFormat::Plain,
                source: JournalEntrySource::Evernote,
                created_at: iso_for_date(&date, None),
                tags,
                show_on_calendar: false,
                attachments,
            });
        }
    }
    finalize_output(output, "evernote", Some(JournalImportSource::Evernote))
}

fn parse_keep_object(
    raw: &Map<String, Value>,
    path: &str,
    files: &BTreeMap<String, Vec<u8>>,
) -> Option<ImportedJournalEntry> {
    if raw.get("isTrashed").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    let created_usec = raw.get("createdTimestampUsec").and_then(Value::as_f64).unwrap_or(0.0);
    if created_usec <= 0.0 {
        return None;
    }
    let date = date_key_from_timestamp(&Value::from(created_usec))?;
    let title = raw
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|title| !title.is_empty())
        .map(str::to_string);
    let text = raw.get("textContent").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let list = raw
        .get("listContent")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_object)
                .filter_map(|item| {
                    let value = item.get("text").and_then(Value::as_str).unwrap_or("");
                    if value.is_empty() {
                        None
                    } else if item.get("isChecked").and_then(Value::as_bool) == Some(true) {
                        Some(format!("- [x] {value}"))
                    } else {
                        Some(format!("- {value}"))
                    }
                })
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default();
    let body = join_body_parts(&[text, list.clone()]);
    let tags = raw
        .get("labels")
        .and_then(Value::as_array)
        .map(|labels| {
            labels
                .iter()
                .filter_map(Value::as_object)
                .filter_map(|label| label.get("name").and_then(Value::as_str))
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let mut attachments = Vec::new();
    let mut seen = HashSet::new();
    for attachment in raw.get("attachments").and_then(Value::as_array).cloned().unwrap_or_default() {
        let Some(file_path) = attachment.get("filePath").and_then(Value::as_str) else { continue; };
        if file_path.is_empty() {
            continue;
        }
        let resolved = resolve_path(dirname(path), file_path);
        let Some(bytes) = files.get(&resolved) else { continue; };
        if !seen.insert(resolved.clone()) {
            continue;
        }
        let Some(mime) = mime_from_name(&resolved) else { continue; };
        if let Some(photo) = make_photo_attachment(bytes, basename(&resolved), mime, iso_for_date(&date, None)) {
            attachments.push(photo);
        }
    }
    if body.is_empty() && attachments.is_empty() {
        return None;
    }
    let edited = raw
        .get("userEditedTimestampUsec")
        .and_then(Value::as_f64)
        .map(|value| Value::from((value / 1000.0).floor() as i64));
    Some(ImportedJournalEntry {
        external_id: Some(strip_extension(basename(path)).to_string()),
        date: date.clone(),
        body,
        title,
        kind: JournalEntryKind::Imported,
        format: if list.is_empty() { JournalEntryFormat::Plain } else { JournalEntryFormat::Markdown },
        source: JournalEntrySource::GoogleKeep,
        created_at: iso_for_date(&date, edited.as_ref()),
        tags,
        show_on_calendar: false,
        attachments,
    })
}

fn parse_google_keep_files(files: &BTreeMap<String, Vec<u8>>) -> JournalImportResult {
    let mut output = ParserOutput::default();
    for (path, bytes) in files {
        if !path.to_lowercase().ends_with(".json") {
            continue;
        }
        let Ok(parsed) = serde_json::from_str::<Value>(&decode_text(bytes)) else { continue; };
        let records = parsed.as_array().cloned().unwrap_or_else(|| vec![parsed]);
        for record in records {
            let Some(raw) = record.as_object() else { continue; };
            if raw.get("isTrashed").and_then(Value::as_bool) == Some(true)
                || raw.get("createdTimestampUsec").and_then(Value::as_f64).is_none()
            {
                continue;
            }
            if let Some(entry) = parse_keep_object(raw, path, files) {
                output.entries.push(entry);
            } else {
                output.skipped += 1;
            }
        }
    }
    finalize_output(output, "google_keep", Some(JournalImportSource::GoogleKeep))
}

const BEAR_BUNDLE_KEY: &str = "net.shinyfrog.bear";

fn parse_bear_files(files: &BTreeMap<String, Vec<u8>>) -> JournalImportResult {
    let mut output = ParserOutput::default();
    let mut by_base_name = HashMap::new();
    for path in files.keys() {
        by_base_name.entry(basename(path).to_lowercase()).or_insert_with(|| path.clone());
    }
    for (path, bytes) in files {
        if basename(path).to_lowercase() != "info.json" {
            continue;
        }
        let dir = dirname(path);
        let info = serde_json::from_str::<Value>(&decode_text(bytes))
            .ok()
            .and_then(|parsed| parsed.get(BEAR_BUNDLE_KEY).and_then(Value::as_object).cloned());
        let Some(info) = info else { continue; };
        let Some(unique_id) = info.get("uniqueIdentifier").and_then(Value::as_str).filter(|value| !value.is_empty()) else {
            continue;
        };
        if info.get("trashed").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let text_path = ["text.md", "text.markdown", "text.txt"]
            .iter()
            .map(|name| if dir.is_empty() { name.to_string() } else { format!("{dir}/{name}") })
            .find(|candidate| files.contains_key(candidate));
        let Some(text_path) = text_path else { continue; };
        let raw_text = decode_text(files.get(&text_path).unwrap());
        if raw_text.trim().is_empty() {
            output.skipped += 1;
            continue;
        }
        let parsed_date = info
            .get("creationDate")
            .and_then(Value::as_str)
            .and_then(|value| DateTime::parse_from_rfc3339(value).ok());
        let Some(parsed_date) = parsed_date else {
            output.undated += 1;
            continue;
        };
        let date = to_date_key(parsed_date.with_timezone(&Local).date_naive());
        let attachments = markdown_photos(
            &raw_text,
            &text_path,
            files,
            &by_base_name,
            iso_for_date(&date, None),
        );
        output.entries.push(ImportedJournalEntry {
            external_id: Some(unique_id.to_string()),
            date: date.clone(),
            body: clean_markdown_body(&raw_text),
            title: None,
            kind: JournalEntryKind::Imported,
            format: JournalEntryFormat::Markdown,
            source: JournalEntrySource::Bear,
            created_at: iso_for_date(&date, info.get("creationDate")),
            tags: Vec::new(),
            show_on_calendar: false,
            attachments,
        });
    }
    finalize_output(output, "bear", Some(JournalImportSource::Bear))
}

#[derive(Clone, Debug)]
struct MarkdownFile {
    path: String,
    key: String,
    name: String,
    title: Option<String>,
    properties: Vec<(String, String)>,
    front_matter: BTreeMap<String, String>,
    lines: Vec<String>,
}

fn parse_markdown_file(path: &str, raw_text: &str) -> MarkdownFile {
    let mut text = raw_text.replace("\r\n", "\n").replace('\r', "\n");
    let mut front_matter = BTreeMap::new();
    let front = Regex::new(r"^---\n([\s\S]*?)\n---\n?").unwrap();
    if let Some(captures) = front.captures(&text) {
        for line in captures[1].lines() {
            if let Some(property) = Regex::new(r"^([^:\n]{1,40}):\s+(.+)$").unwrap().captures(line.trim()) {
                front_matter.insert(
                    property[1].trim().to_lowercase(),
                    property[2].trim().trim_matches(['"', '\'']).to_string(),
                );
            }
        }
        text = text[captures.get(0).unwrap().end()..].to_string();
    }
    let lines = text.lines().map(str::to_string).collect::<Vec<_>>();
    let mut index = 0;
    while index < lines.len() && lines[index].trim().is_empty() {
        index += 1;
    }
    let heading = Regex::new(r"^(#{1,6})\s+(.*)$").unwrap();
    let mut title = None;
    if let Some(captures) = lines.get(index).and_then(|line| heading.captures(line)) {
        if captures[1].len() == 1 {
            let heading_text = captures[2].trim();
            let looks_like_date = parse_flexible_date(heading_text, DateOrder::DayFirst).is_some()
                || parse_flexible_date(heading_text, DateOrder::MonthFirst).is_some()
                || parse_heading_date(heading_text, DateOrder::DayFirst).is_some()
                || parse_heading_date(heading_text, DateOrder::MonthFirst).is_some();
            if !looks_like_date {
                title = Some(heading_text.to_string());
                index += 1;
            }
        }
    }
    let properties_pattern = Regex::new(r"^([^:\n]{1,40}):\s+(.+)$").unwrap();
    let mut properties = Vec::new();
    let mut cursor = index;
    while cursor < lines.len() && lines[cursor].trim().is_empty() {
        cursor += 1;
    }
    while cursor < lines.len() {
        let line = &lines[cursor];
        let Some(property) = properties_pattern.captures(line) else { break; };
        if heading.is_match(line) {
            break;
        }
        properties.push((property[1].trim().to_string(), property[2].trim().to_string()));
        cursor += 1;
    }
    let stem = strip_extension(basename(path));
    let bear_suffix = Regex::new(r"\s+([0-9a-f]{32})$").unwrap();
    let key = bear_suffix
        .captures(stem)
        .map(|captures| captures[1].to_string())
        .unwrap_or_else(|| path.to_string());
    let name = bear_suffix.replace(stem, "").to_string();
    MarkdownFile {
        path: path.to_string(),
        key,
        name,
        title,
        properties,
        front_matter,
        lines: lines[index..].to_vec(),
    }
}

#[derive(Clone, Debug)]
struct HeadingEntry {
    date: ParsedDate,
    title: Option<String>,
    lines: Vec<String>,
}

fn parse_heading_date(text: &str, order: DateOrder) -> Option<(ParsedDate, Option<String>)> {
    if let Some(direct) = parse_flexible_date(text, order) {
        return Some((direct, None));
    }
    let separator = Regex::new(r"\s+[—–|-]\s+|:\s+").unwrap();
    let separator = separator.find(text)?;
    let left = parse_flexible_date(&text[..separator.start()], order)?;
    let title = text[separator.end()..].trim();
    Some((left, if title.is_empty() { None } else { Some(title.to_string()) }))
}

fn markdown_heading_entries(lines: &[String], order: DateOrder) -> (Vec<HeadingEntry>, Vec<String>) {
    let heading_pattern = Regex::new(r"^(#{1,6})\s+(.*)$").unwrap();
    let time_pattern = Regex::new(r"\s*\((\d{1,2}):(\d{2})\)\s*$").unwrap();
    let mut entries: Vec<HeadingEntry> = Vec::new();
    let mut preamble = Vec::new();
    let mut current_date: Option<(ParsedDate, usize)> = None;
    for line in lines {
        if let Some(heading) = heading_pattern.captures(line) {
            let level = heading[1].len();
            let text = heading[2].trim();
            if let Some((date, title)) = parse_heading_date(text, order) {
                current_date = Some((date.clone(), level));
                entries.push(HeadingEntry { date, title, lines: Vec::new() });
                continue;
            }
            if let Some(time) = time_pattern.captures(text) {
                if let Some((current, current_level)) = &current_date {
                    if level > *current_level {
                        let title_text = text[..time.get(0).unwrap().start()].trim();
                        let hours = time[1].parse::<u32>().unwrap();
                        let minutes = time[2].parse::<u32>().unwrap();
                        if let Some(date) = current.date.date().and_hms_opt(hours, minutes, 0) {
                            entries.push(HeadingEntry {
                                date: ParsedDate { date, has_time: true },
                                title: if title_text.eq_ignore_ascii_case("note") || title_text.is_empty() {
                                    None
                                } else {
                                    Some(title_text.to_string())
                                },
                                lines: Vec::new(),
                            });
                            continue;
                        }
                    }
                }
            }
        }
        if entries.is_empty() {
            preamble.push(line.clone());
        } else {
            entries.last_mut().unwrap().lines.push(line.clone());
        }
    }
    (entries, preamble)
}

fn is_date_property(key: &str) -> bool {
    Regex::new(r"(?i)^(date|created|created at|created_at|created on|creation date|day|when|time|datetime|datum|fecha)$")
        .unwrap()
        .is_match(key)
}

fn resolve_markdown_file_date(file: &MarkdownFile, order: DateOrder) -> Option<(ParsedDate, Option<String>)> {
    for (key, value) in &file.front_matter {
        if is_date_property(key) {
            if let Some(parsed) = parse_flexible_date(value, order) {
                return Some((parsed, None));
            }
        }
    }
    let property_date = file
        .properties
        .iter()
        .filter(|(key, _)| is_date_property(key))
        .find_map(|(key, value)| {
            parse_flexible_date(value, order).map(|date| (date, format!("{key}: {value}")))
        });
    let title_date = file.title.as_deref().and_then(|title| parse_flexible_date(title, order));
    if let Some(title_date) = title_date {
        if let Some((property_date, line)) = property_date {
            if property_date.has_time && !title_date.has_time && property_date.date.date() == title_date.date.date() {
                return Some((property_date, Some(line)));
            }
        }
        return Some((title_date, None));
    }
    if let Some((date, line)) = property_date {
        return Some((date, Some(line)));
    }
    if let Some(date) = parse_flexible_date(&file.name, order) {
        return Some((date, None));
    }
    parse_date_from_file_name(&file.name).map(|date| {
        (
            ParsedDate {
                date: date.to_naive_date().and_hms_opt(0, 0, 0).unwrap(),
                has_time: false,
            },
            None,
        )
    })
}

fn markdown_photos(
    text: &str,
    path: &str,
    files: &BTreeMap<String, Vec<u8>>,
    by_base_name: &HashMap<String, String>,
    created_at: Timestamp,
) -> Vec<JournalAttachment> {
    let mut attachments = Vec::new();
    let mut seen = HashSet::new();
    let mut add_path = |candidate: &str| {
        if candidate.is_empty() || seen.contains(candidate) {
            return;
        }
        let Some(bytes) = files.get(candidate) else { return; };
        let Some(mime) = mime_from_name(candidate) else { return; };
        seen.insert(candidate.to_string());
        if let Some(attachment) = make_photo_attachment(bytes, basename(candidate), mime, created_at.clone()) {
            attachments.push(attachment);
        }
    };
    let markdown_image = Regex::new(r"!\[[^\]]*\]\(([^)]*)\)").unwrap();
    for captures in markdown_image.captures_iter(text) {
        let target = captures[1].trim();
        let target = Regex::new(r#"\s+\".*\"$"#).unwrap().replace(target, "");
        if target.is_empty() {
            continue;
        }
        let target = percent_decode(&target);
        let resolved = resolve_path(dirname(path), &target);
        if files.contains_key(&resolved) {
            add_path(&resolved);
        } else if let Some(fallback) = by_base_name.get(&basename(&resolved).to_lowercase()) {
            add_path(fallback);
        }
    }
    let wiki_image = Regex::new(r"!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]").unwrap();
    for captures in wiki_image.captures_iter(text) {
        let target = basename(captures[1].trim()).to_lowercase();
        if let Some(found) = by_base_name.get(&target) {
            add_path(found);
        }
    }
    attachments.truncate(MAX_IMPORT_PHOTOS_PER_ENTRY);
    attachments
}

fn format_date_time_key(date: &NaiveDateTime) -> String {
    date.format("%Y-%m-%dT%H:%M").to_string()
}

fn parse_markdown_files(
    files: &BTreeMap<String, Vec<u8>>,
    source: JournalImportSource,
) -> JournalImportResult {
    parse_markdown_files_with_date_order(files, source, default_date_order())
}

fn parse_markdown_files_with_date_order(
    files: &BTreeMap<String, Vec<u8>>,
    source: JournalImportSource,
    fallback: DateOrder,
) -> JournalImportResult {
    let mut by_base_name = HashMap::new();
    for path in files.keys() {
        by_base_name.entry(basename(path).to_lowercase()).or_insert_with(|| path.clone());
    }
    let markdown_files = files
        .iter()
        .filter(|(path, _)| has_extension(path, &[".md", ".markdown", ".txt"]))
        .map(|(path, bytes)| parse_markdown_file(path, &decode_text(bytes)))
        .collect::<Vec<_>>();
    let mut date_texts = Vec::new();
    let heading = Regex::new(r"^(#{1,6})\s+(.*)$").unwrap();
    for file in &markdown_files {
        date_texts.extend(file.properties.iter().map(|(_, value)| value.clone()));
        date_texts.push(file.title.clone().unwrap_or_default());
        date_texts.extend(
            file.lines
                .iter()
                .filter_map(|line| heading.captures(line).map(|captures| captures[2].to_string())),
        );
    }
    let order = detect_date_order(&date_texts, fallback);
    let mut entries = Vec::new();
    let mut undated = 0;
    for file in markdown_files {
        let (mut heading_entries, preamble) = markdown_heading_entries(&file.lines, order);
        let preamble_lines = preamble
            .iter()
            .skip_while(|line| line.trim().is_empty())
            .cloned()
            .collect::<Vec<_>>();
        let preamble_len = preamble_lines.iter().rev().take_while(|line| line.trim().is_empty()).count();
        let preamble_lines = preamble_lines[..preamble_lines.len() - preamble_len].to_vec();
        if !heading_entries.is_empty() && !preamble_lines.is_empty() {
            let mut lines = preamble_lines;
            lines.push(String::new());
            lines.extend(heading_entries[0].lines.clone());
            heading_entries[0].lines = lines;
        }
        let file_date = if heading_entries.is_empty() {
            resolve_markdown_file_date(&file, order)
        } else {
            None
        };
        if let Some((file_date, property_line)) = file_date {
            let lines = file
                .lines
                .iter()
                .filter(|line| property_line.as_ref().is_none_or(|property| line.trim() != property))
                .cloned()
                .collect::<Vec<_>>()
                .join("\n");
            let date = to_date_key(file_date.date.date());
            let attachments = markdown_photos(&lines, &file.path, files, &by_base_name, iso_for_date(&date, None));
            let body = clean_markdown_body(
                &Regex::new(r"(?m)^\d+ photos?$")
                    .unwrap()
                    .replace_all(&lines, ""),
            );
            entries.push(ImportedJournalEntry {
                external_id: Some(file.key.clone()),
                date: date.clone(),
                body,
                title: file.title.clone().filter(|title| parse_flexible_date(title, order).is_none()),
                kind: JournalEntryKind::Imported,
                format: JournalEntryFormat::Markdown,
                source: import_to_entry_source(source),
                created_at: iso_for_date(&date, None),
                tags: Vec::new(),
                show_on_calendar: false,
                attachments,
            });
            continue;
        }
        if heading_entries.is_empty() {
            undated += 1;
            continue;
        }
        let key = if file.key != file.path {
            file.key.clone()
        } else {
            Regex::new(r"\d{4}[-_.]\d{2}[-_.]\d{2}")
                .unwrap()
                .replace_all(&file.name, "")
                .trim_end_matches(['-', '_', ' '])
                .trim()
                .to_string()
        };
        let mut seen_times: HashMap<String, usize> = HashMap::new();
        for heading in heading_entries {
            let stamp = format_date_time_key(&heading.date.date);
            let duplicate = seen_times.get(&stamp).copied().unwrap_or(0);
            seen_times.insert(stamp.clone(), duplicate + 1);
            let content = heading
                .lines
                .iter()
                .filter(|line| !Regex::new(r"^\d+ photos?$").unwrap().is_match(line.trim()))
                .cloned()
                .collect::<Vec<_>>()
                .join("\n");
            let date = to_date_key(heading.date.date.date());
            let attachments = markdown_photos(&content, &file.path, files, &by_base_name, iso_for_date(&date, None));
            let body = clean_markdown_body(&content);
            if body.is_empty() && attachments.is_empty() {
                continue;
            }
            entries.push(ImportedJournalEntry {
                external_id: Some(format!("{key}#{stamp}#{duplicate}")),
                date: date.clone(),
                body,
                title: heading.title,
                kind: JournalEntryKind::Imported,
                format: JournalEntryFormat::Markdown,
                source: import_to_entry_source(source),
                created_at: iso_for_date(&date, None),
                tags: Vec::new(),
                show_on_calendar: false,
                attachments,
            });
        }
    }
    let format = serde_json::to_value(source).unwrap().as_str().unwrap().to_string();
    finalize_output(ParserOutput { entries, skipped: 0, undated, too_long: 0 }, format, Some(source))
}

fn import_to_entry_source(source: JournalImportSource) -> JournalEntrySource {
    match source {
        JournalImportSource::DayOne => JournalEntrySource::DayOne,
        JournalImportSource::AppleJournal => JournalEntrySource::AppleJournal,
        JournalImportSource::Notion => JournalEntrySource::Notion,
        JournalImportSource::Obsidian => JournalEntrySource::Obsidian,
        JournalImportSource::Daylio => JournalEntrySource::Daylio,
        JournalImportSource::Evernote => JournalEntrySource::Evernote,
        JournalImportSource::GoogleKeep => JournalEntrySource::GoogleKeep,
        JournalImportSource::Bear => JournalEntrySource::Bear,
        JournalImportSource::AppleNotes => JournalEntrySource::AppleNotes,
        JournalImportSource::Markdown => JournalEntrySource::Markdown,
        JournalImportSource::Superfocus => JournalEntrySource::Json,
        JournalImportSource::Csv => JournalEntrySource::Csv,
    }
}

fn parse_html_import(contents: &str, file_name: &str) -> JournalImportResult {
    let source = source_from_file_name(file_name, JournalEntrySource::Html);
    let title = Regex::new(r"(?is)<title[^>]*>([\s\S]*?)</title>")
        .unwrap()
        .captures(contents)
        .map(|captures| html_to_text(&captures[1]));
    let text = html_to_text(contents);
    if text.is_empty() {
        return finalize_output(ParserOutput { skipped: 1, ..ParserOutput::default() }, serde_json::to_value(source).unwrap().as_str().unwrap(), None);
    }
    let prefix = text.chars().take(80).collect::<String>();
    let date = parse_date_from_file_name(file_name).or_else(|| parse_date_text(&prefix));
    let Some(date) = date else {
        return finalize_output(ParserOutput { undated: 1, ..ParserOutput::default() }, serde_json::to_value(source).unwrap().as_str().unwrap(), None);
    };
    finalize_output(
        ParserOutput {
            entries: vec![ImportedJournalEntry {
                external_id: None,
                date: date.clone(),
                body: text,
                title,
                kind: JournalEntryKind::Imported,
                format: JournalEntryFormat::Plain,
                source,
                created_at: iso_for_date(&date, None),
                tags: Vec::new(),
                show_on_calendar: false,
                attachments: Vec::new(),
            }],
            ..ParserOutput::default()
        },
        serde_json::to_value(source).unwrap().as_str().unwrap(),
        None,
    )
}

fn empty_result(format: impl Into<String>, source: Option<JournalImportSource>) -> JournalImportResult {
    JournalImportResult {
        format: format.into(),
        source,
        entries: Vec::new(),
        skipped: 0,
        undated: 0,
        too_long: 0,
        photos: 0,
    }
}

fn detect_files_source(files: &BTreeMap<String, Vec<u8>>) -> JournalImportSource {
    if files.keys().any(|name| name.to_lowercase().ends_with(".enex")) {
        return JournalImportSource::Evernote;
    }
    for (path, bytes) in files {
        if basename(path).to_lowercase() == "info.json" && decode_text(bytes).contains(BEAR_BUNDLE_KEY) {
            return JournalImportSource::Bear;
        }
    }
    for (path, bytes) in files {
        if !path.to_lowercase().ends_with(".json") {
            continue;
        }
        if let Ok(parsed) = serde_json::from_str::<Value>(&decode_text(bytes)) {
            if let Some(record) = parsed.as_object() {
                if record.get("format").and_then(Value::as_str) == Some("superfocus-journal")
                    || record.get("collections").is_some_and(Value::is_object)
                {
                    return JournalImportSource::Superfocus;
                }
                if record.get("entries").is_some_and(Value::is_array) {
                    return JournalImportSource::DayOne;
                }
                if record.contains_key("createdTimestampUsec") {
                    return JournalImportSource::GoogleKeep;
                }
            }
            if parsed.as_array().is_some_and(|items| {
                items.iter().any(|item| item.as_object().is_some_and(|raw| raw.contains_key("createdTimestampUsec")))
            }) {
                return JournalImportSource::GoogleKeep;
            }
        }
    }
    if files.keys().any(|name| Regex::new(r"(?i)\.html?$").unwrap().is_match(name)) {
        return JournalImportSource::AppleJournal;
    }
    if files.keys().any(|name| name.to_lowercase().ends_with(".csv")) {
        for (path, bytes) in files {
            if !path.to_lowercase().ends_with(".csv") {
                continue;
            }
            let rows = parse_csv_rows(&decode_text(bytes));
            let header = rows.first().map(|row| row.iter().map(|cell| cell.trim().to_lowercase()).collect::<Vec<_>>()).unwrap_or_default();
            if header.contains(&"full_date".to_string())
                || (header.contains(&"mood".to_string()) && header.contains(&"activities".to_string()))
            {
                return JournalImportSource::Daylio;
            }
        }
        return JournalImportSource::Csv;
    }
    if files.keys().any(|name| has_extension(name, &[".md", ".markdown", ".txt"])) {
        return JournalImportSource::Markdown;
    }
    if files.keys().any(|name| name.to_lowercase().ends_with(".json")) {
        return JournalImportSource::DayOne;
    }
    JournalImportSource::Markdown
}

pub fn parse_journal_import_files(
    input_files: &[JournalImportFile],
    source: Option<JournalImportSource>,
) -> Result<JournalImportResult> {
    let files = expand_journal_import_files(input_files)?;
    if files.is_empty() {
        return Ok(empty_result(
            source.map(|source| serde_json::to_value(source).unwrap().as_str().unwrap().to_string()).unwrap_or_else(|| "auto".to_string()),
            source,
        ));
    }
    let resolved = source.unwrap_or_else(|| detect_files_source(&files));
    let result = match resolved {
        JournalImportSource::DayOne => parse_day_one_files(&files),
        JournalImportSource::AppleJournal => parse_apple_journal_files(&files),
        JournalImportSource::Daylio => parse_daylio_files(&files),
        JournalImportSource::Evernote => parse_evernote_files(&files),
        JournalImportSource::GoogleKeep => parse_google_keep_files(&files),
        JournalImportSource::Bear => parse_bear_files(&files),
        JournalImportSource::Notion
        | JournalImportSource::Obsidian
        | JournalImportSource::AppleNotes
        | JournalImportSource::Markdown => parse_markdown_files(&files, resolved),
        JournalImportSource::Superfocus => {
            let mut output = ParserOutput::default();
            let mut matched = false;
            for (path, bytes) in &files {
                if !path.to_lowercase().ends_with(".json") {
                    continue;
                }
                let Some(result) = parse_json_entries_from_text(&decode_text(bytes), path)? else { continue; };
                matched = true;
                output.entries.extend(result.entries);
                output.skipped += result.skipped;
                output.undated += result.undated;
            }
            if !matched {
                empty_result("superfocus-journal", Some(JournalImportSource::Superfocus))
            } else {
                finalize_output(output, "superfocus-journal", Some(JournalImportSource::Superfocus))
            }
        }
        JournalImportSource::Csv => parse_generic_csv_files(&files),
    };
    Ok(result)
}

pub fn parse_journal_import(file_name: &str, contents: &str) -> Result<JournalImportResult> {
    let lower = file_name.to_lowercase();
    let trimmed = contents.trim();
    if lower.ends_with(".enex") {
        return Ok(parse_evernote_files(&BTreeMap::from([(file_name.to_string(), contents.as_bytes().to_vec())])));
    }
    if lower.ends_with(".json") {
        if let Some(result) = parse_json_entries_from_text(contents, file_name)? {
            return Ok(result);
        }
        return Err(CoreError::import("That JSON file has no journal entries."));
    }
    if trimmed.starts_with('{') || trimmed.starts_with('[') {
        if let Some(result) = parse_json_entries_from_text(contents, file_name)? {
            return Ok(result);
        }
    }
    if lower.ends_with(".csv") {
        let rows = parse_csv_rows(contents);
        let header = rows.first().map(|row| row.iter().map(|cell| cell.trim().to_lowercase()).collect::<Vec<_>>()).unwrap_or_default();
        let is_daylio = lower.contains("daylio")
            || header.contains(&"full_date".to_string())
            || (header.contains(&"mood".to_string()) && header.contains(&"activities".to_string()));
        let map = BTreeMap::from([(file_name.to_string(), contents.as_bytes().to_vec())]);
        return Ok(if is_daylio { parse_daylio_files(&map) } else { parse_generic_csv_files(&map) });
    }
    if lower.ends_with(".html") || lower.ends_with(".htm") {
        return Ok(parse_html_import(contents, file_name));
    }
    let source = source_from_file_name(file_name, JournalEntrySource::Markdown);
    let resolved = match source {
        JournalEntrySource::Notion => JournalImportSource::Notion,
        JournalEntrySource::Obsidian => JournalImportSource::Obsidian,
        JournalEntrySource::AppleNotes => JournalImportSource::AppleNotes,
        _ => JournalImportSource::Markdown,
    };
    Ok(parse_markdown_files(
        &BTreeMap::from([(file_name.to_string(), contents.as_bytes().to_vec())]),
        resolved,
    ))
}

#[derive(Default)]
struct Dedupe {
    ids: HashSet<String>,
    keys: HashSet<String>,
}

fn dedupe_key(date: &DateKey, body: &str, attachments: &[JournalAttachment]) -> String {
    let body = body.trim();
    if !body.is_empty() {
        return format!("{}:{body}", date.as_str());
    }
    let first_photo = attachments
        .iter()
        .find(|attachment| attachment.kind == JournalAttachmentKind::Photo && !attachment.data_url.is_empty());
    first_photo
        .map(|photo| format!("{}::photo:{}", date.as_str(), photo.data_url))
        .unwrap_or_else(|| format!("{}:", date.as_str()))
}

impl Dedupe {
    fn remember(&mut self, external_id: &Option<String>, id: Option<String>, date: &DateKey, body: &str, attachments: &[JournalAttachment]) {
        if let Some(id) = id {
            self.ids.insert(id);
        }
        if let Some(external_id) = external_id {
            self.ids.insert(external_id.clone());
        }
        self.keys.insert(dedupe_key(date, body, attachments));
    }

    fn is_known(&self, external_id: &Option<String>, date: &DateKey, body: &str, attachments: &[JournalAttachment]) -> bool {
        if let Some(external_id) = external_id.as_ref().filter(|id| !id.is_empty()) {
            self.ids.contains(external_id)
        } else {
            self.keys.contains(&dedupe_key(date, body, attachments))
        }
    }
}

#[derive(Clone, Debug)]
pub struct ImportJournalResult {
    pub imported: usize,
    pub skipped: usize,
    pub undated: usize,
    pub entries: Vec<JournalEntry>,
}

pub fn import_journal_entries(store: &LocalStore, result: &JournalImportResult) -> Result<ImportJournalResult> {
    let existing = store.journal_entries.list()?;
    let mut dedupe = Dedupe::default();
    for entry in &existing {
        dedupe.remember(&entry.external_id, Some(entry.id.to_string()), &entry.date, &entry.body, &entry.attachments);
    }
    let mut saved = Vec::new();
    let mut skipped = result.skipped;
    for item in &result.entries {
        if dedupe.is_known(&item.external_id, &item.date, &item.body, &item.attachments) {
            skipped += 1;
            continue;
        }
        let mut input = CreateJournalEntryInput::new(item.body.clone());
        input.date = Some(item.date.clone());
        input.kind = Some(item.kind);
        input.created_at = Some(item.created_at.clone());
        input.title = item.title.clone();
        input.format = Some(item.format);
        input.show_on_calendar = Some(item.show_on_calendar);
        input.tags = Some(item.tags.clone());
        input.attachments = Some(item.attachments.clone());
        input.source = Some(item.source);
        input.external_id = item.external_id.clone();
        let entry = create_journal_entry(input)?;
        store.journal_entries.save(&entry)?;
        dedupe.remember(&entry.external_id, Some(entry.id.to_string()), &entry.date, &entry.body, &entry.attachments);
        saved.push(entry);
    }
    Ok(ImportJournalResult { imported: saved.len(), skipped, undated: result.undated, entries: saved })
}

#[derive(Clone, Debug)]
pub struct JournalImportPreview {
    pub new_entries: Vec<ImportedJournalEntry>,
    pub known: usize,
    pub photos: usize,
    pub first: Option<DateKey>,
    pub last: Option<DateKey>,
    pub undated: usize,
    pub too_long: usize,
    pub day_only: bool,
}

pub fn preview_journal_import(existing: &[JournalEntry], result: &JournalImportResult) -> JournalImportPreview {
    let mut dedupe = Dedupe::default();
    for entry in existing {
        dedupe.remember(&entry.external_id, Some(entry.id.to_string()), &entry.date, &entry.body, &entry.attachments);
    }
    let mut new_entries = Vec::new();
    for entry in &result.entries {
        if dedupe.is_known(&entry.external_id, &entry.date, &entry.body, &entry.attachments) {
            continue;
        }
        new_entries.push(entry.clone());
        dedupe.remember(&entry.external_id, None, &entry.date, &entry.body, &entry.attachments);
    }
    let mut dates = new_entries.iter().map(|entry| entry.date.clone()).collect::<Vec<_>>();
    dates.sort();
    JournalImportPreview {
        photos: count_photos(&new_entries),
        known: result.entries.len() - new_entries.len(),
        first: dates.first().cloned(),
        last: dates.last().cloned(),
        undated: result.undated,
        too_long: result.too_long,
        day_only: result.source == Some(JournalImportSource::AppleJournal) && !new_entries.is_empty(),
        new_entries,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gtd_407_archive_reads_enforce_the_actual_decompressed_size() {
        assert!(read_archive_entry(Cursor::new(b"actual bytes".to_vec()), 3).is_err());
        assert_eq!(read_archive_entry(Cursor::new(b"abc".to_vec()), 3).unwrap(), b"abc");
    }

    #[test]
    fn gtd_407_ambiguous_markdown_dates_follow_the_system_date_order() {
        assert_eq!(default_date_order_for_locale(Some("en-US")), DateOrder::MonthFirst);
        assert_eq!(default_date_order_for_locale(Some("en_GB")), DateOrder::DayFirst);
        assert_eq!(default_date_order_for_locale(Some("fr-FR")), DateOrder::DayFirst);
        assert_eq!(default_date_order_for_locale(Some("en-CA")), DateOrder::MonthFirst);
        assert_eq!(default_date_order_for_locale(Some("en-ZA")), DateOrder::MonthFirst);
        assert_eq!(default_date_order_for_locale(Some("fr-CA")), DateOrder::MonthFirst);
        assert_eq!(default_date_order_for_locale(Some("zh-HK")), DateOrder::DayFirst);
        assert_eq!(default_date_order_for_locale(Some("zh-Hant-HK")), DateOrder::DayFirst);
        assert_eq!(default_date_order_for_locale(Some("en-Latn-CA")), DateOrder::MonthFirst);
        let files = BTreeMap::from([("01.02.2026.md".to_string(), b"A day-first note".to_vec())]);
        let result = parse_markdown_files_with_date_order(&files, JournalImportSource::Markdown, DateOrder::DayFirst);
        assert_eq!(result.entries[0].date.as_str(), "2026-02-01");
    }
}
