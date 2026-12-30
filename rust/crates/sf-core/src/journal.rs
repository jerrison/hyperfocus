//! Journal entries, filtering, calendar projection and JSON export.
//!
//! Ported from `packages/core/src/journal.ts` for GTD-407. Entry fields and the
//! `superfocus-journal` v1 payload remain compatible with the TypeScript app.

use crate::date::date_key_of_timestamp;
use crate::domain::{
    DateKey, JournalAttachment, JournalAttachmentKind, JournalEntry, JournalEntryFormat,
    JournalEntryKind, JournalEntrySource, Timestamp,
};
use crate::error::Result;
use crate::ids::JournalEntryId;
use crate::validation::Validate;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug)]
pub struct CreateJournalEntryInput {
    pub body: String,
    pub date: Option<DateKey>,
    pub kind: Option<JournalEntryKind>,
    pub title: Option<String>,
    pub format: Option<JournalEntryFormat>,
    pub show_on_calendar: Option<bool>,
    pub tags: Option<Vec<String>>,
    pub attachments: Option<Vec<JournalAttachment>>,
    pub source: Option<JournalEntrySource>,
    pub external_id: Option<String>,
    pub created_at: Option<Timestamp>,
    pub now: Option<Timestamp>,
}

impl CreateJournalEntryInput {
    pub fn new(body: impl Into<String>) -> Self {
        Self {
            body: body.into(),
            date: None,
            kind: None,
            title: None,
            format: None,
            show_on_calendar: None,
            tags: None,
            attachments: None,
            source: None,
            external_id: None,
            created_at: None,
            now: None,
        }
    }
}

pub fn create_journal_entry(input: CreateJournalEntryInput) -> Result<JournalEntry> {
    let now = input.now.unwrap_or_else(Timestamp::now);
    let created_at = input.created_at.unwrap_or_else(|| now.clone());
    let date = input.date.unwrap_or_else(|| date_key_of_timestamp(&now));
    let entry = JournalEntry {
        id: JournalEntryId::new(),
        body: input.body,
        date,
        kind: input.kind.unwrap_or(JournalEntryKind::Note),
        created_at,
        updated_at: None,
        title: input.title,
        format: input.format.unwrap_or_default(),
        show_on_calendar: input.show_on_calendar.unwrap_or(false),
        tags: input.tags.unwrap_or_default(),
        attachments: input.attachments.unwrap_or_default(),
        source: input.source.unwrap_or_default(),
        external_id: input.external_id,
    };
    entry.validate()?;
    Ok(entry)
}

#[derive(Clone, Debug, Default)]
pub struct JournalEntryPatch {
    pub body: Option<String>,
    pub date: Option<DateKey>,
    pub kind: Option<JournalEntryKind>,
    pub title: Option<Option<String>>,
    pub format: Option<JournalEntryFormat>,
    pub show_on_calendar: Option<bool>,
    pub tags: Option<Vec<String>>,
    pub attachments: Option<Vec<JournalAttachment>>,
}

pub fn update_journal_entry(
    entry: &JournalEntry,
    patch: JournalEntryPatch,
    now: Timestamp,
) -> Result<JournalEntry> {
    let updated = JournalEntry {
        body: patch.body.unwrap_or_else(|| entry.body.clone()),
        date: patch.date.unwrap_or_else(|| entry.date.clone()),
        kind: patch.kind.unwrap_or(entry.kind),
        title: patch.title.unwrap_or_else(|| entry.title.clone()),
        format: patch.format.unwrap_or(entry.format),
        show_on_calendar: patch.show_on_calendar.unwrap_or(entry.show_on_calendar),
        tags: patch.tags.unwrap_or_else(|| entry.tags.clone()),
        attachments: patch.attachments.unwrap_or_else(|| entry.attachments.clone()),
        updated_at: Some(now),
        ..entry.clone()
    };
    updated.validate()?;
    Ok(updated)
}

pub fn sort_journal_entries(entries: &[JournalEntry]) -> Vec<JournalEntry> {
    let mut sorted = entries.to_vec();
    sorted.sort_by(|a, b| {
        b.date
            .cmp(&a.date)
            .then_with(|| b.created_at.cmp(&a.created_at))
            .then_with(|| a.id.cmp(&b.id))
    });
    sorted
}

#[derive(Clone, Debug, Default)]
pub struct JournalFilter {
    pub kind: Option<JournalEntryKind>,
    pub month: Option<String>,
    pub search: Option<String>,
}

pub fn filter_journal_entries(entries: &[JournalEntry], filter: &JournalFilter) -> Vec<JournalEntry> {
    let search = filter
        .search
        .as_deref()
        .unwrap_or("")
        .trim()
        .to_lowercase();
    let filtered = entries.iter().filter(|entry| {
        if filter.kind.is_some_and(|kind| entry.kind != kind) {
            return false;
        }
        if filter
            .month
            .as_deref()
            .is_some_and(|month| !entry.date.as_str().starts_with(&format!("{month}-")))
        {
            return false;
        }
        if !search.is_empty() {
            let haystack = std::iter::once(entry.title.as_deref().unwrap_or(""))
                .chain(std::iter::once(entry.body.as_str()))
                .chain(entry.tags.iter().map(String::as_str))
                .collect::<Vec<_>>()
                .join("\n")
                .to_lowercase();
            if !haystack.contains(&search) {
                return false;
            }
        }
        true
    });
    sort_journal_entries(&filtered.cloned().collect::<Vec<_>>())
}

pub fn journal_months(entries: &[JournalEntry]) -> Vec<String> {
    let mut months = entries
        .iter()
        .map(|entry| entry.date.as_str()[..7].to_string())
        .collect::<Vec<_>>();
    months.sort();
    months.dedup();
    months.reverse();
    months
}

pub fn journal_entries_on_calendar(entries: &[JournalEntry]) -> Vec<JournalEntry> {
    sort_journal_entries(
        &entries
            .iter()
            .filter(|entry| entry.show_on_calendar)
            .cloned()
            .collect::<Vec<_>>(),
    )
}

pub fn journal_entries_for_date(entries: &[JournalEntry], date: &DateKey) -> Vec<JournalEntry> {
    sort_journal_entries(
        &entries
            .iter()
            .filter(|entry| entry.show_on_calendar && &entry.date == date)
            .cloned()
            .collect::<Vec<_>>(),
    )
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct JournalSummary {
    pub total: usize,
    pub this_month: usize,
    pub on_calendar: usize,
    pub imported: usize,
    pub today: usize,
}

pub fn journal_summary(entries: &[JournalEntry], today: &DateKey) -> JournalSummary {
    let month = &today.as_str()[..7];
    JournalSummary {
        total: entries.len(),
        this_month: entries
            .iter()
            .filter(|entry| entry.date.as_str().starts_with(&format!("{month}-")))
            .count(),
        on_calendar: entries.iter().filter(|entry| entry.show_on_calendar).count(),
        imported: entries
            .iter()
            .filter(|entry| entry.kind == JournalEntryKind::Imported)
            .count(),
        today: entries.iter().filter(|entry| &entry.date == today).count(),
    }
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn decode_basic_entities(value: &str) -> String {
    value
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn restore_tokens(mut html: String, tokens: &[String]) -> String {
    for _ in 0..8 {
        if !html.contains('\0') {
            break;
        }
        let mut output = String::new();
        let mut rest = html.as_str();
        while let Some(start) = rest.find('\0') {
            output.push_str(&rest[..start]);
            let after = &rest[start + 1..];
            let Some(end) = after.find('\0') else {
                output.push_str(&rest[start..]);
                rest = "";
                break;
            };
            if let Ok(index) = after[..end].parse::<usize>() {
                output.push_str(tokens.get(index).map(String::as_str).unwrap_or(""));
            } else {
                output.push_str(&rest[..start + end + 2]);
            }
            rest = &after[end + 1..];
        }
        output.push_str(rest);
        html = output;
    }
    html
}

fn render_inline_with(text: &str, tokens: &mut Vec<String>) -> String {
    let mut working = String::new();
    let mut chars = text.char_indices().peekable();
    while let Some((index, ch)) = chars.next() {
        if ch == '\\' {
            if let Some(&(_, next)) = chars.peek() {
                if "\\`*_{}[]()#+-.!~|>".contains(next) {
                    chars.next();
                    let marker = format!("\0{}\0", tokens.len());
                    tokens.push(escape_html(&next.to_string()));
                    working.push_str(&marker);
                    continue;
                }
            }
        }
        if ch == '`' {
            let start = index + 1;
            if let Some(end) = text[start..].find('`') {
                let code = &text[start..start + end];
                let marker = format!("\0{}\0", tokens.len());
                tokens.push(format!("<code>{}</code>", escape_html(code)));
                working.push_str(&marker);
                while let Some((next_index, _)) = chars.next() {
                    if next_index == start + end {
                        break;
                    }
                }
                continue;
            }
        }
        working.push(ch);
    }

    let link_re = regex::Regex::new(r"\[([^\]]+)\]\((https?://[^\s)]+|mailto:[^\s)]+)\)")
        .expect("valid link pattern");
    working = link_re
        .replace_all(&working, |captures: &regex::Captures<'_>| {
            let label = restore_tokens(render_inline_with(&captures[1], tokens), tokens);
            let href = escape_html(&decode_basic_entities(&captures[2]));
            let marker = format!("\0{}\0", tokens.len());
            tokens.push(format!(
                "<a href=\"{href}\" target=\"_blank\" rel=\"noopener noreferrer\">{label}</a>"
            ));
            marker
        })
        .into_owned();
    let mut html = escape_html(&decode_basic_entities(&working));
    for (pattern, replacement) in [
        (r"\*\*([^*]+)\*\*", "<strong>$1</strong>"),
        (r"__([^_]+)__", "<u>$1</u>"),
        (r"~~([^~]+)~~", "<s>$1</s>"),
        (r"(^|[^*])\*([^*\n]+)\*", "$1<em>$2</em>"),
    ] {
        html = regex::Regex::new(pattern)
            .expect("valid inline markdown pattern")
            .replace_all(&html, replacement)
            .into_owned();
    }
    html
}

fn render_inline(text: &str) -> String {
    let mut tokens = Vec::new();
    restore_tokens(render_inline_with(text, &mut tokens), &tokens)
}

fn strip_trailing_hard_break(line: &str) -> &str {
    let trailing = line.chars().rev().take_while(|ch| *ch == '\\').count();
    if trailing % 2 == 1 {
        &line[..line.len() - 1]
    } else {
        line
    }
}

pub fn render_journal_attachments_html(attachments: &[JournalAttachment]) -> String {
    attachments
        .iter()
        .map(|attachment| match attachment.kind {
            JournalAttachmentKind::Photo => format!(
                "<figure class=\"journal-photo\"><img src=\"{}\" alt=\"{}\" /></figure>",
                escape_html(&attachment.data_url),
                escape_html(if attachment.name.is_empty() {
                    "Journal photo"
                } else {
                    &attachment.name
                })
            ),
            JournalAttachmentKind::Voice => {
                let transcript = attachment
                    .transcript
                    .as_deref()
                    .filter(|value| !value.is_empty())
                    .map(|value| format!("<figcaption>{}</figcaption>", escape_html(value)))
                    .unwrap_or_default();
                format!(
                    "<figure class=\"journal-voice\"><audio controls src=\"{}\"></audio>{transcript}</figure>",
                    escape_html(&attachment.data_url)
                )
            }
        })
        .collect()
}

pub fn render_journal_html(
    body: &str,
    format: JournalEntryFormat,
    attachments: &[JournalAttachment],
) -> String {
    let attachment_html = render_journal_attachments_html(attachments);
    if format == JournalEntryFormat::Plain {
        let paragraphs = regex::Regex::new(r"\n{2,}")
            .expect("valid paragraph pattern")
            .split(body)
            .map(|paragraph| format!("<p>{}</p>", escape_html(paragraph).replace('\n', "<br />")))
            .collect::<String>();
        return format!("{paragraphs}{attachment_html}");
    }
    let heading_re = regex::Regex::new(r"^(#{1,6})\s+(.+)$").unwrap();
    let task_re = regex::Regex::new(r"^\s*[-*]\s+\[([ xX])\]\s+(.+)$").unwrap();
    let bullet_re = regex::Regex::new(r"^\s*[-*]\s+(.+)$").unwrap();
    let numbered_re = regex::Regex::new(r"^\s*\d+[.)]\s+(.+)$").unwrap();
    let quote_re = regex::Regex::new(r"^>\s?(.*)$").unwrap();
    let mut out = Vec::new();
    let mut list_type: Option<&str> = None;
    let mut paragraph: Vec<String> = Vec::new();
    let close_list = |out: &mut Vec<String>, list_type: &mut Option<&str>| {
        if let Some(kind) = list_type.take() {
            out.push(if kind == "ol" { "</ol>" } else { "</ul>" }.to_string());
        }
    };
    let close_paragraph = |out: &mut Vec<String>, paragraph: &mut Vec<String>| {
        if !paragraph.is_empty() {
            out.push(format!(
                "<p>{}</p>",
                paragraph.iter().map(|line| render_inline(line)).collect::<Vec<_>>().join("<br />")
            ));
            paragraph.clear();
        }
    };
    for raw_line in body.replace("\r\n", "\n").lines() {
        let line = raw_line.trim_end();
        if let Some(captures) = heading_re.captures(line) {
            close_paragraph(&mut out, &mut paragraph);
            close_list(&mut out, &mut list_type);
            let level = captures[1].len();
            out.push(format!("<h{level}>{}</h{level}>", render_inline(&captures[2])));
            continue;
        }
        if let Some(captures) = task_re.captures(line) {
            close_paragraph(&mut out, &mut paragraph);
            if list_type != Some("task") {
                close_list(&mut out, &mut list_type);
                out.push("<ul class=\"journal-task-list\">".to_string());
                list_type = Some("task");
            }
            let checked = captures[1].eq_ignore_ascii_case("x");
            out.push(format!(
                "<li class=\"journal-task-item\"><input type=\"checkbox\" disabled{} /> <span>{}</span></li>",
                if checked { " checked" } else { "" },
                render_inline(&captures[2])
            ));
            continue;
        }
        if let Some(captures) = bullet_re.captures(line) {
            close_paragraph(&mut out, &mut paragraph);
            if list_type != Some("ul") {
                close_list(&mut out, &mut list_type);
                out.push("<ul>".to_string());
                list_type = Some("ul");
            }
            out.push(format!("<li>{}</li>", render_inline(&captures[1])));
            continue;
        }
        if let Some(captures) = numbered_re.captures(line) {
            close_paragraph(&mut out, &mut paragraph);
            if list_type != Some("ol") {
                close_list(&mut out, &mut list_type);
                out.push("<ol>".to_string());
                list_type = Some("ol");
            }
            out.push(format!("<li>{}</li>", render_inline(&captures[1])));
            continue;
        }
        if let Some(captures) = quote_re.captures(line) {
            close_paragraph(&mut out, &mut paragraph);
            close_list(&mut out, &mut list_type);
            out.push(format!("<blockquote>{}</blockquote>", render_inline(&captures[1])));
            continue;
        }
        if line.trim().is_empty() {
            close_paragraph(&mut out, &mut paragraph);
            close_list(&mut out, &mut list_type);
            continue;
        }
        close_list(&mut out, &mut list_type);
        paragraph.push(strip_trailing_hard_break(line).to_string());
    }
    close_paragraph(&mut out, &mut paragraph);
    close_list(&mut out, &mut list_type);
    format!("{}{attachment_html}", out.join(""))
}

pub const JOURNAL_EXPORT_FORMAT: &str = "superfocus-journal";
pub const JOURNAL_EXPORT_VERSION: u32 = 1;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalExport {
    pub format: String,
    pub version: u32,
    pub exported_at: Timestamp,
    pub entries: Vec<JournalEntry>,
}

pub fn export_journal_json(entries: &[JournalEntry], now: Timestamp) -> Result<String> {
    let payload = JournalExport {
        format: JOURNAL_EXPORT_FORMAT.to_string(),
        version: JOURNAL_EXPORT_VERSION,
        exported_at: now,
        entries: sort_journal_entries(entries),
    };
    Ok(serde_json::to_string_pretty(&payload)?)
}

pub fn journal_date_label(entry: &JournalEntry) -> &str {
    entry.date.as_str()
}

pub fn journal_entry_date_key(entry: &JournalEntry) -> DateKey {
    entry.date.clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn now() -> Timestamp {
        Timestamp::new("2026-12-26T15:00:00.000Z").unwrap()
    }

    fn entry(body: &str, date: &str, created_at: &str) -> JournalEntry {
        let mut input = CreateJournalEntryInput::new(body);
        input.date = Some(DateKey::new(date).unwrap());
        input.created_at = Some(Timestamp::new(created_at).unwrap());
        create_journal_entry(input).unwrap()
    }

    #[test]
    fn gtd_283_creates_updates_filters_and_summarises_entries() {
        let mut input = CreateJournalEntryInput::new("Felt sharp this morning");
        input.now = Some(now());
        let created = create_journal_entry(input).unwrap();
        assert_eq!(created.date.as_str(), "2026-12-26");
        assert_eq!(created.kind, JournalEntryKind::Note);
        assert_eq!(created.format, JournalEntryFormat::Plain);
        assert!(!created.show_on_calendar);
        assert_eq!(created.source, JournalEntrySource::Local);
        assert_eq!(created.updated_at, None);

        let updated = update_journal_entry(
            &created,
            JournalEntryPatch {
                body: Some("**Felt sharp** this morning".to_string()),
                format: Some(JournalEntryFormat::Markdown),
                show_on_calendar: Some(true),
                ..JournalEntryPatch::default()
            },
            now(),
        )
        .unwrap();
        assert_eq!(updated.body, "**Felt sharp** this morning");
        assert_eq!(updated.format, JournalEntryFormat::Markdown);
        assert!(updated.show_on_calendar);
        assert_eq!(updated.updated_at, Some(now()));

        let entries = vec![
            entry("Older note", "2026-11-30", "2026-11-30T10:00:00.000Z"),
            entry("Reflection on focus", "2026-12-20", "2026-12-20T10:00:00.000Z"),
            entry("Imported from Day One", "2026-12-26", "2026-12-26T10:00:00.000Z"),
            entry("Quick note about focus", "2026-12-26", "2026-12-26T12:00:00.000Z"),
        ];
        assert_eq!(
            sort_journal_entries(&entries)
                .iter()
                .map(|entry| entry.body.as_str())
                .collect::<Vec<_>>(),
            vec![
                "Quick note about focus",
                "Imported from Day One",
                "Reflection on focus",
                "Older note"
            ]
        );
        assert_eq!(
            filter_journal_entries(
                &entries,
                &JournalFilter {
                    search: Some("FOCUS".to_string()),
                    ..JournalFilter::default()
                }
            )
            .len(),
            2
        );
        assert_eq!(journal_months(&entries), vec!["2026-12", "2026-11"]);
    }

    #[test]
    fn gtd_283_calendar_projection_and_summary_match_typescript() {
        let mut first = entry("One", "2026-12-26", "2026-12-26T10:00:00.000Z");
        first.show_on_calendar = true;
        let mut second = entry("Two", "2026-12-26", "2026-12-26T11:00:00.000Z");
        second.kind = JournalEntryKind::Imported;
        let mut third = entry("Three", "2026-11-01", "2026-11-01T11:00:00.000Z");
        third.kind = JournalEntryKind::Imported;
        let entries = vec![first, second, third];
        assert_eq!(
            journal_summary(&entries, &DateKey::new("2026-12-26").unwrap()),
            JournalSummary {
                total: 3,
                this_month: 2,
                on_calendar: 1,
                imported: 2,
                today: 2,
            }
        );
        assert_eq!(
            journal_entries_for_date(&entries, &DateKey::new("2026-12-26").unwrap())
                .iter()
                .map(|entry| entry.body.as_str())
                .collect::<Vec<_>>(),
            vec!["One"]
        );
    }

    #[test]
    fn gtd_330_renders_safe_rich_text_and_attachments() {
        let html = render_journal_html(
            "# Heading\n\n**bold** and *italic* and __under__ and `code`\n\n- one\n- two\n\n1. first\n2. second\n\n> quote\n\n<script>alert(1)</script>",
            JournalEntryFormat::Markdown,
            &[],
        );
        assert!(html.contains("<h1>Heading</h1>"));
        assert!(html.contains("<strong>bold</strong>"));
        assert!(html.contains("<em>italic</em>"));
        assert!(html.contains("<u>under</u>"));
        assert!(html.contains("<code>code</code>"));
        assert!(html.contains("<ul><li>one</li><li>two</li></ul>"));
        assert!(html.contains("<ol><li>first</li><li>second</li></ol>"));
        assert!(html.contains("<blockquote>quote</blockquote>"));
        assert!(!html.contains("<script>"));
        assert!(html.contains("&lt;script&gt;"));
        assert_eq!(
            render_journal_html("Line one\nLine two", JournalEntryFormat::Plain, &[]),
            "<p>Line one<br />Line two</p>"
        );

        let photo = JournalAttachment {
            id: "photo-1".to_string(),
            kind: JournalAttachmentKind::Photo,
            data_url: "data:image/png;base64,AAAA".to_string(),
            name: "whiteboard.png".to_string(),
            mime_type: "image/png".to_string(),
            duration_ms: None,
            transcript: None,
            created_at: now(),
        };
        let voice = JournalAttachment {
            id: "voice-1".to_string(),
            kind: JournalAttachmentKind::Voice,
            data_url: "data:audio/webm;base64,BBBB".to_string(),
            name: "voice-note.webm".to_string(),
            mime_type: "audio/webm".to_string(),
            duration_ms: Some(4200),
            transcript: Some("Call Mom on Sunday".to_string()),
            created_at: now(),
        };
        let html = render_journal_html("Notes", JournalEntryFormat::Plain, &[photo, voice]);
        assert!(html.contains("<img src=\"data:image/png;base64,AAAA\" alt=\"whiteboard.png\""));
        assert!(html.contains("<audio controls src=\"data:audio/webm;base64,BBBB\"></audio>"));
        assert!(html.contains("<figcaption>Call Mom on Sunday</figcaption>"));
    }

    #[test]
    fn gtd_283_journal_export_has_the_versioned_typescript_shape() {
        let entries = vec![entry("First entry", "2026-12-20", "2026-12-20T10:00:00.000Z")];
        let json = export_journal_json(&entries, now()).unwrap();
        let value: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(value["format"], "superfocus-journal");
        assert_eq!(value["version"], 1);
        assert_eq!(value["exportedAt"], now().as_str());
        assert_eq!(value["entries"][0]["body"], "First entry");
        assert_eq!(value["entries"][0]["showOnCalendar"], false);
    }
}
