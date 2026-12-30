//! Seasons, planning, wrap recaps, and goal handoff (port of `seasons.ts`).

use crate::date::{add_days, date_key_of_timestamp, from_date_key};
use crate::domain::{
    Block, BlockType, DateKey, FocusSession, Goal, GoalKind, Milestone, Season, SeasonPlan,
    SeasonPlanDraftGoal, SeasonPlanDraftGoalKind, SeasonPlanFollowup, SeasonPlanStep, SeasonStatus,
    Task, Timestamp,
};
use crate::ids::{GoalId, SeasonId, SeasonPlanId};
use crate::recurrence::expand_blocks;
use crate::tasks::{create_goal, next_order, sort_goals, GOAL_COLOR_CYCLE};
use chrono::{Local, Timelike};
use std::collections::HashSet;

pub fn season_name_for(start_date: &DateKey) -> String {
    let year = &start_date.as_str()[..4];
    let month: u32 = start_date.as_str()[5..7].parse().expect("validated date key");
    if month == 12 || month <= 2 {
        format!("Winter {year}")
    } else if month <= 5 {
        format!("Spring {year}")
    } else if month <= 8 {
        format!("Summer {year}")
    } else {
        format!("Fall {year}")
    }
}

pub fn diff_days(from: &DateKey, to: &DateKey) -> i64 {
    from_date_key(to)
        .signed_duration_since(from_date_key(from))
        .num_days()
}

pub fn active_season(seasons: &[Season]) -> Option<Season> {
    let mut active: Vec<&Season> = seasons
        .iter()
        .filter(|season| season.status == SeasonStatus::Active)
        .collect();
    active.sort_by(|a, b| {
        b.start_date
            .cmp(&a.start_date)
            .then_with(|| b.number.cmp(&a.number))
    });
    active.first().map(|season| (*season).clone())
}

pub fn latest_season_number(seasons: &[Season]) -> u32 {
    seasons
        .iter()
        .map(|season| season.number)
        .max()
        .unwrap_or(0)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SeasonDayInfo {
    pub total_days: i64,
    pub day_number: i64,
    pub days_left: i64,
    pub progress: f64,
    pub is_ended: bool,
    pub is_upcoming: bool,
}

pub fn season_day_info(season: &Season, today_key: &DateKey) -> SeasonDayInfo {
    let total_days = (diff_days(&season.start_date, &season.end_date) + 1).max(1);
    let raw_day = diff_days(&season.start_date, today_key) + 1;
    let day_number = raw_day.clamp(0, total_days);
    let days_left = diff_days(today_key, &season.end_date).max(0);
    SeasonDayInfo {
        total_days,
        day_number,
        days_left,
        progress: (day_number as f64 / total_days as f64).clamp(0.0, 1.0),
        is_ended: today_key > &season.end_date,
        is_upcoming: today_key < &season.start_date,
    }
}

#[derive(Clone, Debug, Default)]
pub struct CreateSeasonPlanInput {
    pub start_date: Option<DateKey>,
    pub now: Option<Timestamp>,
    pub step: Option<SeasonPlanStep>,
    pub duration_weeks: Option<u32>,
    pub keep_coach_memory: Option<bool>,
    pub selected_goal_ids: Option<Vec<GoalId>>,
}

pub fn create_season_plan(input: CreateSeasonPlanInput) -> SeasonPlan {
    let now = input.now.unwrap_or_else(Timestamp::now);
    let now_iso = now.clone();
    SeasonPlan {
        id: SeasonPlanId::new(),
        step: input.step.unwrap_or(SeasonPlanStep::Intro),
        duration_weeks: input.duration_weeks.unwrap_or(12),
        start_date: input
            .start_date
            .unwrap_or_else(|| date_key_of_timestamp(&now)),
        selected_goal_ids: input.selected_goal_ids.unwrap_or_default(),
        draft_goals: Vec::new(),
        ramble_text: String::new(),
        followups: Vec::new(),
        manifesto_text: String::new(),
        signer_name: String::new(),
        keep_coach_memory: input.keep_coach_memory.unwrap_or(true),
        created_at: now_iso.clone(),
        updated_at: now_iso,
    }
}

fn contains_phrase(lower: &str, phrase: &str) -> bool {
    let bytes = lower.as_bytes();
    let mut start = 0;
    while let Some(index) = lower[start..].find(phrase) {
        let abs = start + index;
        let before_ok = abs == 0 || !bytes[abs - 1].is_ascii_alphanumeric();
        let end = abs + phrase.len();
        let after_ok = end >= bytes.len() || !bytes[end].is_ascii_alphanumeric();
        if before_ok && after_ok {
            return true;
        }
        start = abs + 1;
        if start >= lower.len() {
            break;
        }
    }
    false
}

fn contains_any_word(lower: &str, words: &[&str]) -> bool {
    let tokens: Vec<&str> = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|token| !token.is_empty())
        .collect();
    words.iter().any(|word| {
        if *word == "meditat" {
            tokens.iter().any(|token| token.starts_with("meditat"))
        } else if *word == "analyse" {
            tokens.iter().any(|token| *token == "analyse" || *token == "analyze")
        } else {
            tokens.iter().any(|token| token == word)
        }
    })
}

pub fn followup_questions_for(ramble_text: &str) -> Vec<String> {
    let lower = ramble_text.to_lowercase();
    let mut questions: Vec<String> = Vec::new();
    if contains_any_word(&lower, &["habit", "routine", "daily", "every day", "each day", "practice"])
        || contains_phrase(&lower, "every day")
        || contains_phrase(&lower, "each day")
    {
        questions.push("Which habit will you practice, and how often?".to_string());
    }
    if contains_any_word(
        &lower,
        &["project", "build", "ship", "launch", "app", "product", "write", "book", "course", "business"],
    ) {
        questions.push("What does done look like for each project?".to_string());
    }
    if contains_any_word(&lower, &["learn", "study", "read", "course", "skill", "language"]) {
        questions.push("How will you know you have learned it?".to_string());
    }
    if ramble_text.trim().chars().count() < 40 {
        questions.push("What else would you like to have achieved or experienced by then?".to_string());
    }
    questions.push("What would make this season feel like a success?".to_string());
    questions.push("What might get in the way, and how will you handle it?".to_string());
    let mut seen = HashSet::new();
    questions.retain(|question| seen.insert(question.clone()));
    questions.truncate(3);
    questions
}

const ICON_RULES: [(&str, &[&str]); 8] = [
    (
        "activity",
        &[
            "run", "running", "gym", "workout", "exercise", "walk", "sleep", "health", "eat", "cook",
            "meditat", "stretch", "yoga", "bike", "swim", "marathon", "habit",
        ],
    ),
    ("book", &["read", "book", "write", "blog", "journal", "study", "learn", "course", "language"]),
    ("code", &["code", "build", "ship", "app", "software", "website", "deploy", "prototype", "clone"]),
    (
        "dollar",
        &["finance", "tax", "budget", "save", "invest", "money", "invoice", "billing", "admin"],
    ),
    ("heart", &["date", "relationship", "family", "friend", "love", "partner", "parents"]),
    (
        "rocket",
        &["launch", "market", "grow", "audience", "youtube", "podcast", "channel", "business"],
    ),
    ("users", &["hire", "team", "interview", "network", "community"]),
    ("chart", &["backtest", "research", "analyse", "data", "strategy", "report"]),
];

fn icon_for_goal(text: &str) -> &'static str {
    let lower = text.to_lowercase();
    for (icon, words) in ICON_RULES {
        if contains_any_word(&lower, words) {
            return icon;
        }
    }
    "target"
}

fn split_clauses(text: &str) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '\n' || (c == '\r' && i + 1 < chars.len() && chars[i + 1] == '\n') || c == ';' {
            out.push(std::mem::take(&mut cur));
            i += if c == '\r' { 2 } else { 1 };
            continue;
        }
        if (c == '.' || c == ',') && (i + 1 == chars.len() || chars[i + 1].is_whitespace()) {
            out.push(std::mem::take(&mut cur));
            i += 1;
            continue;
        }
        if c.is_whitespace() {
            let mut j = i;
            while j < chars.len() && chars[j].is_whitespace() {
                j += 1;
            }
            let mut k = j;
            let mut word = String::new();
            while k < chars.len() && !chars[k].is_whitespace() {
                word.push(chars[k]);
                k += 1;
            }
            if (word.eq_ignore_ascii_case("and") || word == "&")
                && k < chars.len()
                && chars[k].is_whitespace()
            {
                out.push(std::mem::take(&mut cur));
                i = k;
                while i < chars.len() && chars[i].is_whitespace() {
                    i += 1;
                }
                continue;
            }
            if !cur.is_empty() && !cur.ends_with(' ') {
                cur.push(' ');
            }
            i = j;
            continue;
        }
        cur.push(c);
        i += 1;
    }
    out.push(cur);
    out
}

fn clean_clause(raw: &str) -> String {
    let mut stripped = raw.trim_start();
    if let Some(rest) = stripped.strip_prefix(['-', '*', '•']) {
        stripped = rest.trim_start();
    } else {
        let digits = stripped.chars().take_while(|c| c.is_ascii_digit()).count();
        if digits > 0 {
            if let Some(punct) = stripped.chars().nth(digits) {
                if punct == '.' || punct == ')' {
                    stripped = stripped[digits + 1..].trim_start();
                }
            }
        }
    }
    let mut collapsed = String::new();
    let mut previous_was_space = false;
    for ch in stripped.chars() {
        if ch.is_whitespace() {
            if !previous_was_space {
                collapsed.push(' ');
            }
            previous_was_space = true;
        } else {
            collapsed.push(ch);
            previous_was_space = false;
        }
    }
    let without_punctuation = if collapsed
        .chars()
        .last()
        .is_some_and(|ch| matches!(ch, '.' | '!' | '?' | ',' | ';' | ':'))
    {
        collapsed.trim_end_matches(['.', '!', '?', ',', ';', ':'])
    } else {
        collapsed.as_str()
    };
    let trimmed = without_punctuation.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let mut chars = trimmed.chars();
    let first = chars.next().expect("non-empty");
    format!("{}{}", first.to_uppercase(), chars.as_str())
}

pub fn draft_goals_from_ramble(ramble_text: &str, existing_names: &[String]) -> Vec<SeasonPlanDraftGoal> {
    let mut seen: HashSet<String> = existing_names
        .iter()
        .map(|name| name.trim().to_lowercase())
        .collect();
    let mut drafts: Vec<SeasonPlanDraftGoal> = Vec::new();
    for raw in split_clauses(ramble_text) {
        let clause = clean_clause(&raw);
        if clause.is_empty() {
            continue;
        }
        let words: Vec<&str> = clause.split_whitespace().collect();
        if clause.chars().count() < 4 || (words.len() < 2 && clause.chars().count() < 5) {
            continue;
        }
        let key = clause.to_lowercase();
        if !seen.insert(key) {
            continue;
        }
        let index = drafts.len();
        drafts.push(SeasonPlanDraftGoal {
            key: format!("draft-{index}"),
            name: clause.clone(),
            kind: SeasonPlanDraftGoalKind::Season,
            color: GOAL_COLOR_CYCLE[index % GOAL_COLOR_CYCLE.len()].to_string(),
            icon: icon_for_goal(&clause).to_string(),
        });
        if drafts.len() >= 6 {
            break;
        }
    }
    drafts
}

pub fn draft_manifesto(goal_names: &[String], followups: &[SeasonPlanFollowup]) -> String {
    let names: Vec<&str> = goal_names
        .iter()
        .map(|name| name.trim())
        .filter(|name| !name.is_empty())
        .collect();
    let list = match names.len() {
        0 => "what matters most".to_string(),
        1 => names[0].to_string(),
        2 => format!("{} and {}", names[0], names[1]),
        _ => format!(
            "{}, and {}",
            names[..names.len() - 1].join(", "),
            names[names.len() - 1]
        ),
    };
    let mut lines = vec![
        format!("I commit to {list}."),
        "I will protect the time that makes it real, and finish what matters.".to_string(),
    ];
    if let Some(answer) = followups
        .iter()
        .map(|followup| followup.answer.trim())
        .find(|answer| !answer.is_empty())
    {
        lines.push(String::new());
        lines.push(format!("What success looks like: {answer}"));
    }
    lines.join("\n")
}

pub struct ApplySeasonPlanInput {
    pub plan: SeasonPlan,
    pub seasons: Vec<Season>,
    pub goals: Vec<Goal>,
    pub now: Timestamp,
}

pub struct ApplySeasonPlanResult {
    pub season: Season,
    pub seasons: Vec<Season>,
    pub goals: Vec<Goal>,
    pub created_goal_ids: Vec<GoalId>,
}

pub fn apply_season_plan(input: ApplySeasonPlanInput) -> ApplySeasonPlanResult {
    let now = input.now;
    let now_iso = now.clone();
    let start_date = input.plan.start_date.clone();
    let end_date = add_days(&start_date, input.plan.duration_weeks as i64 * 7 - 1);
    let season = Season {
        id: SeasonId::new(),
        name: season_name_for(&start_date),
        number: latest_season_number(&input.seasons) + 1,
        start_date,
        end_date,
        status: SeasonStatus::Active,
        manifesto: if input.plan.manifesto_text.trim().is_empty() {
            None
        } else {
            Some(input.plan.manifesto_text.trim().to_string())
        },
        manifesto_signer_name: if input.plan.signer_name.trim().is_empty() {
            None
        } else {
            Some(input.plan.signer_name.trim().to_string())
        },
        manifesto_signed_at: Some(now_iso.clone()),
        wrapped_at: None,
        keep_coach_memory: input.plan.keep_coach_memory,
        created_at: now_iso.clone(),
    };
    let mut seasons: Vec<Season> = input
        .seasons
        .iter()
        .map(|existing| {
            if existing.status == SeasonStatus::Active {
                Season {
                    status: SeasonStatus::Completed,
                    wrapped_at: existing.wrapped_at.clone().or_else(|| Some(now_iso.clone())),
                    ..existing.clone()
                }
            } else {
                existing.clone()
            }
        })
        .collect();
    seasons.push(season.clone());

    let selected: HashSet<GoalId> = input.plan.selected_goal_ids.iter().copied().collect();
    let mut goals: Vec<Goal> = input
        .goals
        .iter()
        .map(|goal| {
            if goal.kind == GoalKind::Inbox || goal.archived {
                return goal.clone();
            }
            if selected.contains(&goal.id) {
                return Goal {
                    kind: GoalKind::Season,
                    archived: false,
                    ..goal.clone()
                };
            }
            if goal.kind == GoalKind::Season {
                return Goal {
                    kind: GoalKind::Support,
                    ..goal.clone()
                };
            }
            goal.clone()
        })
        .collect();

    let mut order = next_order(goals.iter().map(|goal| goal.order));
    let mut created_goal_ids = Vec::new();
    for draft in &input.plan.draft_goals {
        let name = draft.name.trim();
        if name.is_empty() {
            continue;
        }
        let goal = create_goal(crate::tasks::CreateGoalInput {
            name: name.to_string(),
            kind: match draft.kind {
                SeasonPlanDraftGoalKind::Season => GoalKind::Season,
                SeasonPlanDraftGoalKind::Support => GoalKind::Support,
            },
            color: draft.color.clone(),
            icon: draft.icon.clone(),
            order: Some(order),
            now: Some(now.clone()),
        });
        order += 1;
        created_goal_ids.push(goal.id);
        goals.push(goal);
    }

    ApplySeasonPlanResult {
        season,
        seasons,
        goals,
        created_goal_ids,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GoalHandoffAction {
    Keep,
    Retarget,
    Archive,
}

#[derive(Clone, Debug)]
pub struct GoalHandoffEntry {
    pub goal_id: GoalId,
    pub completed: bool,
    pub action: GoalHandoffAction,
}

pub fn apply_goal_handoff(goals: &[Goal], handoff: &[GoalHandoffEntry], now: &Timestamp) -> Vec<Goal> {
    let now_iso = now.clone();
    goals
        .iter()
        .map(|goal| {
            let Some(entry) = handoff.iter().find(|entry| entry.goal_id == goal.id) else {
                return goal.clone();
            };
            match entry.action {
                GoalHandoffAction::Archive => Goal {
                    archived: true,
                    completed_at: if entry.completed {
                        Some(now_iso.clone())
                    } else {
                        goal.completed_at.clone()
                    },
                    ..goal.clone()
                },
                GoalHandoffAction::Retarget => Goal {
                    archived: false,
                    completed_at: None,
                    ..goal.clone()
                },
                GoalHandoffAction::Keep => Goal {
                    archived: false,
                    completed_at: if entry.completed {
                        Some(now_iso.clone())
                    } else {
                        None
                    },
                    ..goal.clone()
                },
            }
        })
        .collect()
}

#[derive(Clone, Debug)]
pub struct SeasonGoalRecap {
    pub goal: Goal,
    pub completed_tasks: u32,
    pub total_tasks: u32,
    pub completed_milestones: u32,
    pub total_milestones: u32,
    pub minutes: i64,
    pub share: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TimeOfDay {
    Morning,
    Afternoon,
    Evening,
    Night,
}

#[derive(Clone, Debug)]
pub struct SeasonRecap {
    pub season: Season,
    pub total_days: i64,
    pub weeks: i64,
    pub tasks_completed: u32,
    pub tasks_total: u32,
    pub blocks_completed: u32,
    pub focus_sessions: u32,
    pub focus_minutes: i64,
    pub goals: Vec<SeasonGoalRecap>,
    pub top_goal: Option<SeasonGoalRecap>,
    pub best_day: Option<(DateKey, i64)>,
    pub time_of_day: Option<TimeOfDay>,
    pub manifesto: Option<String>,
    pub signer_name: Option<String>,
    pub signed_at: Option<Timestamp>,
}

pub struct SeasonRecapInput<'a> {
    pub season: &'a Season,
    pub goals: &'a [Goal],
    pub tasks: &'a [Task],
    pub milestones: &'a [Milestone],
    pub blocks: &'a [Block],
    pub focus_sessions: &'a [FocusSession],
}

fn time_of_day_for_hour(hour: u32) -> TimeOfDay {
    if hour < 12 {
        TimeOfDay::Morning
    } else if hour < 17 {
        TimeOfDay::Afternoon
    } else if hour < 21 {
        TimeOfDay::Evening
    } else {
        TimeOfDay::Night
    }
}

pub fn season_recap(input: SeasonRecapInput<'_>) -> SeasonRecap {
    let season = input.season;
    let start = &season.start_date;
    let end = &season.end_date;
    let total_days = (diff_days(start, end) + 1).max(1);
    let season_goal_ids: HashSet<GoalId> = input
        .goals
        .iter()
        .filter(|goal| goal.kind == GoalKind::Season && !goal.archived)
        .map(|goal| goal.id)
        .collect();
    let tasks_completed = input
        .tasks
        .iter()
        .filter(|task| {
            task.completed_at.as_ref().is_some_and(|completed_at| {
                let key = date_key_of_timestamp(completed_at);
                &key >= start && &key <= end
            })
        })
        .count() as u32;
    let tasks_total = input
        .tasks
        .iter()
        .filter(|task| task.goal_id.is_some_and(|goal_id| season_goal_ids.contains(&goal_id)))
        .count() as u32;

    let occurrences = expand_blocks(input.blocks, start, end);
    let completed_occurrences: Vec<_> = occurrences
        .iter()
        .filter(|occurrence| {
            occurrence.block.is_completed
                && !occurrence.block.is_all_day
                && occurrence.block.block_type != BlockType::Protected
                && &occurrence.date_key >= start
                && &occurrence.date_key <= end
        })
        .collect();
    let blocks_completed = completed_occurrences.len() as u32;

    let sessions: Vec<&FocusSession> = input
        .focus_sessions
        .iter()
        .filter(|session| {
            let key = date_key_of_timestamp(&session.started_at);
            &key >= start && &key <= end
        })
        .collect();
    let focus_minutes = (sessions
        .iter()
        .map(|session| session.actual_focus_duration_ms.unwrap_or(0) as i64)
        .sum::<i64>()
        as f64
        / 60_000.0)
        .round() as i64;

    let mut minutes_by_goal: Vec<(GoalId, f64)> = Vec::new();
    let mut minutes_by_day: Vec<(DateKey, f64)> = Vec::new();
    let mut time_of_day_minutes = [0.0f64; 4];

    let mut add_minutes = |goal_id: Option<GoalId>, date_key: DateKey, minutes: f64, hour: u32| {
        if minutes <= 0.0 {
            return;
        }
        if let Some(goal_id) = goal_id {
            if let Some(entry) = minutes_by_goal.iter_mut().find(|(id, _)| *id == goal_id) {
                entry.1 += minutes;
            } else {
                minutes_by_goal.push((goal_id, minutes));
            }
        }
        if let Some(entry) = minutes_by_day.iter_mut().find(|(key, _)| *key == date_key) {
            entry.1 += minutes;
        } else {
            minutes_by_day.push((date_key, minutes));
        }
        let slot = match time_of_day_for_hour(hour) {
            TimeOfDay::Morning => 0,
            TimeOfDay::Afternoon => 1,
            TimeOfDay::Evening => 2,
            TimeOfDay::Night => 3,
        };
        time_of_day_minutes[slot] += minutes;
    };

    for session in &sessions {
        let minutes = session.actual_focus_duration_ms.unwrap_or(0) as f64 / 60_000.0;
        let started = session.started_at.to_datetime().with_timezone(&Local);
        let date_key = date_key_of_timestamp(&session.started_at);
        let task = session
            .task_id
            .and_then(|task_id| input.tasks.iter().find(|task| task.id == task_id));
        let block = session
            .block_id
            .and_then(|block_id| input.blocks.iter().find(|block| block.id == block_id));
        let goal_id = task
            .and_then(|task| task.goal_id)
            .or_else(|| block.and_then(|block| block.goal_id));
        add_minutes(goal_id, date_key, minutes, started.hour());
    }

    if sessions.is_empty() {
        for occurrence in &completed_occurrences {
            let minutes = (occurrence.end_minutes - occurrence.start_minutes).max(0.0);
            let hour = (occurrence.start_minutes / 60.0).floor() as u32;
            add_minutes(
                occurrence.block.goal_id,
                occurrence.date_key.clone(),
                minutes,
                hour,
            );
        }
    }

    let total_minutes: f64 = minutes_by_goal.iter().map(|(_, minutes)| *minutes).sum();
    let mut goal_recaps: Vec<Goal> = input
        .goals
        .iter()
        .filter(|goal| goal.kind == GoalKind::Season && !goal.archived)
        .cloned()
        .collect();
    goal_recaps.sort_by(|a, b| {
        a.order
            .cmp(&b.order)
            .then_with(|| a.created_at.as_str().cmp(b.created_at.as_str()))
    });
    let goals: Vec<SeasonGoalRecap> = goal_recaps
        .into_iter()
        .map(|goal| {
            let goal_task_list: Vec<&Task> = input
                .tasks
                .iter()
                .filter(|task| task.goal_id == Some(goal.id))
                .collect();
            let goal_milestone_list: Vec<&Milestone> = input
                .milestones
                .iter()
                .filter(|milestone| milestone.goal_id == goal.id)
                .collect();
            let raw_minutes = minutes_by_goal
                .iter()
                .find(|(id, _)| *id == goal.id)
                .map(|(_, minutes)| *minutes)
                .unwrap_or(0.0);
            let minutes = raw_minutes.round() as i64;
            SeasonGoalRecap {
                goal,
                completed_tasks: goal_task_list
                    .iter()
                    .filter(|task| task.completed_at.is_some())
                    .count() as u32,
                total_tasks: goal_task_list.len() as u32,
                completed_milestones: goal_milestone_list
                    .iter()
                    .filter(|milestone| milestone.completed_at.is_some())
                    .count() as u32,
                total_milestones: goal_milestone_list.len() as u32,
                minutes,
                share: if total_minutes > 0.0 {
                    minutes as f64 / total_minutes
                } else {
                    0.0
                },
            }
        })
        .collect();

    let top_goal = {
        let mut best: Option<&SeasonGoalRecap> = None;
        for entry in goals.iter().filter(|entry| entry.minutes > 0) {
            if best.is_none_or(|current| entry.minutes > current.minutes) {
                best = Some(entry);
            }
        }
        best.cloned()
    };

    let mut best_day: Option<(DateKey, i64)> = None;
    for (date_key, minutes) in &minutes_by_day {
        if *minutes > 0.0 && best_day.as_ref().is_none_or(|(_, best)| *minutes > *best as f64) {
            best_day = Some((date_key.clone(), minutes.round() as i64));
        }
    }

    let mut top_slot: Option<(usize, f64)> = None;
    for (index, minutes) in time_of_day_minutes.iter().enumerate() {
        if top_slot.is_none_or(|(_, best)| *minutes > best) {
            top_slot = Some((index, *minutes));
        }
    }
    let time_of_day = top_slot.and_then(|(index, minutes)| {
        if minutes <= 0.0 {
            return None;
        }
        Some(match index {
            0 => TimeOfDay::Morning,
            1 => TimeOfDay::Afternoon,
            2 => TimeOfDay::Evening,
            _ => TimeOfDay::Night,
        })
    });

    SeasonRecap {
        season: season.clone(),
        total_days,
        weeks: (total_days + 6) / 7,
        tasks_completed,
        tasks_total,
        blocks_completed,
        focus_sessions: sessions.len() as u32,
        focus_minutes,
        goals,
        top_goal,
        best_day,
        time_of_day,
        manifesto: season.manifesto.clone(),
        signer_name: season.manifesto_signer_name.clone(),
        signed_at: season.manifesto_signed_at.clone(),
    }
}

pub fn season_goal_names(goals: &[Goal], selected_goal_ids: &[GoalId]) -> Vec<String> {
    let selected: HashSet<GoalId> = selected_goal_ids.iter().copied().collect();
    let mut chosen: Vec<&Goal> = goals
        .iter()
        .filter(|goal| selected.contains(&goal.id))
        .collect();
    chosen.sort_by_key(|goal| goal.order);
    chosen.into_iter().map(|goal| goal.name.clone()).collect()
}

pub fn sorted_goals_for_season(goals: &[Goal]) -> Vec<Goal> {
    sort_goals(goals)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{BlockSource, FocusSessionStatus};
    use crate::ids::{FocusSessionId, SeasonId};
    use crate::seed::create_sample_data;
    use crate::tasks::{create_milestone, create_task, CreateMilestoneInput, CreateTaskInput};

    fn ts(value: &str) -> Timestamp {
        Timestamp::new(value).unwrap()
    }

    fn dk(value: &str) -> DateKey {
        DateKey::new(value).unwrap()
    }

    fn make_season(overrides: impl FnOnce(&mut Season)) -> Season {
        let now = ts("2026-12-26T12:00:00.000Z");
        let mut season = Season {
            id: SeasonId::new(),
            name: "Winter 2026".into(),
            number: 1,
            start_date: dk("2026-12-01"),
            end_date: dk("2027-02-28"),
            status: SeasonStatus::Active,
            manifesto: Some("Finish what matters.".into()),
            manifesto_signer_name: Some("Jerrison Li".into()),
            manifesto_signed_at: Some(now.clone()),
            wrapped_at: None,
            keep_coach_memory: true,
            created_at: now,
        };
        overrides(&mut season);
        season
    }

    fn make_goal(name: &str, kind: GoalKind, order: u32, now: &Timestamp) -> Goal {
        create_goal(crate::tasks::CreateGoalInput {
            name: name.into(),
            kind,
            color: "blue".into(),
            icon: "target".into(),
            order: Some(order),
            now: Some(now.clone()),
        })
    }

    #[test]
    fn names_seasons_by_start_month() {
        assert_eq!(season_name_for(&dk("2026-12-21")), "Winter 2026");
        assert_eq!(season_name_for(&dk("2027-01-05")), "Winter 2027");
        assert_eq!(season_name_for(&dk("2026-02-28")), "Winter 2026");
        assert_eq!(season_name_for(&dk("2026-03-01")), "Spring 2026");
        assert_eq!(season_name_for(&dk("2026-05-31")), "Spring 2026");
        assert_eq!(season_name_for(&dk("2026-06-01")), "Summer 2026");
        assert_eq!(season_name_for(&dk("2026-08-31")), "Summer 2026");
        assert_eq!(season_name_for(&dk("2026-09-01")), "Fall 2026");
        assert_eq!(season_name_for(&dk("2026-11-30")), "Fall 2026");
    }

    #[test]
    fn counts_days_between_dates() {
        assert_eq!(diff_days(&dk("2026-12-21"), &dk("2026-12-27")), 6);
        assert_eq!(diff_days(&dk("2026-12-27"), &dk("2026-12-21")), -6);
        assert_eq!(diff_days(&dk("2026-12-26"), &dk("2026-12-26")), 0);
    }

    #[test]
    fn finds_the_active_season_and_latest_number() {
        let first = make_season(|s| {
            s.status = SeasonStatus::Completed;
            s.number = 1;
        });
        let second = make_season(|s| {
            s.number = 2;
            s.start_date = dk("2027-03-01");
        });
        let third = make_season(|s| {
            s.status = SeasonStatus::Completed;
            s.number = 3;
            s.start_date = dk("2027-06-01");
        });
        assert_eq!(
            active_season(&[first.clone(), second.clone(), third.clone()]).map(|s| s.id),
            Some(second.id)
        );
        assert!(active_season(&[first.clone(), third.clone()]).is_none());
        assert_eq!(latest_season_number(&[first, second, third]), 3);
        assert_eq!(latest_season_number(&[]), 0);
    }

    #[test]
    fn computes_day_number_days_left_progress_and_ended_state() {
        let current = make_season(|s| {
            s.start_date = dk("2026-12-01");
            s.end_date = dk("2026-12-31");
        });
        let info = season_day_info(&current, &dk("2026-12-26"));
        assert_eq!(info.total_days, 31);
        assert_eq!(info.day_number, 26);
        assert_eq!(info.days_left, 5);
        assert!((info.progress - 26.0 / 31.0).abs() < 1e-9);
        assert!(!info.is_ended);
        assert!(!info.is_upcoming);
        let before = season_day_info(&current, &dk("2026-11-20"));
        assert_eq!(before.day_number, 0);
        assert_eq!(before.days_left, 41);
        assert!(before.is_upcoming);
        let after = season_day_info(&current, &dk("2027-01-05"));
        assert_eq!(after.day_number, 31);
        assert_eq!(after.days_left, 0);
        assert_eq!(after.progress, 1.0);
        assert!(after.is_ended);
    }

    #[test]
    fn creates_a_default_season_plan() {
        let now = ts("2026-12-26T12:00:00.000Z");
        let plan = create_season_plan(CreateSeasonPlanInput {
            now: Some(now.clone()),
            ..Default::default()
        });
        assert_eq!(plan.step, SeasonPlanStep::Intro);
        assert_eq!(plan.duration_weeks, 12);
        assert_eq!(plan.start_date, crate::date::date_key_of_timestamp(&now));
        assert!(plan.selected_goal_ids.is_empty());
        assert!(plan.draft_goals.is_empty());
        assert!(plan.ramble_text.is_empty());
        assert!(plan.followups.is_empty());
        assert!(plan.manifesto_text.is_empty());
        assert!(plan.signer_name.is_empty());
        assert!(plan.keep_coach_memory);
        assert_eq!(plan.created_at, now);
        assert_eq!(plan.updated_at, now);
    }

    #[test]
    fn asks_followup_questions_that_fit_the_ramble() {
        let habit_questions = followup_questions_for("Build a daily running habit and ship my app");
        assert!(habit_questions.contains(&"Which habit will you practice, and how often?".to_string()));
        assert!(habit_questions.contains(&"What does done look like for each project?".to_string()));
        assert_eq!(habit_questions.len(), 3);
        let short_questions = followup_questions_for("Rest more");
        assert!(short_questions
            .contains(&"What else would you like to have achieved or experienced by then?".to_string()));
        assert!(short_questions.contains(&"What would make this season feel like a success?".to_string()));
        assert!(short_questions
            .contains(&"What might get in the way, and how will you handle it?".to_string()));
        let learn_questions = followup_questions_for("Learn Spanish and read 12 books this season");
        assert!(learn_questions.contains(&"How will you know you have learned it?".to_string()));
        assert!(learn_questions.len() <= 3);
    }

    #[test]
    fn drafts_goals_from_a_ramble_skipping_duplicates_and_existing() {
        let drafts = draft_goals_from_ramble(
            "- Run a half marathon\n- Read 12 books, and ship v2 of the product.\nRun a half marathon\nLearn Spanish",
            &["Read 12 books".to_string()],
        );
        assert_eq!(
            drafts.iter().map(|d| d.name.as_str()).collect::<Vec<_>>(),
            ["Run a half marathon", "Ship v2 of the product", "Learn Spanish"]
        );
        assert_eq!(drafts[0].kind, SeasonPlanDraftGoalKind::Season);
        assert_eq!(drafts[0].icon, "activity");
        assert_eq!(drafts[0].color, "blue");
        assert_eq!(drafts[1].icon, "code");
        assert_eq!(drafts[1].color, "green");
        assert_eq!(drafts[2].icon, "book");
        assert_eq!(drafts[2].color, "teal");
        let keys: HashSet<&str> = drafts.iter().map(|d| d.key.as_str()).collect();
        assert_eq!(keys.len(), drafts.len());
    }

    #[test]
    fn caps_drafted_goals_at_six() {
        let drafts = draft_goals_from_ramble(
            "One goal here; Two goal here; Three goal here; Four goal here; Five goal here; Six goal here; Seven goal here",
            &[],
        );
        assert_eq!(drafts.len(), 6);
    }

    #[test]
    fn drafts_a_manifesto_from_goals_and_first_answer() {
        assert_eq!(
            draft_manifesto(&["Run a half marathon".to_string()], &[]),
            "I commit to Run a half marathon.\nI will protect the time that makes it real, and finish what matters."
        );
        assert!(draft_manifesto(&["A goal".into(), "B goal".into()], &[])
            .contains("I commit to A goal and B goal."));
        assert!(draft_manifesto(&["A goal".into(), "B goal".into(), "C goal".into()], &[])
            .contains("I commit to A goal, B goal, and C goal."));
        let manifesto = draft_manifesto(
            &["A goal".to_string()],
            &[
                SeasonPlanFollowup {
                    question: "Q1".into(),
                    answer: String::new(),
                },
                SeasonPlanFollowup {
                    question: "Q2".into(),
                    answer: "Finish the draft by Friday".into(),
                },
            ],
        );
        assert!(manifesto.contains("What success looks like: Finish the draft by Friday"));
    }

    #[test]
    fn applies_a_season_plan_and_completes_the_previous_season() {
        let now = ts("2026-12-26T12:00:00.000Z");
        let previous = make_season(|s| {
            s.number = 1;
            s.status = SeasonStatus::Active;
        });
        let selected = make_goal("Selected season goal", GoalKind::Season, 0, &now);
        let unselected = make_goal("Unselected season goal", GoalKind::Season, 1, &now);
        let promoted = make_goal("Promoted support", GoalKind::Support, 2, &now);
        let untouched = make_goal("Untouched support", GoalKind::Support, 3, &now);
        let archived = make_goal("Archived season goal", GoalKind::Season, 4, &now);
        let mut archived = archived;
        archived.archived = true;
        let inbox = make_goal("Inbox", GoalKind::Inbox, 0, &now);
        let mut plan = create_season_plan(CreateSeasonPlanInput {
            now: Some(now.clone()),
            start_date: Some(dk("2027-01-04")),
            duration_weeks: Some(4),
            ..Default::default()
        });
        plan.selected_goal_ids = vec![selected.id, promoted.id];
        plan.draft_goals = vec![
            SeasonPlanDraftGoal {
                key: "draft-0".into(),
                name: "Run a half marathon".into(),
                kind: SeasonPlanDraftGoalKind::Season,
                color: "pink".into(),
                icon: "activity".into(),
            },
            SeasonPlanDraftGoal {
                key: "draft-1".into(),
                name: "Admin".into(),
                kind: SeasonPlanDraftGoalKind::Support,
                color: "gray".into(),
                icon: "dollar".into(),
            },
        ];
        plan.manifesto_text = "I commit to showing up.".into();
        plan.signer_name = "Jerrison Li".into();
        plan.keep_coach_memory = false;
        let result = apply_season_plan(ApplySeasonPlanInput {
            plan,
            seasons: vec![previous.clone()],
            goals: vec![
                inbox.clone(),
                selected.clone(),
                unselected.clone(),
                promoted.clone(),
                untouched.clone(),
                archived.clone(),
            ],
            now: now.clone(),
        });
        assert_eq!(result.season.name, "Winter 2027");
        assert_eq!(result.season.number, 2);
        assert_eq!(result.season.start_date, dk("2027-01-04"));
        assert_eq!(result.season.end_date, dk("2027-01-31"));
        assert_eq!(result.season.status, SeasonStatus::Active);
        assert_eq!(result.season.manifesto.as_deref(), Some("I commit to showing up."));
        assert_eq!(result.season.manifesto_signer_name.as_deref(), Some("Jerrison Li"));
        assert_eq!(result.season.manifesto_signed_at, Some(now.clone()));
        assert!(result.season.wrapped_at.is_none());
        assert!(!result.season.keep_coach_memory);
        assert_eq!(result.seasons.len(), 2);
        assert_eq!(result.seasons[0].id, previous.id);
        assert_eq!(result.seasons[0].status, SeasonStatus::Completed);
        assert_eq!(result.seasons[0].wrapped_at, Some(now.clone()));
        assert_eq!(result.seasons[1].id, result.season.id);
        let by_name = |name: &str| {
            result
                .goals
                .iter()
                .find(|goal| goal.name == name)
                .unwrap_or_else(|| panic!("missing goal {name}"))
        };
        assert_eq!(by_name("Selected season goal").kind, GoalKind::Season);
        assert_eq!(by_name("Unselected season goal").kind, GoalKind::Support);
        assert_eq!(by_name("Promoted support").kind, GoalKind::Season);
        assert_eq!(by_name("Untouched support").kind, GoalKind::Support);
        assert!(by_name("Archived season goal").archived);
        assert_eq!(by_name("Inbox").kind, GoalKind::Inbox);
        assert_eq!(by_name("Run a half marathon").color, "pink");
        assert_eq!(by_name("Admin").kind, GoalKind::Support);
        assert_eq!(result.created_goal_ids.len(), 2);
        assert_eq!(by_name("Run a half marathon").order, 5);
        assert_eq!(by_name("Admin").order, 6);
    }

    #[test]
    fn applies_goal_handoff_actions_for_restart() {
        let now = ts("2026-12-26T12:00:00.000Z");
        let kept = make_goal("Kept", GoalKind::Season, 0, &now);
        let mut retargeted = make_goal("Retargeted", GoalKind::Season, 1, &now);
        retargeted.completed_at = Some(now.clone());
        let archived = make_goal("Archived", GoalKind::Season, 2, &now);
        let untouched = make_goal("Untouched", GoalKind::Season, 3, &now);
        let result = apply_goal_handoff(
            &[kept.clone(), retargeted.clone(), archived.clone(), untouched.clone()],
            &[
                GoalHandoffEntry {
                    goal_id: kept.id,
                    completed: true,
                    action: GoalHandoffAction::Keep,
                },
                GoalHandoffEntry {
                    goal_id: retargeted.id,
                    completed: false,
                    action: GoalHandoffAction::Retarget,
                },
                GoalHandoffEntry {
                    goal_id: archived.id,
                    completed: false,
                    action: GoalHandoffAction::Archive,
                },
            ],
            &now,
        );
        assert!(!result[0].archived);
        assert_eq!(result[0].completed_at, Some(now.clone()));
        assert!(!result[1].archived);
        assert!(result[1].completed_at.is_none());
        assert!(result[2].archived);
        assert_eq!(result[3], untouched);
    }

    #[test]
    fn summarizes_the_sample_season_from_focus_sessions_and_completed_work() {
        let now = ts("2026-12-26T12:00:00.000Z");
        let data = create_sample_data(&dk("2026-12-26"), &now);
        let recap = season_recap(SeasonRecapInput {
            season: &data.season,
            goals: &data.goals,
            tasks: &data.tasks,
            milestones: &data.milestones,
            blocks: &data.blocks,
            focus_sessions: &data.focus_sessions,
        });
        assert_eq!(recap.tasks_completed, 1);
        assert_eq!(recap.focus_sessions, 1);
        assert_eq!(recap.focus_minutes, 50);
        assert_eq!(recap.blocks_completed, 1);
        assert_eq!(
            recap.top_goal.as_ref().map(|entry| entry.goal.name.as_str()),
            Some("Hit all planned research engineering milestones")
        );
        assert_eq!(recap.top_goal.as_ref().unwrap().minutes, 50);
        assert_eq!(recap.top_goal.as_ref().unwrap().share, 1.0);
        assert_eq!(recap.best_day, Some((dk("2026-12-22"), 50)));
        assert_eq!(recap.time_of_day, Some(TimeOfDay::Afternoon));
        assert_eq!(recap.goals.len(), 4);
        assert_eq!(
            recap.manifesto.as_deref(),
            Some("Finish what matters. Protect the time that makes it real.")
        );
        assert_eq!(recap.signer_name.as_deref(), Some("Jerrison Li"));
        assert_eq!(recap.weeks, 13);

        let fallback = season_recap(SeasonRecapInput {
            season: &data.season,
            goals: &data.goals,
            tasks: &data.tasks,
            milestones: &data.milestones,
            blocks: &data.blocks,
            focus_sessions: &[],
        });
        assert_eq!(fallback.focus_sessions, 0);
        assert_eq!(fallback.focus_minutes, 0);
        assert_eq!(fallback.top_goal.as_ref().unwrap().minutes, 60);
        assert_eq!(fallback.best_day, Some((dk("2026-12-22"), 60)));
        assert_eq!(fallback.time_of_day, Some(TimeOfDay::Afternoon));
    }

    #[test]
    fn handles_an_empty_season_and_counts_tasks_per_goal() {
        let now = ts("2026-12-26T12:00:00.000Z");
        let empty = make_season(|s| {
            s.start_date = dk("2026-12-01");
            s.end_date = dk("2026-12-07");
            s.manifesto = None;
        });
        let recap = season_recap(SeasonRecapInput {
            season: &empty,
            goals: &[],
            tasks: &[],
            milestones: &[],
            blocks: &[],
            focus_sessions: &[],
        });
        assert_eq!(recap.total_days, 7);
        assert_eq!(recap.weeks, 1);
        assert_eq!(recap.tasks_completed, 0);
        assert_eq!(recap.tasks_total, 0);
        assert_eq!(recap.blocks_completed, 0);
        assert!(recap.goals.is_empty());
        assert!(recap.top_goal.is_none());
        assert!(recap.best_day.is_none());
        assert!(recap.time_of_day.is_none());
        assert!(recap.manifesto.is_none());

        let season_goal = make_goal("Ship", GoalKind::Season, 0, &now);
        let mut done = create_task(CreateTaskInput {
            title: "Done".into(),
            goal_id: Some(season_goal.id),
            completed_at: Some(ts("2026-12-10T10:00:00.000Z")),
            now: Some(now.clone()),
            ..Default::default()
        });
        done.order = 0;
        let mut open = create_task(CreateTaskInput {
            title: "Open".into(),
            goal_id: Some(season_goal.id),
            now: Some(now.clone()),
            ..Default::default()
        });
        open.order = 1;
        let outside = create_task(CreateTaskInput {
            title: "Outside".into(),
            goal_id: Some(season_goal.id),
            completed_at: Some(ts("2026-11-01T10:00:00.000Z")),
            now: Some(now.clone()),
            ..Default::default()
        });
        let milestones = [
            create_milestone(CreateMilestoneInput {
                goal_id: season_goal.id,
                title: "M1".into(),
                due_date: None,
                completed_at: Some(now.clone()),
                order: 0,
                now: Some(now.clone()),
            }),
            create_milestone(CreateMilestoneInput {
                goal_id: season_goal.id,
                title: "M2".into(),
                due_date: None,
                completed_at: None,
                order: 1,
                now: Some(now.clone()),
            }),
        ];
        let season = make_season(|s| {
            s.start_date = dk("2026-12-01");
            s.end_date = dk("2026-12-31");
        });
        let recap = season_recap(SeasonRecapInput {
            season: &season,
            goals: &[season_goal],
            tasks: &[done, open, outside],
            milestones: &milestones,
            blocks: &[],
            focus_sessions: &[],
        });
        assert_eq!(recap.tasks_completed, 1);
        assert_eq!(recap.tasks_total, 3);
        assert_eq!(recap.goals[0].completed_tasks, 2);
        assert_eq!(recap.goals[0].total_tasks, 3);
        assert_eq!(recap.goals[0].completed_milestones, 1);
        assert_eq!(recap.goals[0].total_milestones, 2);
    }

    #[test]
    fn block_fallback_uses_completed_blocks_without_sessions() {
        let now = ts("2026-12-26T12:00:00.000Z");
        let season = make_season(|s| {
            s.start_date = dk("2026-12-01");
            s.end_date = dk("2026-12-31");
        });
        let goal = make_goal("Ship", GoalKind::Season, 0, &now);
        let block = Block {
            id: crate::ids::BlockId::new(),
            title: "Work".into(),
            notes: String::new(),
            block_type: BlockType::Task,
            start_time: crate::date::timestamp_for(&dk("2026-12-10"), 14.0 * 60.0),
            end_time: crate::date::timestamp_for(&dk("2026-12-10"), 15.0 * 60.0),
            goal_id: Some(goal.id),
            task_id: None,
            is_completed: true,
            is_all_day: false,
            ritual: None,
            recurrence: None,
            recurrence_exceptions: vec![],
            excluded_from_focus_score: false,
            energy_rating: None,
            reflection: None,
            source: BlockSource::Local,
            external_id: None,
        };
        let session = FocusSession {
            id: FocusSessionId::new(),
            block_id: None,
            task_id: None,
            status: FocusSessionStatus::Ended,
            started_at: ts("2026-12-10T22:00:00.000Z"),
            planned_duration_ms: None,
            pauses: vec![],
            ended_at: None,
            actual_focus_duration_ms: Some(30 * 60_000),
            pomodoro: None,
            duration_offset_ms: 0,
            focus_quality: None,
            label: None,
            assessment: None,
            energy_rating: None,
            reflection: None,
            task_finished: None,
            summary_dismissed_at: None,
            block_end_dismissed: false,
            occurrence_date: None,
        };
        let recap = season_recap(SeasonRecapInput {
            season: &season,
            goals: &[goal],
            tasks: &[],
            milestones: &[],
            blocks: &[block],
            focus_sessions: &[session],
        });
        assert_eq!(recap.focus_sessions, 1);
        assert_eq!(recap.focus_minutes, 30);
        assert_eq!(recap.blocks_completed, 1);
    }

    #[test]
    fn goal_share_uses_the_rounded_goal_minutes() {
        let now = ts("2026-12-26T12:00:00.000Z");
        let season = make_season(|s| {
            s.start_date = dk("2026-12-01");
            s.end_date = dk("2026-12-31");
        });
        let goal = make_goal("Ship", GoalKind::Season, 0, &now);
        let session = FocusSession {
            id: FocusSessionId::new(),
            block_id: None,
            task_id: None,
            status: FocusSessionStatus::Ended,
            started_at: ts("2026-12-10T22:00:00.000Z"),
            planned_duration_ms: None,
            pauses: vec![],
            ended_at: None,
            actual_focus_duration_ms: Some(30_000),
            pomodoro: None,
            duration_offset_ms: 0,
            focus_quality: None,
            label: None,
            assessment: None,
            energy_rating: None,
            reflection: None,
            task_finished: None,
            summary_dismissed_at: None,
            block_end_dismissed: false,
            occurrence_date: None,
        };
        // Attach the session to the goal through a completed block.
        let block = Block {
            id: crate::ids::BlockId::new(),
            title: "Work".into(),
            notes: String::new(),
            block_type: BlockType::Task,
            start_time: crate::date::timestamp_for(&dk("2026-12-10"), 14.0 * 60.0),
            end_time: crate::date::timestamp_for(&dk("2026-12-10"), 15.0 * 60.0),
            goal_id: Some(goal.id),
            task_id: None,
            is_completed: false,
            is_all_day: false,
            ritual: None,
            recurrence: None,
            recurrence_exceptions: vec![],
            excluded_from_focus_score: false,
            energy_rating: None,
            reflection: None,
            source: BlockSource::Local,
            external_id: None,
        };
        let mut session = session;
        session.block_id = Some(block.id);
        let recap = season_recap(SeasonRecapInput {
            season: &season,
            goals: &[goal],
            tasks: &[],
            milestones: &[],
            blocks: &[block],
            focus_sessions: &[session],
        });
        assert_eq!(recap.goals[0].minutes, 1);
        assert_eq!(recap.goals[0].share, 2.0);
    }

    #[test]
    fn ramble_parsing_handles_crlf_and_trailing_punctuation_like_typescript() {
        let drafts = draft_goals_from_ramble("Run a half marathon\r\nRead 12 books", &[]);
        let names: Vec<&str> = drafts.iter().map(|draft| draft.name.as_str()).collect();
        assert_eq!(names, vec!["Run a half marathon", "Read 12 books"]);

        let drafts = draft_goals_from_ramble("Ship it! ", &[]);
        assert_eq!(drafts[0].name, "Ship it!");
        let drafts = draft_goals_from_ramble("Ship it!", &[]);
        assert_eq!(drafts[0].name, "Ship it");
    }
}
