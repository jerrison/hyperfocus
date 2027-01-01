//! Report ingestion, analysis and coaching targets (port of `packages/core/src/reports.ts`).

use crate::date::to_date_key;
use crate::domain::{
    CoachReport, CoachTarget, CoachTargetGrade, CoachTargetSource, CoachTargetStatus, DateKey,
    Notice, NoticeType, ReportActionItem, ReportKind, ReportSource, ReportTargetGrade, Timestamp,
};
use crate::error::{CoreError, Result};
use crate::ids::{CoachTargetId, NoticeId, ReportId};
use crate::tasks::{create_task, next_order, CreateTaskInput};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReportProviderInfo {
    pub id: ReportSource,
    pub label: &'static str,
    pub kinds: &'static [ReportKind],
    pub requires_credentials: bool,
}

pub const REPORT_PROVIDERS: &[ReportProviderInfo] = &[
    ReportProviderInfo { id: ReportSource::Paste, label: "Paste a transcript", kinds: &[ReportKind::Meeting, ReportKind::Writing], requires_credentials: false },
    ReportProviderInfo { id: ReportSource::Fathom, label: "Fathom", kinds: &[ReportKind::Meeting], requires_credentials: true },
    ReportProviderInfo { id: ReportSource::Grain, label: "Grain", kinds: &[ReportKind::Meeting], requires_credentials: true },
    ReportProviderInfo { id: ReportSource::Granola, label: "Granola", kinds: &[ReportKind::Meeting], requires_credentials: true },
    ReportProviderInfo { id: ReportSource::Zoom, label: "Zoom", kinds: &[ReportKind::Meeting], requires_credentials: true },
    ReportProviderInfo { id: ReportSource::Gmail, label: "Gmail", kinds: &[ReportKind::Writing], requires_credentials: true },
    ReportProviderInfo { id: ReportSource::Slack, label: "Slack", kinds: &[ReportKind::Writing], requires_credentials: true },
];

pub fn report_providers_for(kind: ReportKind) -> Vec<&'static ReportProviderInfo> {
    REPORT_PROVIDERS.iter().filter(|p| p.kinds.contains(&kind)).collect()
}

pub fn report_provider_info(id: ReportSource, kind: Option<ReportKind>) -> Option<&'static ReportProviderInfo> {
    REPORT_PROVIDERS
        .iter()
        .find(|p| p.id == id && kind.map_or(true, |k| p.kinds.contains(&k)))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReportActionItemDraft {
    pub id: String,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ReportAnalysis {
    pub summary: String,
    pub went_well: Vec<String>,
    pub not_well: Vec<String>,
    pub recommendations: Vec<String>,
    pub action_items: Vec<ReportActionItemDraft>,
    pub why: Vec<String>,
    pub metrics: Map<String, Value>,
}

fn split_sentences(text: &str) -> Vec<String> {
    let collapsed = text.replace('\r', "").replace('\n', " ");
    // JS `split(/(?<=[.!?])\s+/)`: split after a sentence mark followed by whitespace.
    let mut sentences: Vec<String> = Vec::new();
    let mut current = String::new();
    let chars: Vec<char> = collapsed.chars().collect();
    let mut index = 0;
    while index < chars.len() {
        let ch = chars[index];
        current.push(ch);
        let next_is_space = index + 1 < chars.len() && chars[index + 1].is_whitespace();
        if matches!(ch, '.' | '!' | '?') && next_is_space {
            sentences.push(current.trim().to_string());
            current = String::new();
            while index + 1 < chars.len() && chars[index + 1].is_whitespace() {
                index += 1;
            }
        }
        index += 1;
    }
    if !current.trim().is_empty() {
        sentences.push(current.trim().to_string());
    }
    sentences.into_iter().filter(|s| !s.is_empty()).collect()
}

fn clean_line(line: &str) -> String {
    static LEADING: std::sync::OnceLock<Vec<Regex>> = std::sync::OnceLock::new();
    let patterns = LEADING.get_or_init(|| {
        vec![
            Regex::new(r"^\s*[-*•]\s+").unwrap(),
            Regex::new(r"^\s*\d+[.)]\s+").unwrap(),
            Regex::new(r"^\s*\[[ xX]?\]\s+").unwrap(),
        ]
    });
    let mut out = line.to_string();
    for pattern in patterns {
        out = pattern.replace(&out, "").to_string();
    }
    out.trim().to_string()
}

fn truncate(text: &str, max: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() > max {
        let head: String = chars[..max - 1].iter().collect();
        format!("{}…", head.trim_end())
    } else {
        text.to_string()
    }
}

fn unique_strings(values: &[String]) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut result = Vec::new();
    for value in values {
        let trimmed = value.trim();
        if trimmed.is_empty() {
            continue;
        }
        let key = trimmed.to_lowercase();
        if seen.insert(key) {
            result.push(trimmed.to_string());
        }
    }
    result
}

fn words(text: &str) -> Vec<&str> {
    text.split_whitespace().filter(|w| !w.is_empty()).collect()
}

fn plural(count: usize, one: &str, many: &str) -> String {
    format!("{count} {}", if count == 1 { one } else { many })
}

fn meeting_regexes() -> &'static (Regex, Regex, Regex, Regex, Regex) {
    static RES: std::sync::OnceLock<(Regex, Regex, Regex, Regex, Regex)> = std::sync::OnceLock::new();
    RES.get_or_init(|| {
        (
            Regex::new(r"^([A-Z][A-Za-z0-9 .'’-]{0,30}):\s+(.*)$").unwrap(),
            Regex::new(r"(?i)\b(i'?ll|i will|we'?ll|we will|let'?s|todo|to-do|action item|action:|follow[- ]?up|next steps?|need to|needs to|can you|could you|would you|please|will send|will share|will draft|will book|will schedule|will check|will follow|will set up|will prepare|will write|will review|take care of)\b").unwrap(),
            Regex::new(r"(?i)\b(decided|decision|agreed|we'?re going with|we will go with|approved|signed off|let'?s go with|final call|settled on)\b").unwrap(),
            Regex::new(r"(?i)\b(great|good|clear|shipped|done|resolved|aligned|agreed|decided|progress|helpful|worked well|success|win|thanks|appreciate|on track|unblocked|love|excited|strong)\b").unwrap(),
            Regex::new(r"(?i)\b(blocked|blocker|unclear|confus(?:ed|ing)|late|missed|didn'?t|did not|issue|concern|problem|delay(?:ed)?|stuck|risk|worried|frustrat(?:ed|ing)|fail(?:ed)?|overdue|off track|too long|bottleneck|disagree)\b").unwrap(),
        )
    })
}

pub fn analyze_meeting_transcript(text: &str) -> ReportAnalysis {
    let (speaker_re, action_re, decision_re, positive_re, negative_re) = meeting_regexes();
    let lines: Vec<String> = text.split('\n').map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect();
    let mut speaker_lines: Vec<(String, String)> = Vec::new();
    for line in &lines {
        if let Some(caps) = speaker_re.captures(line) {
            let speaker = caps.get(1).map(|m| m.as_str().trim().to_string()).unwrap_or_default();
            let content = caps.get(2).map(|m| m.as_str().trim().to_string()).unwrap_or_default();
            if !speaker.is_empty() && !content.is_empty() {
                speaker_lines.push((speaker, content));
            }
        }
    }
    let has_speakers = speaker_lines.len() >= 1.max((lines.len() as f64 * 0.5).ceil() as usize);
    let content_lines: Vec<String> = if has_speakers {
        speaker_lines.iter().map(|(_, c)| c.clone()).collect()
    } else {
        lines.iter().map(|l| clean_line(l)).collect()
    };
    let sentences: Vec<String> = content_lines.iter().flat_map(|l| split_sentences(l)).collect();
    let word_count = words(text.trim()).len();
    let mut speakers: Vec<String> = Vec::new();
    for (speaker, _) in &speaker_lines {
        if !speakers.contains(speaker) {
            speakers.push(speaker.clone());
        }
    }

    let mut action_items: Vec<ReportActionItemDraft> = Vec::new();
    let mut seen_actions: HashSet<String> = HashSet::new();
    for line in &content_lines {
        for sentence in split_sentences(line) {
            if !action_re.is_match(&sentence) {
                continue;
            }
            let cleaned = truncate(&clean_line(&sentence), 160);
            let key = cleaned.to_lowercase();
            if cleaned.is_empty() || seen_actions.contains(&key) {
                continue;
            }
            seen_actions.insert(key);
            action_items.push(ReportActionItemDraft { id: uuid::Uuid::new_v4().to_string(), text: cleaned });
        }
    }
    let decisions = unique_strings(
        &sentences
            .iter()
            .filter(|s| decision_re.is_match(s))
            .map(|s| truncate(&clean_line(s), 160))
            .collect::<Vec<_>>(),
    );
    let mut went_well = unique_strings(
        &sentences
            .iter()
            .filter(|s| positive_re.is_match(s))
            .map(|s| truncate(&clean_line(s), 160))
            .collect::<Vec<_>>(),
    );
    went_well.truncate(4);
    let mut not_well = unique_strings(
        &sentences
            .iter()
            .filter(|s| negative_re.is_match(s))
            .map(|s| truncate(&clean_line(s), 160))
            .collect::<Vec<_>>(),
    );
    not_well.truncate(4);

    if went_well.is_empty() {
        if !decisions.is_empty() {
            went_well.push(format!("You made {} clear {}.", decisions.len(), if decisions.len() == 1 { "decision" } else { "decisions" }));
        }
        if !action_items.is_empty() {
            went_well.push(format!("You left with {} clear {}.", action_items.len(), if action_items.len() == 1 { "action item" } else { "action items" }));
        }
        if speakers.len() > 1 {
            went_well.push(format!("{} people contributed to the conversation.", speakers.len()));
        }
        if went_well.is_empty() {
            went_well.push("The transcript is clear enough to turn into a recap.".into());
        }
    }
    if not_well.is_empty() {
        not_well.push("No blockers or concerns were raised in the transcript.".into());
    }

    let question_count = sentences.iter().filter(|s| s.trim().ends_with('?')).count();
    let mut recommendations: Vec<String> = Vec::new();
    if !action_items.is_empty() {
        recommendations.push(format!(
            "Turn the {} into blocks before your next meeting.",
            plural(action_items.len(), "action item", "action items")
        ));
    } else {
        recommendations.push("Close the next meeting by naming one owner and due date for each next step.".into());
    }
    if !decisions.is_empty() {
        recommendations.push(format!(
            "Share a short recap with the {} so everyone stays aligned.",
            plural(decisions.len(), "decision", "decisions")
        ));
    }
    if speakers.len() >= 2 {
        let mut word_counts: HashMap<String, usize> = HashMap::new();
        for (speaker, content) in &speaker_lines {
            *word_counts.entry(speaker.clone()).or_insert(0) += words(content).len();
        }
        let total: usize = word_counts.values().sum();
        let mut ranked: Vec<(&String, &usize)> = word_counts.iter().collect();
        ranked.sort_by(|a, b| b.1.cmp(a.1));
        if let Some((top, count)) = ranked.first() {
            if total > 0 {
                let share = (**count as f64 / total as f64 * 100.0).round() as i64;
                if share >= 65 {
                    recommendations.push(format!("{top} had {share}% of the words — invite others in earlier."));
                }
            }
        }
    }
    if question_count == 0 {
        recommendations.push("Ask one question early to surface risks.".into());
    }

    let mut why = vec![
        "Action items come from lines with phrases like “I’ll”, “will”, “TODO”, “follow up” or “next step”.".to_string(),
        "What didn’t work comes from lines with words like “blocked”, “unclear”, “missed” or “risk”.".to_string(),
    ];
    if speakers.len() >= 2 {
        why.push("Talk balance is each speaker’s share of the transcript words.".into());
    }
    why.push("This analysis runs locally on the pasted transcript.".into());

    let summary = format!(
        "{}{} {}, {}, {}.",
        if speakers.len() > 1 { format!("{} speakers, ", speakers.len()) } else { String::new() },
        if has_speakers { speaker_lines.len() } else { lines.len() },
        if has_speakers { "turns" } else { "lines" },
        plural(action_items.len(), "action item", "action items"),
        plural(decisions.len(), "decision", "decisions")
    );
    recommendations.truncate(4);
    let mut metrics = Map::new();
    metrics.insert("words".into(), json!(word_count));
    metrics.insert("lines".into(), json!(lines.len()));
    metrics.insert("turns".into(), json!(if has_speakers { speaker_lines.len() } else { 0 }));
    metrics.insert("speakers".into(), json!(speakers.len()));
    metrics.insert("questions".into(), json!(question_count));
    metrics.insert("decisions".into(), json!(decisions.len()));
    metrics.insert("actionItems".into(), json!(action_items.len()));
    ReportAnalysis {
        summary,
        went_well: went_well.into_iter().take(4).collect(),
        not_well: not_well.into_iter().take(4).collect(),
        recommendations,
        action_items: action_items.into_iter().take(8).collect(),
        why,
        metrics,
    }
}

fn writing_hedge_re() -> &'static Regex {
    static RE: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)\b(just|maybe|perhaps|kind of|sort of|i think|i guess|possibly|probably|really|very|actually|basically|sorry to bother|does that make sense|might|somewhat|a bit)\b").unwrap()
    })
}

fn writing_ask_re() -> &'static Regex {
    static RE: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)\?|\b(can you|could you|would you|please|need you to|i'?d like|i would like|let'?s|i propose|my ask|ask:|request:|action needed|next step)\b").unwrap()
    })
}

fn writing_passive_re() -> &'static Regex {
    static RE: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)\b(is|are|was|were|be|been|being)\s+([a-z]+(?:ed|en))\b").unwrap())
}

pub fn analyze_writing_document(text: &str) -> ReportAnalysis {
    let normalized = text.replace('\r', "").trim().to_string();
    let paragraphs: Vec<String> = Regex::new(r"\n\s*\n")
        .unwrap()
        .split(&normalized)
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect();
    let word_count = words(&normalized).len();
    let sentences = split_sentences(&normalized);
    let sentence_lengths: Vec<usize> = sentences.iter().map(|s| words(s).len()).collect();
    let avg_sentence_words = if sentence_lengths.is_empty() {
        0
    } else {
        (sentence_lengths.iter().sum::<usize>() as f64 / sentence_lengths.len() as f64).round() as usize
    };
    let longest_sentence_words = sentence_lengths.iter().copied().max().unwrap_or(0);
    let hedge_matches: Vec<String> = writing_hedge_re().find_iter(&normalized).map(|m| m.as_str().to_lowercase()).collect();
    let mut hedge_examples: Vec<String> = Vec::new();
    for m in &hedge_matches {
        if !hedge_examples.contains(m) {
            hedge_examples.push(m.clone());
        }
    }
    hedge_examples.truncate(3);
    let hedge_count = hedge_matches.len();
    let passive_count = writing_passive_re().find_iter(&normalized).count();
    let number_re = Regex::new(r"\b\d+(?:[.,]\d+)?%?\b").unwrap();
    let number_count = number_re.find_iter(&normalized).count();
    let bullet_re = Regex::new(r"^\s*(?:[-*•]|\d+[.)])\s+").unwrap();
    let bullet_lines = normalized.split('\n').filter(|line| bullet_re.is_match(line)).count();
    let longest_paragraph_words = paragraphs.iter().map(|p| words(p).len()).max().unwrap_or(0);
    let question_count = normalized.matches('?').count();
    let opening: String = sentences.iter().take(2).cloned().collect::<Vec<_>>().join(" ").chars().take(260).collect();
    let clear_ask_early = writing_ask_re().is_match(&opening);
    let clear_ask_any = writing_ask_re().is_match(&normalized);

    let mut went_well: Vec<String> = Vec::new();
    if clear_ask_early {
        went_well.push("The ask is clear in the first two sentences.".into());
    }
    if !sentences.is_empty() && avg_sentence_words <= 18 {
        went_well.push(format!("Sentences are short and easy to scan (average {avg_sentence_words} words)."));
    }
    if hedge_count == 0 || (hedge_count == 1 && word_count >= 40) {
        went_well.push("Confident wording with no filler hedges.".into());
    }
    if !sentences.is_empty() && passive_count <= 1 {
        went_well.push("Active voice carries most of the message.".into());
    }
    if number_count >= 1 {
        went_well.push(format!("Uses {}.", plural(number_count, "concrete number", "concrete numbers")));
    }
    if bullet_lines >= 1 {
        went_well.push("A list makes the next steps easy to scan.".into());
    }
    if went_well.is_empty() {
        went_well.push(format!("The draft is focused at {word_count} words."));
    }

    let mut not_well: Vec<String> = Vec::new();
    if !clear_ask_any {
        not_well.push("There’s no clear ask or next step.".into());
    } else if !clear_ask_early {
        not_well.push("The ask appears late — put it in the first two sentences.".into());
    }
    if avg_sentence_words > 20 {
        not_well.push(format!("Sentences average {avg_sentence_words} words; the longest is {longest_sentence_words} words."));
    }
    if hedge_count >= 2 {
        let examples: Vec<String> = hedge_examples.iter().map(|w| format!("“{w}”")).collect();
        not_well.push(format!("{hedge_count} hedging words weaken the message ({}).", examples.join(", ")));
    }
    if passive_count >= 2 {
        not_well.push(format!("{passive_count} passive constructions make the message feel indirect."));
    }
    if number_count == 0 && word_count >= 40 {
        not_well.push("No concrete numbers or dates back up the message.".into());
    }
    if longest_paragraph_words > 120 {
        not_well.push(format!("One paragraph runs {longest_paragraph_words} words — split it."));
    }

    let mut recommendations: Vec<String> = Vec::new();
    if !clear_ask_any {
        recommendations.push("Lead with the ask in the first two sentences.".into());
    } else if !clear_ask_early {
        recommendations.push("Move the ask to the first two sentences.".into());
    }
    if avg_sentence_words > 20 {
        recommendations.push("Keep sentences under 25 words; split the longest one.".into());
    }
    if hedge_count >= 2 {
        recommendations.push("Cut hedging words like “just”, “maybe” and “I think”.".into());
    }
    if passive_count >= 2 {
        recommendations.push("Switch passive constructions to active voice.".into());
    }
    if number_count == 0 && word_count >= 40 {
        recommendations.push("Add one concrete number or date to make it specific.".into());
    }
    if longest_paragraph_words > 120 {
        recommendations.push("Break the longest paragraph into shorter ones.".into());
    }
    if recommendations.is_empty() {
        recommendations.push("Read it once out loud and cut anything you would not say.".into());
    }

    let why = vec![
        "Sentence length is the average word count per sentence.".to_string(),
        "Hedges are words like “just”, “maybe”, “I think” and “really”.".to_string(),
        "Passive voice is counted from “is/are/was/were” plus a past participle.".to_string(),
        "This analysis runs locally on the pasted text.".to_string(),
    ];
    let summary = format!(
        "{}, {}, average {avg_sentence_words} words per sentence, {}.",
        plural(word_count, "word", "words"),
        plural(sentences.len(), "sentence", "sentences"),
        plural(hedge_count, "hedge", "hedges")
    );
    let mut metrics = Map::new();
    metrics.insert("words".into(), json!(word_count));
    metrics.insert("sentences".into(), json!(sentences.len()));
    metrics.insert("avgSentenceWords".into(), json!(avg_sentence_words));
    metrics.insert("longestSentenceWords".into(), json!(longest_sentence_words));
    metrics.insert("hedges".into(), json!(hedge_count));
    metrics.insert("passive".into(), json!(passive_count));
    metrics.insert("numbers".into(), json!(number_count));
    metrics.insert("questions".into(), json!(question_count));
    metrics.insert("paragraphs".into(), json!(paragraphs.len()));
    metrics.insert("bullets".into(), json!(bullet_lines));
    ReportAnalysis {
        summary,
        went_well: went_well.into_iter().take(4).collect(),
        not_well: not_well.into_iter().take(4).collect(),
        recommendations: recommendations.into_iter().take(4).collect(),
        action_items: Vec::new(),
        why,
        metrics,
    }
}

fn metric_u32(analysis: &ReportAnalysis, key: &str) -> u32 {
    analysis.metrics.get(key).and_then(Value::as_u64).unwrap_or(0) as u32
}

pub fn analyze_report(kind: ReportKind, text: &str) -> ReportAnalysis {
    if kind == ReportKind::Meeting {
        analyze_meeting_transcript(text)
    } else {
        analyze_writing_document(text)
    }
}

fn grade(score: u8, note: String) -> (u8, String) {
    (score, note)
}

pub fn grade_coaching_target(label: &str, detail: &str, text: &str, analysis: &ReportAnalysis) -> (u8, String) {
    let label = format!("{label} {detail}").to_lowercase();
    let any = |pattern: &str| Regex::new(pattern).unwrap().is_match(&label);
    if any(r"\b(hedg\w*|confiden\w*|direct)\b") {
        let hedges = metric_u32(analysis, "hedges");
        return if hedges <= 1 {
            grade(5, format!("Only {hedges} hedging {} found.", if hedges == 1 { "word" } else { "words" }))
        } else if hedges <= 3 {
            grade(3, format!("{hedges} hedging words found."))
        } else {
            grade(1, format!("{hedges} hedging words weakened the message."))
        };
    }
    if any(r"\b(sentences?|concise|short|tight)\b") {
        let avg = metric_u32(analysis, "avgSentenceWords");
        if avg > 0 && avg <= 18 {
            return grade(5, format!("Sentences average {avg} words."));
        }
        if avg <= 25 {
            return grade(3, format!("Sentences average {avg} words."));
        }
        return grade(1, format!("Sentences average {avg} words — too long."));
    }
    if any(r"\b(active voice|passive)\b") {
        let passive = metric_u32(analysis, "passive");
        return if passive <= 1 {
            grade(5, format!("Only {passive} passive construction{}.", if passive == 1 { "" } else { "s" }))
        } else if passive <= 3 {
            grade(3, format!("{passive} passive constructions found."))
        } else {
            grade(1, format!("{passive} passive constructions made it indirect."))
        };
    }
    if any(r"\b(numbers?|specific|concrete|data)\b") {
        let numbers = metric_u32(analysis, "numbers");
        return if numbers >= 2 {
            grade(5, format!("Uses {numbers} concrete numbers."))
        } else if numbers == 1 {
            grade(3, "Uses one concrete number.".into())
        } else {
            grade(1, "No concrete numbers or dates.".into())
        };
    }
    if any(r"\b(listen|question\w*|curious)\b") {
        let questions = metric_u32(analysis, "questions");
        return if questions >= 2 {
            grade(5, format!("Asked {questions} questions."))
        } else if questions == 1 {
            grade(3, "Asked one question.".into())
        } else {
            grade(1, "No questions came up.".into())
        };
    }
    if any(r"\b(ask|request|clear next step|lead with)\b") {
        let opening: String = Regex::new(r"\s+").unwrap().replace_all(text, " ").trim().chars().take(260).collect();
        if writing_ask_re().is_match(&opening) {
            return grade(5, "The ask is clear in the first two sentences.".into());
        }
        if writing_ask_re().is_match(text) {
            return grade(3, "The ask is there, but later in the text.".into());
        }
        return grade(1, "No clear ask in this report.".into());
    }
    if any(r"\b(actions?|follow\w*|next steps?|owners?)\b") {
        let actions = metric_u32(analysis, "actionItems");
        return if actions >= 2 {
            grade(5, format!("{actions} action items came out of it."))
        } else if actions == 1 {
            grade(4, "One action item came out of it.".into())
        } else {
            grade(2, "No action items came out of it.".into())
        };
    }
    if any(r"\b(decisions?|align\w*)\b") {
        let decisions = metric_u32(analysis, "decisions");
        return if decisions >= 2 {
            grade(5, format!("{decisions} decisions were made."))
        } else if decisions == 1 {
            grade(4, "One decision was made.".into())
        } else {
            grade(2, "No decisions were made.".into())
        };
    }
    let positives = analysis.went_well.len();
    let negatives = analysis.not_well.iter().filter(|line| !line.starts_with("No blockers")).count();
    if negatives == 0 && positives > 0 {
        return grade(5, "Nothing was flagged in this report.".into());
    }
    if positives > negatives {
        return grade(4, "More strengths than issues in this report.".into());
    }
    if positives == negatives {
        return grade(3, "An even mix of strengths and issues.".into());
    }
    grade(2, "More issues than strengths in this report.".into())
}

pub fn target_average(grades: &[CoachTargetGrade]) -> Option<f64> {
    if grades.is_empty() {
        return None;
    }
    let total: u32 = grades.iter().map(|g| g.score as u32).sum();
    Some(((total as f64 / grades.len() as f64) * 10.0).round() / 10.0)
}

pub fn list_coach_targets(store: &crate::store::LocalStore) -> Result<Vec<CoachTarget>> {
    let mut targets = store.coach_targets.list()?;
    targets.sort_by(|a, b| {
        let a_time = a.ended_at.as_ref().unwrap_or(&a.started_at);
        let b_time = b.ended_at.as_ref().unwrap_or(&b.started_at);
        b_time
            .as_str()
            .cmp(a_time.as_str())
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    Ok(targets)
}

#[derive(Clone, Debug)]
pub struct CreateCoachTargetInput {
    pub label: String,
    pub detail: Option<String>,
    pub source: CoachTargetSource,
    pub now: Option<Timestamp>,
}

pub fn create_coach_target(store: &crate::store::LocalStore, input: CreateCoachTargetInput) -> Result<CoachTarget> {
    let now = input.now.unwrap_or_else(Timestamp::now);
    let label = input.label.trim().to_string();
    if label.is_empty() {
        return Err(CoreError::validation("A coaching loop needs a label"));
    }
    let target = CoachTarget {
        id: CoachTargetId::new(),
        label,
        detail: input.detail.map(|d| d.trim().to_string()).unwrap_or_default(),
        source: input.source,
        status: CoachTargetStatus::Active,
        started_at: now.clone(),
        ended_at: None,
        grades: Vec::new(),
    };
    store.coach_targets.save(&target)?;
    Ok(target)
}

pub fn archive_coach_target(store: &crate::store::LocalStore, id: &CoachTargetId, now: &Timestamp) -> Result<Option<CoachTarget>> {
    let Some(mut target) = store.coach_targets.get(&id.to_string())? else {
        return Ok(None);
    };
    target.status = CoachTargetStatus::Ended;
    target.ended_at = Some(now.clone());
    store.coach_targets.save(&target)?;
    Ok(Some(target))
}

#[derive(Clone, Debug)]
pub struct GradeReportWithTargetResult {
    pub report: CoachReport,
    pub target: CoachTarget,
}

pub fn grade_report_with_target(
    store: &crate::store::LocalStore,
    report_id: &ReportId,
    target_id: &CoachTargetId,
    now: &Timestamp,
) -> Result<Option<GradeReportWithTargetResult>> {
    let Some(mut report) = store.coach_reports.get(&report_id.to_string())? else {
        return Ok(None);
    };
    let Some(mut target) = store.coach_targets.get(&target_id.to_string())? else {
        return Ok(None);
    };
    if report.kind != ReportKind::Meeting && report.kind != ReportKind::Writing {
        return Ok(None);
    }
    if coaching_loop_source_for(report.kind) != Some(target.source) {
        return Ok(None);
    }
    let analysis = analyze_report(report.kind, &report.raw_text);
    let (score, note) = grade_coaching_target(&target.label, &target.detail, &report.raw_text, &analysis);
    target.grades.retain(|g| g.report_id != report.id);
    target.grades.push(CoachTargetGrade { report_id: report.id, score, note: note.clone(), graded_at: now.clone() });
    report.target_grades.retain(|g| g.target_id != target.id);
    report.target_grades.push(ReportTargetGrade { target_id: target.id, label: target.label.clone(), score, note });
    report.updated_at = now.clone();
    store.coach_targets.save(&target)?;
    store.coach_reports.save(&report)?;
    Ok(Some(GradeReportWithTargetResult { report, target }))
}

pub fn report_notice_type(kind: ReportKind) -> NoticeType {
    match kind {
        ReportKind::Meeting => NoticeType::MeetingReport,
        ReportKind::Writing => NoticeType::WritingReport,
        ReportKind::Weekly => NoticeType::WeeklyReport,
        ReportKind::Season => NoticeType::SeasonReport,
    }
}

pub fn report_notice_title(kind: ReportKind) -> &'static str {
    match kind {
        ReportKind::Meeting => "Meeting report ready",
        ReportKind::Writing => "Writing report ready",
        ReportKind::Weekly => "Weekly report ready",
        ReportKind::Season => "Season report ready",
    }
}

pub fn report_notice_body(report: &CoachReport) -> String {
    let summary = report.summary.trim();
    if summary.is_empty() {
        format!("{} is ready to review.", report.title)
    } else {
        truncate(summary, 160)
    }
}

pub fn report_route(report_id: &str) -> String {
    format!("/coach?report={}", percent_encode(report_id))
}

fn percent_encode(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        let ch = byte as char;
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | '~' | '!' | '*' | '\'' | '(' | ')') {
            out.push(ch);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

pub fn create_report_notice(store: &crate::store::LocalStore, report: &CoachReport, now: &Timestamp) -> Result<Notice> {
    let notice = Notice {
        id: NoticeId::new(),
        notice_type: report_notice_type(report.kind),
        title: report_notice_title(report.kind).to_string(),
        body: report_notice_body(report),
        route: Some(report_route(&report.id.to_string())),
        report_id: Some(report.id.to_string()),
        created_at: now.clone(),
        read_at: None,
    };
    store.notices.save(&notice)?;
    Ok(notice)
}

#[derive(Clone, Debug)]
pub struct ReportIngestInput {
    pub kind: ReportKind,
    pub provider_id: Option<ReportSource>,
    pub text: Option<String>,
    pub title: Option<String>,
    pub occurred_at: Option<Timestamp>,
    pub now: Option<Timestamp>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct IngestReportResult {
    pub report: CoachReport,
    pub notice: Notice,
}

pub fn ingest_report(store: &crate::store::LocalStore, input: ReportIngestInput) -> Result<IngestReportResult> {
    let now = input.now.unwrap_or_else(Timestamp::now);
    let provider_id = input.provider_id.unwrap_or(ReportSource::Paste);
    let Some(info) = report_provider_info(provider_id, Some(input.kind)) else {
        return Err(CoreError::validation("Unknown report source"));
    };
    if info.id != ReportSource::Paste {
        let example = if input.kind == ReportKind::Writing { "paste a document" } else { "paste a transcript" };
        return Err(CoreError::validation(format!(
            "{} isn't connected yet. Connect it in Integrations (GTD-329), or {example} to get a report now.",
            info.label
        )));
    }
    let text = input.text.unwrap_or_default().trim().to_string();
    if text.is_empty() {
        return Err(CoreError::validation(if input.kind == ReportKind::Meeting {
            "Paste a transcript to analyze."
        } else {
            "Paste a document to analyze."
        }));
    }
    let occurred_at = input.occurred_at.unwrap_or_else(|| now.clone());
    let title = input.title.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).unwrap_or_else(|| {
        let day = to_date_key(occurred_at.to_datetime().with_timezone(&chrono::Local).date_naive());
        if input.kind == ReportKind::Meeting { format!("Meeting notes · {day}") } else { format!("Writing review · {day}") }
    });
    let analysis = analyze_report(input.kind, &text);
    let report_id = ReportId::new();
    let target_source = target_source_for(input.kind);
    let mut target_grades: Vec<ReportTargetGrade> = Vec::new();
    for mut target in list_coach_targets(store)? {
        if target.status != CoachTargetStatus::Active || target.source != target_source {
            continue;
        }
        let (score, note) = grade_coaching_target(&target.label, &target.detail, &text, &analysis);
        target_grades.push(ReportTargetGrade { target_id: target.id, label: target.label.clone(), score, note: note.clone() });
        target.grades.push(CoachTargetGrade { report_id, score, note, graded_at: now.clone() });
        store.coach_targets.save(&target)?;
    }
    let source_label = if input.kind == ReportKind::Writing { "Pasted document" } else { "Pasted transcript" };
    let report = CoachReport {
        id: report_id,
        kind: input.kind,
        title,
        occurred_at,
        source: provider_id,
        source_label: source_label.to_string(),
        raw_text: text,
        summary: analysis.summary,
        went_well: analysis.went_well,
        not_well: analysis.not_well,
        recommendations: analysis.recommendations,
        action_items: analysis
            .action_items
            .into_iter()
            .map(|item| ReportActionItem { id: item.id, text: item.text, task_id: None })
            .collect(),
        target_grades,
        why: analysis.why,
        created_at: now.clone(),
        updated_at: now.clone(),
    };
    store.coach_reports.save(&report)?;
    let notice = create_report_notice(store, &report, &now)?;
    Ok(IngestReportResult { report, notice })
}

fn target_source_for(kind: ReportKind) -> CoachTargetSource {
    if kind == ReportKind::Meeting { CoachTargetSource::MeetingReport } else { CoachTargetSource::WritingReport }
}

pub fn mark_report_notice_read(store: &crate::store::LocalStore, report_id: &str, now: &Timestamp) -> Result<Option<Notice>> {
    let Some(mut notice) = store
        .notices
        .list()?
        .into_iter()
        .find(|n| n.report_id.as_deref() == Some(report_id) && n.read_at.is_none())
    else {
        return Ok(None);
    };
    notice.read_at = Some(now.clone());
    store.notices.save(&notice)?;
    Ok(Some(notice))
}

pub fn list_reports(store: &crate::store::LocalStore) -> Result<Vec<CoachReport>> {
    let mut reports = store.coach_reports.list()?;
    reports.sort_by(|a, b| {
        b.created_at
            .as_str()
            .cmp(a.created_at.as_str())
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    Ok(reports)
}

pub fn get_report(store: &crate::store::LocalStore, id: &ReportId) -> Result<Option<CoachReport>> {
    store.coach_reports.get(&id.to_string())
}

#[derive(Clone, Debug)]
pub struct WeeklyReportInput {
    pub date_key: DateKey,
    pub summary: String,
    pub went_well: Vec<String>,
    pub not_well: Vec<String>,
    pub recommendations: Vec<String>,
    pub raw_text: Option<String>,
    pub now: Option<Timestamp>,
}

pub fn create_weekly_report(store: &crate::store::LocalStore, input: WeeklyReportInput) -> Result<IngestReportResult> {
    let now = input.now.unwrap_or_else(Timestamp::now);
    let report = CoachReport {
        id: ReportId::new(),
        kind: ReportKind::Weekly,
        title: format!("Weekly report · {}", input.date_key),
        occurred_at: now.clone(),
        source: ReportSource::Coach,
        source_label: "Weekly sync".into(),
        raw_text: input.raw_text.unwrap_or_default(),
        summary: input.summary,
        went_well: input.went_well,
        not_well: input.not_well,
        recommendations: input.recommendations,
        action_items: Vec::new(),
        target_grades: Vec::new(),
        why: vec![
            "Built from your weekly sync answers and this week’s blocks, tasks and focus sessions.".into(),
            "This analysis runs locally on your data.".into(),
        ],
        created_at: now.clone(),
        updated_at: now.clone(),
    };
    store.coach_reports.save(&report)?;
    let notice = create_report_notice(store, &report, &now)?;
    Ok(IngestReportResult { report, notice })
}

#[derive(Clone, Debug)]
pub struct SeasonReportInput {
    pub season_name: String,
    pub summary: String,
    pub went_well: Vec<String>,
    pub not_well: Vec<String>,
    pub recommendations: Vec<String>,
    pub now: Option<Timestamp>,
}

pub fn create_season_report(store: &crate::store::LocalStore, input: SeasonReportInput) -> Result<IngestReportResult> {
    let now = input.now.unwrap_or_else(Timestamp::now);
    let report = CoachReport {
        id: ReportId::new(),
        kind: ReportKind::Season,
        title: format!("Season report · {}", input.season_name),
        occurred_at: now.clone(),
        source: ReportSource::Coach,
        source_label: "Season wrap".into(),
        raw_text: String::new(),
        summary: input.summary,
        went_well: input.went_well,
        not_well: input.not_well,
        recommendations: input.recommendations,
        action_items: Vec::new(),
        target_grades: Vec::new(),
        why: vec!["Built from the season recap and the goals, tasks and focus sessions in this season.".into()],
        created_at: now.clone(),
        updated_at: now.clone(),
    };
    store.coach_reports.save(&report)?;
    let notice = create_report_notice(store, &report, &now)?;
    Ok(IngestReportResult { report, notice })
}

#[derive(Clone, Debug)]
pub struct AddReportActionItemResult {
    pub task: crate::domain::Task,
    pub report: CoachReport,
}

pub fn add_report_action_item_as_task(
    store: &crate::store::LocalStore,
    report_id: &ReportId,
    action_item_id: &str,
    now: &Timestamp,
) -> Result<AddReportActionItemResult> {
    let Some(mut report) = store.coach_reports.get(&report_id.to_string())? else {
        return Err(CoreError::validation("Report not found"));
    };
    let Some(item) = report.action_items.iter().find(|a| a.id == action_item_id).cloned() else {
        return Err(CoreError::validation("Action item not found"));
    };
    if let Some(task_id) = item.task_id {
        if let Some(existing) = store.tasks.get(&task_id.to_string())? {
            return Ok(AddReportActionItemResult { task: existing, report });
        }
    }
    let inbox = store.goals.list()?.into_iter().find(|g| g.kind == crate::domain::GoalKind::Inbox && !g.archived);
    let inbox_id = inbox.as_ref().map(|g| g.id.clone());
    let tasks = store.tasks.list()?;
    let order = next_order(tasks.iter().filter(|t| t.goal_id == inbox_id).map(|t| t.order));
    let task = create_task(CreateTaskInput {
        title: item.text.clone(),
        goal_id: inbox_id,
        order: Some(order),
        now: Some(now.clone()),
        ..Default::default()
    });
    store.tasks.save(&task)?;
    for entry in report.action_items.iter_mut() {
        if entry.id == action_item_id {
            entry.task_id = Some(task.id);
        }
    }
    report.updated_at = now.clone();
    store.coach_reports.save(&report)?;
    Ok(AddReportActionItemResult { task, report })
}

pub fn report_kind_label(kind: ReportKind) -> &'static str {
    match kind {
        ReportKind::Meeting => "Meeting report",
        ReportKind::Writing => "Writing report",
        ReportKind::Weekly => "Weekly report",
        ReportKind::Season => "Season report",
    }
}

pub fn target_source_label(source: CoachTargetSource, count: usize) -> &'static str {
    match (source, count == 1) {
        (CoachTargetSource::MeetingReport, true) => "meeting",
        (CoachTargetSource::MeetingReport, false) => "meetings",
        (CoachTargetSource::WritingReport, true) => "writing report",
        (CoachTargetSource::WritingReport, false) => "writing reports",
    }
}

pub fn coaching_loop_source_for(kind: ReportKind) -> Option<CoachTargetSource> {
    match kind {
        ReportKind::Meeting => Some(CoachTargetSource::MeetingReport),
        ReportKind::Writing => Some(CoachTargetSource::WritingReport),
        _ => None,
    }
}

pub fn target_summary(target: &CoachTarget) -> String {
    match target_average(&target.grades) {
        None => "Not graded yet".to_string(),
        Some(average) => format!("{average:.1} average over {} {}", target.grades.len(), target_source_label(target.source, target.grades.len())),
    }
}
