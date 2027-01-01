//! Compass assessments and energy insights (port of `packages/core/src/compass.ts`).

use crate::block_editing::{create_block, find_free_slot, CreateBlockInput};
use crate::coach::{compute_coach_read, load_coach_context_at, CoachContext, CoachRead};
use crate::date::{add_days, date_key_of_timestamp, start_of_week_on};
use crate::domain::{
    Block, BlockType, CompassActionType, CompassAnswer, CompassAssessment,
    CompassGoalLine, CompassGoalStatus, CompassRecommendation, CompassRecommendationStatus, DateKey,
    EnergyRating, FocusSession, FocusSessionStatus, Goal, GoalKind, Task,
};
use crate::error::Result;
use crate::ids::{CompassAssessmentId, CompassRecommendationId, GoalId as GoalIdAlias, TaskId};
use crate::tasks::{create_milestone, create_task, goal_progress, next_order, sort_goals, sort_tasks};
use std::str::FromStr;
use chrono::{Timelike, Local};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EnergyPatternKind {
    Contrast,
    Consistency,
    Timing,
    Duration,
}

#[derive(Clone, Debug, PartialEq)]
pub struct EnergyPattern {
    pub kind: EnergyPatternKind,
    pub polarity: EnergyRating,
    pub claim: String,
    pub receipt: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct EnergyGoalTime {
    pub goal_id: Option<GoalIdAlias>,
    pub goal_name: String,
    pub color: String,
    pub minutes: u32,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct EnergyCounts {
    pub energizing: u32,
    pub draining: u32,
    pub total: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct EnergyInsights {
    pub energizers: Vec<String>,
    pub drainers: Vec<String>,
    pub patterns: Vec<EnergyPattern>,
    pub time_distribution: Vec<EnergyGoalTime>,
    pub counts: EnergyCounts,
    pub has_data: bool,
}

#[derive(Clone, Debug)]
pub struct EnergyInsightInput<'a> {
    pub blocks: &'a [Block],
    pub focus_sessions: &'a [FocusSession],
    pub goals: &'a [Goal],
    pub tasks: &'a [Task],
    pub today_key: DateKey,
    pub range_days: Option<u32>,
}

#[derive(Clone, Debug)]
struct RatingEntry {
    title: String,
    polarity: EnergyRating,
    start_minutes: f64,
    duration_minutes: f64,
    goal_id: Option<GoalIdAlias>,
    goal_name: Option<String>,
}

fn minutes_of_timestamp(timestamp: &crate::domain::Timestamp) -> f64 {
    let local = timestamp.to_datetime().with_timezone(&Local);
    local.hour() as f64 * 60.0 + local.minute() as f64
}

fn format_minutes_label(minutes: f64) -> String {
    let total = ((minutes.round() as i64 % 1440) + 1440) % 1440;
    format!("{:02}:{:02}", total / 60, total % 60)
}

fn rating_entries(input: &EnergyInsightInput<'_>) -> Vec<RatingEntry> {
    let range_days = input.range_days.unwrap_or(30);
    let start_key = add_days(&input.today_key, -(range_days as i64 - 1));
    let block_by_id: HashMap<String, &Block> = input.blocks.iter().map(|b| (b.id.to_string(), b)).collect();
    let task_by_id: HashMap<String, &Task> = input.tasks.iter().map(|t| (t.id.to_string(), t)).collect();
    let goal_by_id: HashMap<String, &Goal> = input.goals.iter().map(|g| (g.id.to_string(), g)).collect();
    let mut entries: Vec<RatingEntry> = Vec::new();
    let mut covered: HashSet<String> = HashSet::new();
    for session in input.focus_sessions {
        if session.status != FocusSessionStatus::Ended || session.energy_rating.is_none() {
            continue;
        }
        let block: Option<&Block> = session.block_id.as_ref().and_then(|id| block_by_id.get(&id.to_string()).copied());
        let task: Option<&Task> = session.task_id.as_ref().and_then(|id| task_by_id.get(&id.to_string()).copied());
        let at = &session.started_at;
        let date_key = date_key_of_timestamp(at);
        if date_key < start_key || date_key > input.today_key {
            continue;
        }
        let goal_id = block
            .and_then(|b| b.goal_id.clone())
            .or_else(|| task.and_then(|t| t.goal_id.clone()));
        let goal: Option<&Goal> = goal_id.as_ref().and_then(|id| goal_by_id.get(&id.to_string()).copied());
        let title = block
            .map(|b| b.title.trim().to_string())
            .filter(|t| !t.is_empty())
            .or_else(|| task.map(|t| t.title.trim().to_string()).filter(|t: &String| !t.is_empty()))
            .or_else(|| session.label.as_deref().map(str::trim).filter(|t| !t.is_empty()).map(str::to_string))
            .unwrap_or_else(|| "Focus session".to_string());
        if let Some(block) = block {
            covered.insert(format!("{}:{}", block.id, date_key));
        }
        entries.push(RatingEntry {
            title,
            polarity: session.energy_rating.unwrap(),
            start_minutes: minutes_of_timestamp(at),
            duration_minutes: (session.actual_focus_duration_ms.unwrap_or(0) as f64 / 60_000.0).round(),
            goal_id,
            goal_name: goal.map(|g| g.name.clone()),
        });
    }
    for occurrence in crate::recurrence::expand_blocks(input.blocks, &start_key, &input.today_key) {
        let block = &occurrence.block;
        let Some(polarity) = block.energy_rating else { continue; };
        if block.is_all_day || covered.contains(&format!("{}:{}", block.id, occurrence.date_key)) {
            continue;
        }
        if occurrence.date_key < start_key || occurrence.date_key > input.today_key {
            continue;
        }
        let goal: Option<&Goal> = block.goal_id.as_ref().and_then(|id| goal_by_id.get(&id.to_string()).copied());
        entries.push(RatingEntry {
            title: if block.title.trim().is_empty() { "Block".to_string() } else { block.title.trim().to_string() },
            polarity,
            start_minutes: occurrence.start_minutes,
            duration_minutes: (occurrence.end_minutes - occurrence.start_minutes).max(0.0),
            goal_id: block.goal_id.clone(),
            goal_name: goal.map(|g| g.name.clone()),
        });
    }
    entries
}

fn rank_titles(list: &[RatingEntry]) -> Vec<String> {
    let mut counts: HashMap<&str, u32> = HashMap::new();
    for entry in list {
        *counts.entry(entry.title.as_str()).or_insert(0) += 1;
    }
    let mut ranked: Vec<(&str, u32)> = counts.into_iter().collect();
    ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(b.0)));
    ranked.into_iter().take(4).map(|(title, _)| title.to_string()).collect()
}

pub fn compute_energy_insights(input: &EnergyInsightInput<'_>) -> EnergyInsights {
    let entries = rating_entries(input);
    let energizing: Vec<&RatingEntry> = entries.iter().filter(|e| e.polarity == EnergyRating::Energizing).collect();
    let draining: Vec<&RatingEntry> = entries.iter().filter(|e| e.polarity == EnergyRating::Draining).collect();
    let energizers = rank_titles(&energizing.iter().map(|e| (*e).clone()).collect::<Vec<_>>());
    let drainers = rank_titles(&draining.iter().map(|e| (*e).clone()).collect::<Vec<_>>());
    let mut patterns: Vec<EnergyPattern> = Vec::new();

    let mut by_title: HashMap<&str, Vec<&RatingEntry>> = HashMap::new();
    for entry in &entries {
        by_title.entry(entry.title.as_str()).or_default().push(entry);
    }
    let mut titles: Vec<(&str, Vec<&RatingEntry>)> = by_title.into_iter().collect();
    titles.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then_with(|| a.0.cmp(b.0)));
    for (title, list) in &titles {
        if list.len() < 2 {
            continue;
        }
        let polarity = list[0].polarity;
        if !list.iter().all(|e| e.polarity == polarity) {
            continue;
        }
        patterns.push(EnergyPattern {
            kind: EnergyPatternKind::Consistency,
            polarity,
            claim: format!(
                "“{title}” {}",
                if polarity == EnergyRating::Energizing { "reliably gives you energy" } else { "reliably drains you" }
            ),
            receipt: format!(
                "You rated it {} {} of {} times.",
                if polarity == EnergyRating::Energizing { "energizing" } else { "draining" },
                list.len(),
                list.len()
            ),
        });
        break;
    }

    let noon = 12.0 * 60.0;
    let morning_energizing = energizing.iter().filter(|e| e.start_minutes < noon).count();
    let afternoon_energizing = energizing.len() - morning_energizing;
    let morning_draining = draining.iter().filter(|e| e.start_minutes < noon).count();
    let afternoon_draining = draining.len() - morning_draining;
    if !energizing.is_empty() {
        let was = if energizing.len() == 1 { "rating was" } else { "ratings were" };
        if morning_energizing > afternoon_energizing {
            patterns.push(EnergyPattern {
                kind: EnergyPatternKind::Timing,
                polarity: EnergyRating::Energizing,
                claim: "Mornings give you energy".into(),
                receipt: format!("{morning_energizing} of your {} energizing {was} before noon.", energizing.len()),
            });
        } else if afternoon_energizing > morning_energizing {
            patterns.push(EnergyPattern {
                kind: EnergyPatternKind::Timing,
                polarity: EnergyRating::Energizing,
                claim: "Afternoons give you energy".into(),
                receipt: format!("{afternoon_energizing} of your {} energizing {was} after noon.", energizing.len()),
            });
        }
    }
    if !draining.is_empty() {
        let was = if draining.len() == 1 { "rating was" } else { "ratings were" };
        if afternoon_draining > morning_draining {
            patterns.push(EnergyPattern {
                kind: EnergyPatternKind::Timing,
                polarity: EnergyRating::Draining,
                claim: "Afternoons drain you".into(),
                receipt: format!("{afternoon_draining} of your {} draining {was} after noon.", draining.len()),
            });
        } else if morning_draining > afternoon_draining {
            patterns.push(EnergyPattern {
                kind: EnergyPatternKind::Timing,
                polarity: EnergyRating::Draining,
                claim: "Mornings drain you".into(),
                receipt: format!("{morning_draining} of your {} draining {was} before noon.", draining.len()),
            });
        }
    }

    if energizing.len() >= 2 && draining.len() >= 2 {
        let average = |list: &[&RatingEntry]| -> f64 {
            list.iter().map(|e| e.duration_minutes).sum::<f64>() / list.len() as f64
        };
        let energizing_avg = average(&energizing).round() as i64;
        let draining_avg = average(&draining).round() as i64;
        if draining_avg - energizing_avg >= 15 {
            patterns.push(EnergyPattern {
                kind: EnergyPatternKind::Duration,
                polarity: EnergyRating::Draining,
                claim: "Longer blocks drain you".into(),
                receipt: format!("Draining blocks average {draining_avg} min vs {energizing_avg} min for energizing ones."),
            });
        } else if energizing_avg - draining_avg >= 15 {
            patterns.push(EnergyPattern {
                kind: EnergyPatternKind::Duration,
                polarity: EnergyRating::Energizing,
                claim: "Longer blocks give you energy".into(),
                receipt: format!("Energizing blocks average {energizing_avg} min vs {draining_avg} min for draining ones."),
            });
        }
    }

    // Insertion-ordered map so tied goal counts keep first-seen order, as the TypeScript Map does.
    let mut goal_polarity: Vec<(String, (String, u32, u32))> = Vec::new();
    for entry in &entries {
        let (Some(goal_id), Some(goal_name)) = (&entry.goal_id, &entry.goal_name) else { continue; };
        let key = goal_id.to_string();
        let current = match goal_polarity.iter_mut().find(|(k, _)| *k == key) {
            Some((_, value)) => value,
            None => {
                goal_polarity.push((key, (goal_name.clone(), 0, 0)));
                &mut goal_polarity.last_mut().unwrap().1
            }
        };
        if entry.polarity == EnergyRating::Energizing {
            current.1 += 1;
        } else {
            current.2 += 1;
        }
    }
    let mut energizing_goals: Vec<&(String, u32, u32)> =
        goal_polarity.iter().map(|(_, v)| v).filter(|g| g.1 > g.2).collect();
    energizing_goals.sort_by(|a, b| b.1.cmp(&a.1));
    let mut draining_goals: Vec<&(String, u32, u32)> =
        goal_polarity.iter().map(|(_, v)| v).filter(|g| g.2 > g.1).collect();
    draining_goals.sort_by(|a, b| b.2.cmp(&a.2));
    if let (Some(energizing_goal), Some(draining_goal)) = (energizing_goals.first(), draining_goals.first()) {
        if energizing_goal.0 != draining_goal.0 {
            patterns.insert(0, EnergyPattern {
                kind: EnergyPatternKind::Contrast,
                polarity: EnergyRating::Energizing,
                claim: format!("“{}” gives you energy while “{}” drains you", energizing_goal.0, draining_goal.0),
                receipt: format!(
                    "You rated {} energizing {} in “{}” and {} draining {} in “{}”.",
                    energizing_goal.1,
                    if energizing_goal.1 == 1 { "block" } else { "blocks" },
                    energizing_goal.0,
                    draining_goal.2,
                    if draining_goal.2 == 1 { "block" } else { "blocks" },
                    draining_goal.0
                ),
            });
        }
    }

    let start_key = add_days(&input.today_key, -(input.range_days.unwrap_or(30) as i64 - 1));
    let mut goal_minutes: Vec<(Option<GoalIdAlias>, EnergyGoalTime)> = Vec::new();
    for occurrence in crate::recurrence::expand_blocks(input.blocks, &start_key, &input.today_key) {
        let block = &occurrence.block;
        if !block.is_completed
            || block.is_all_day
            || block.block_type == BlockType::Protected
            || block.block_type == BlockType::Ritual
            || block.excluded_from_focus_score
        {
            continue;
        }
        if occurrence.date_key < start_key || occurrence.date_key > input.today_key {
            continue;
        }
        let minutes = (occurrence.end_minutes - occurrence.start_minutes).max(0.0);
        if minutes == 0.0 {
            continue;
        }
        let goal = block.goal_id.as_ref().and_then(|id| input.goals.iter().find(|g| &g.id == id));
        let key = goal.map(|g| g.id.clone());
        let current = match goal_minutes.iter_mut().find(|(k, _)| *k == key) {
            Some((_, value)) => value,
            None => {
                goal_minutes.push((key, EnergyGoalTime {
                    goal_id: goal.map(|g| g.id.clone()),
                    goal_name: goal.map(|g| g.name.clone()).unwrap_or_else(|| "No goal".to_string()),
                    color: goal.map(|g| g.color.clone()).unwrap_or_else(|| "gray".to_string()),
                    minutes: 0,
                }));
                &mut goal_minutes.last_mut().unwrap().1
            }
        };
        current.minutes += minutes as u32;
    }
    let mut time_distribution: Vec<EnergyGoalTime> = goal_minutes.into_iter().map(|(_, v)| v).collect();
    time_distribution.sort_by(|a, b| b.minutes.cmp(&a.minutes));

    EnergyInsights {
        energizers,
        drainers,
        patterns: patterns.into_iter().take(4).collect(),
        time_distribution,
        counts: EnergyCounts {
            energizing: energizing.len() as u32,
            draining: draining.len() as u32,
            total: entries.len() as u32,
        },
        has_data: !entries.is_empty(),
    }
}

#[derive(Clone, Debug)]
struct RecommendationDraft {
    action_type: CompassActionType,
    title: String,
    detail: String,
    payload: serde_json::Map<String, serde_json::Value>,
}

fn compass_goal_lines(ctx: &CoachContext) -> Vec<CompassGoalLine> {
    compute_coach_read(ctx)
        .goal_lines
        .into_iter()
        .map(|line| CompassGoalLine {
            goal_id: line.goal_id,
            goal_name: line.goal_name,
            color: line.color,
            status: match line.status {
                crate::coach::CoachGoalLineStatus::OnTrack => CompassGoalStatus::OnTrack,
                crate::coach::CoachGoalLineStatus::NeedsAttention => CompassGoalStatus::NeedsAttention,
                crate::coach::CoachGoalLineStatus::OffTrack => CompassGoalStatus::OffTrack,
            },
            progress: line.progress as u8,
            text: line.text,
        })
        .collect()
}

fn build_recommendation_drafts(
    ctx: &CoachContext,
    read: &CoachRead,
    energy: &EnergyInsights,
    recent_journal_count: usize,
) -> Vec<RecommendationDraft> {
    let mut drafts: Vec<RecommendationDraft> = Vec::new();
    let archived_goal_ids: HashSet<&GoalIdAlias> = ctx.goals.iter().filter(|g| g.archived).map(|g| &g.id).collect();
    let tomorrow = add_days(&ctx.today_key, 1);
    let horizon = add_days(&ctx.today_key, 60);
    let scheduled_task_ids: HashSet<TaskId> = crate::recurrence::expand_blocks(&ctx.blocks, &ctx.today_key, &horizon)
        .iter()
        .filter_map(|o| o.block.task_id.clone())
        .collect();
    let unscheduled = sort_tasks(
        &ctx.tasks
            .iter()
            .filter(|t| {
                t.completed_at.is_none()
                    && !t.is_habit
                    && !scheduled_task_ids.contains(&t.id)
                    && t.goal_id.as_ref().map_or(true, |id| !archived_goal_ids.contains(id))
            })
            .cloned()
            .collect::<Vec<_>>(),
    )
    .into_iter()
    .next();
    if let Some(task) = unscheduled {
        let duration = task.estimated_minutes.unwrap_or(60).clamp(30, 240) as f64;
        let start = find_free_slot(&ctx.blocks, &tomorrow, duration, 9.0 * 60.0);
        drafts.push(RecommendationDraft {
            action_type: CompassActionType::ScheduleTask,
            title: format!("Schedule “{}”", task.title),
            detail: format!(
                "It has no block yet. I’ll hold {tomorrow} {}–{} for it.",
                format_minutes_label(start),
                format_minutes_label(start + duration)
            ),
            payload: serde_json::Map::from_iter([
                ("taskId".into(), serde_json::json!(task.id.to_string())),
                ("dateKey".into(), serde_json::json!(tomorrow.as_str())),
                ("startMinutes".into(), serde_json::json!(start)),
                ("durationMinutes".into(), serde_json::json!(duration)),
            ]),
        });
    }

    let mut draining_occurrences: Vec<_> = crate::recurrence::expand_blocks(
        &ctx.blocks,
        &ctx.today_key,
        &add_days(&ctx.today_key, 7),
    )
    .into_iter()
    .filter(|o| {
        !o.block.is_all_day
            && !o.block.is_completed
            && o.block.block_type != BlockType::Protected
            && o.block.energy_rating == Some(EnergyRating::Draining)
            && o.end_minutes < 1440.0 - 15.0
    })
    .collect();
    draining_occurrences.sort_by(|a, b| {
        a.date_key
            .as_str()
            .cmp(b.date_key.as_str())
            .then_with(|| a.start_minutes.partial_cmp(&b.start_minutes).unwrap_or(std::cmp::Ordering::Equal))
    });
    if let Some(occurrence) = draining_occurrences.first() {
        drafts.push(RecommendationDraft {
            action_type: CompassActionType::EditBlock,
            title: format!("Add a reset after “{}”", occurrence.block.title),
            detail: format!(
                "You rated it draining. I’ll hold a 15-minute protected break right after it on {}.",
                occurrence.date_key
            ),
            payload: serde_json::Map::from_iter([
                ("blockId".into(), serde_json::json!(occurrence.block.id.to_string())),
                ("dateKey".into(), serde_json::json!(occurrence.date_key.as_str())),
                ("startMinutes".into(), serde_json::json!(occurrence.end_minutes)),
                ("durationMinutes".into(), serde_json::json!(15)),
                ("title".into(), serde_json::json!("Reset")),
            ]),
        });
    }

    let season_goals = sort_goals(
        &ctx.goals
            .iter()
            .filter(|g| g.kind == GoalKind::Season && !g.archived)
            .cloned()
            .collect::<Vec<_>>(),
    );
    let empty_goal = season_goals.iter().find(|goal| {
        let progress = goal_progress(goal.id, &ctx.tasks, &ctx.milestones, &ctx.today_key);
        progress.total_tasks + progress.total_milestones == 0
    });
    if let Some(goal) = empty_goal {
        drafts.push(RecommendationDraft {
            action_type: CompassActionType::AddTask,
            title: format!("Add a first task to “{}”", goal.name),
            detail: "This goal has no tasks or milestones yet. Start with one small step.".into(),
            payload: serde_json::Map::from_iter([
                ("title".into(), serde_json::json!(format!("First step for {}", goal.name))),
                ("goalId".into(), serde_json::json!(goal.id.to_string())),
            ]),
        });
    }

    let struggling = read
        .goal_lines
        .iter()
        .find(|line| line.status != crate::coach::CoachGoalLineStatus::OnTrack && Some(&line.goal_id) != empty_goal.map(|g| &g.id));
    if let Some(line) = struggling {
        drafts.push(RecommendationDraft {
            action_type: CompassActionType::RefineGoal,
            title: format!("Add a milestone to “{}”", line.goal_name),
            detail: format!("It’s {}% done. Break the next step into a milestone you can check off.", line.progress),
            payload: serde_json::Map::from_iter([
                ("goalId".into(), serde_json::json!(line.goal_id.to_string())),
                ("title".into(), serde_json::json!(format!("Next milestone for {}", line.goal_name))),
            ]),
        });
    }

    let reflection = RecommendationDraft {
        action_type: CompassActionType::CaptureReflection,
        title: "Capture a reflection".into(),
        detail: "Write two sentences on what gave and drained your energy this week.".into(),
        payload: serde_json::Map::new(),
    };
    if !energy.has_data {
        drafts.push(RecommendationDraft {
            action_type: CompassActionType::Other,
            title: "Rate your focus sessions".into(),
            detail: "After a few ratings I can show what gives and drains your energy.".into(),
            payload: serde_json::Map::new(),
        });
    }
    if recent_journal_count == 0 {
        drafts.push(reflection.clone());
    }
    if drafts.is_empty() {
        drafts.push(reflection);
    }
    drafts.into_iter().take(5).collect()
}

pub fn generate_compass_assessment(store: &crate::store::LocalStore, now: &crate::domain::Timestamp) -> Result<CompassAssessment> {
    let ctx = load_coach_context_at(store, now)?;
    let read = compute_coach_read(&ctx);
    let energy = compute_energy_insights(&EnergyInsightInput {
        blocks: &ctx.blocks,
        focus_sessions: &ctx.focus_sessions,
        goals: &ctx.goals,
        tasks: &ctx.tasks,
        today_key: ctx.today_key.clone(),
        range_days: None,
    });
    let journal_entries = store.journal_entries.list()?;
    let recent_cutoff = add_days(&ctx.today_key, -6);
    let recent_journal_count = journal_entries
        .iter()
        .filter(|entry| entry.date >= recent_cutoff && entry.date <= ctx.today_key)
        .count();
    let goal_lines = compass_goal_lines(&ctx);
    let mut summary_parts = vec![read.label.clone()];
    if energy.has_data {
        summary_parts.push(format!(
            "{} energizing vs {} draining ratings.",
            energy.counts.energizing, energy.counts.draining
        ));
    } else {
        summary_parts.push("Rate how focus sessions feel to unlock energy insights.".into());
    }
    let top_goal = goal_lines
        .iter()
        .fold(None::<&CompassGoalLine>, |best, line| match best {
            Some(b) if b.progress >= line.progress => Some(b),
            _ => Some(line),
        });
    if let Some(goal) = top_goal {
        summary_parts.push(format!("Most progress: “{}” ({}%).", goal.goal_name, goal.progress));
    }
    let energy_answer = if energy.has_data {
        let mut parts: Vec<String> = Vec::new();
        if !energy.energizers.is_empty() {
            parts.push(format!("Gives you energy: {}.", energy.energizers.join(", ")));
        }
        if !energy.drainers.is_empty() {
            parts.push(format!("Drains your energy: {}.", energy.drainers.join(", ")));
        }
        parts.join(" ").trim().to_string()
    } else {
        "No energy ratings yet. Rate a focus session to see what gives and drains you.".into()
    };
    let drafts = build_recommendation_drafts(&ctx, &read, &energy, recent_journal_count);
    let assessment = CompassAssessment {
        id: CompassAssessmentId::new(),
        date: ctx.today_key.clone(),
        week: start_of_week_on(&ctx.today_key, ctx.week_starts_on),
        season_id: ctx.season.as_ref().map(|s| s.id.clone()),
        summary: summary_parts.join(" "),
        answers: vec![
            CompassAnswer { question: "How's my week going?".into(), answer: format!("{} — {}", read.label, read.summary) },
            CompassAnswer { question: "Where is your energy going?".into(), answer: energy_answer },
            CompassAnswer {
                question: "What should you protect?".into(),
                answer: match top_goal {
                    Some(goal) => format!("Protect “{}” ({}% done) with one block tomorrow.", goal.goal_name, goal.progress),
                    None => "Add a season goal so I can tell what to protect.".into(),
                },
            },
        ],
        goal_lines,
        recommendations: drafts
            .into_iter()
            .map(|draft| CompassRecommendation {
                id: CompassRecommendationId::new(),
                action_type: draft.action_type,
                title: draft.title,
                detail: draft.detail,
                status: CompassRecommendationStatus::Pending,
                payload: draft.payload,
                response: None,
                settled_at: None,
            })
            .collect(),
        created_at: now.clone(),
    };
    store.compass_assessments.save(&assessment)?;
    Ok(assessment)
}

pub fn list_compass_assessments(store: &crate::store::LocalStore) -> Result<Vec<CompassAssessment>> {
    let mut assessments = store.compass_assessments.list()?;
    assessments.sort_by(|a, b| {
        b.created_at
            .as_str()
            .cmp(a.created_at.as_str())
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    Ok(assessments)
}

pub fn latest_compass_assessment(store: &crate::store::LocalStore) -> Result<Option<CompassAssessment>> {
    Ok(list_compass_assessments(store)?.into_iter().next())
}

pub fn active_compass_recommendations(store: &crate::store::LocalStore) -> Result<Vec<CompassRecommendation>> {
    Ok(latest_compass_assessment(store)?
        .map(|assessment| {
            assessment
                .recommendations
                .into_iter()
                .filter(|r| r.status == CompassRecommendationStatus::Pending)
                .collect()
        })
        .unwrap_or_default())
}

#[derive(Clone, Debug, PartialEq)]
pub struct SettleCompassResult {
    pub applied: bool,
    pub message: String,
    pub assessment: Option<CompassAssessment>,
}

fn settle(
    assessment: &CompassAssessment,
    recommendation_id: &str,
    status: Option<CompassRecommendationStatus>,
    response: Option<String>,
    settled_at: Option<crate::domain::Timestamp>,
) -> CompassAssessment {
    let mut next = assessment.clone();
    for recommendation in next.recommendations.iter_mut() {
        if recommendation.id.to_string() == recommendation_id {
            if let Some(status) = status {
                recommendation.status = status;
            }
            recommendation.response = response.clone();
            recommendation.settled_at = settled_at.clone();
        }
    }
    next
}

fn payload_str(payload: &serde_json::Map<String, serde_json::Value>, key: &str) -> Option<String> {
    payload.get(key).and_then(|v| v.as_str()).map(str::to_string)
}

pub fn apply_compass_recommendation(
    store: &crate::store::LocalStore,
    assessment_id: &str,
    recommendation_id: &str,
    now: &crate::domain::Timestamp,
) -> Result<SettleCompassResult> {
    let Some(assessment) = store.compass_assessments.get(assessment_id)? else {
        return Ok(SettleCompassResult { applied: false, message: "That assessment is no longer available.".into(), assessment: None });
    };
    let Some(recommendation) = assessment.recommendations.iter().find(|r| r.id.to_string() == recommendation_id) else {
        return Ok(SettleCompassResult { applied: false, message: "That recommendation is no longer available.".into(), assessment: Some(assessment) });
    };
    if recommendation.status != CompassRecommendationStatus::Pending {
        return Ok(SettleCompassResult { applied: false, message: "This step was already settled.".into(), assessment: Some(assessment) });
    }
    let payload = &recommendation.payload;
    let message = match recommendation.action_type {
        CompassActionType::ScheduleTask => {
            let (Some(task_id), Some(date_key), Some(start)) = (
                payload_str(payload, "taskId"),
                payload_str(payload, "dateKey").and_then(|d| DateKey::new(d).ok()),
                payload.get("startMinutes").and_then(|v| v.as_f64()),
            ) else {
                return Ok(SettleCompassResult { applied: false, message: "That task is no longer available.".into(), assessment: Some(assessment) });
            };
            let duration = payload.get("durationMinutes").and_then(|v| v.as_f64()).unwrap_or(60.0);
            let Some(task) = store.tasks.get(&task_id)? else {
                return Ok(SettleCompassResult { applied: false, message: "That task is no longer available.".into(), assessment: Some(assessment) });
            };
            let block = create_block(CreateBlockInput {
                title: task.title.clone(),
                date_key: date_key.clone(),
                start_minutes: start,
                end_minutes: start + duration,
                block_type: Some(if task.is_habit { BlockType::Habit } else { BlockType::Task }),
                goal_id: task.goal_id.clone(),
                task_id: Some(task.id),
                ..Default::default()
            });
            store.blocks.save(&block)?;
            format!("Scheduled “{}” on {date_key}.", task.title)
        }
        CompassActionType::AddTask => {
            let Some(title) = payload_str(payload, "title").map(|t| t.trim().to_string()).filter(|t| !t.is_empty()) else {
                return Ok(SettleCompassResult { applied: false, message: "That task has no title.".into(), assessment: Some(assessment) });
            };
            let goal_id = payload_str(payload, "goalId").and_then(|g| GoalIdAlias::from_str(&g).ok());
            let existing = store.tasks.list()?;
            let order = next_order(existing.iter().filter(|t| t.goal_id == goal_id).map(|t| t.order));
            let task = create_task(crate::tasks::CreateTaskInput {
                title: title.clone(),
                goal_id,
                order: Some(order),
                now: Some(now.clone()),
                ..Default::default()
            });
            store.tasks.save(&task)?;
            format!("Added “{title}” to your tasks.")
        }
        CompassActionType::EditBlock => {
            let (Some(date_key), Some(start)) = (
                payload_str(payload, "dateKey").and_then(|d| DateKey::new(d).ok()),
                payload.get("startMinutes").and_then(|v| v.as_f64()),
            ) else {
                return Ok(SettleCompassResult { applied: false, message: "That block is no longer available.".into(), assessment: Some(assessment) });
            };
            let duration = payload.get("durationMinutes").and_then(|v| v.as_f64()).unwrap_or(15.0);
            let title = payload_str(payload, "title")
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .unwrap_or_else(|| "Reset".into());
            let block = create_block(CreateBlockInput {
                title: title.clone(),
                date_key: date_key.clone(),
                start_minutes: start,
                end_minutes: start + duration,
                block_type: Some(BlockType::Protected),
                excluded_from_focus_score: true,
                ..Default::default()
            });
            store.blocks.save(&block)?;
            format!("Added “{title}” on {date_key} at {}.", format_minutes_label(start))
        }
        CompassActionType::RefineGoal => {
            let (Some(goal_id), Some(title)) = (
                payload_str(payload, "goalId").and_then(|g| GoalIdAlias::from_str(&g).ok()),
                payload_str(payload, "title").map(|t| t.trim().to_string()).filter(|t| !t.is_empty()),
            ) else {
                return Ok(SettleCompassResult { applied: false, message: "That goal is no longer available.".into(), assessment: Some(assessment) });
            };
            let Some(goal) = store.goals.get(&goal_id.to_string())? else {
                return Ok(SettleCompassResult { applied: false, message: "That goal is no longer available.".into(), assessment: Some(assessment) });
            };
            let existing = store.milestones.list()?;
            let order = next_order(existing.iter().filter(|m| m.goal_id == goal_id).map(|m| m.order));
            let milestone = create_milestone(crate::tasks::CreateMilestoneInput {
                goal_id,
                title: title.clone(),
                due_date: None,
                completed_at: None,
                order,
                now: Some(now.clone()),
            });
            store.milestones.save(&milestone)?;
            format!("Added milestone “{title}” to “{}”.", goal.name)
        }
        CompassActionType::CaptureReflection => {
            return Ok(SettleCompassResult { applied: false, message: "Write a short reflection first.".into(), assessment: Some(assessment) });
        }
        CompassActionType::Other => "Marked as done.".into(),
    };
    let updated = settle(
        &assessment,
        recommendation_id,
        Some(CompassRecommendationStatus::Applied),
        Some(message.clone()),
        Some(now.clone()),
    );
    store.compass_assessments.save(&updated)?;
    Ok(SettleCompassResult { applied: true, message, assessment: Some(updated) })
}

pub fn dismiss_compass_recommendation(
    store: &crate::store::LocalStore,
    assessment_id: &str,
    recommendation_id: &str,
    reason: Option<&str>,
    now: &crate::domain::Timestamp,
) -> Result<Option<CompassAssessment>> {
    let Some(assessment) = store.compass_assessments.get(assessment_id)? else {
        return Ok(None);
    };
    let updated = settle(
        &assessment,
        recommendation_id,
        Some(CompassRecommendationStatus::Dismissed),
        reason.map(|r| r.trim().to_string()).filter(|r| !r.is_empty()),
        Some(now.clone()),
    );
    store.compass_assessments.save(&updated)?;
    Ok(Some(updated))
}

pub fn answer_compass_recommendation(
    store: &crate::store::LocalStore,
    assessment_id: &str,
    recommendation_id: &str,
    answer: &str,
    now: &crate::domain::Timestamp,
) -> Result<SettleCompassResult> {
    let Some(assessment) = store.compass_assessments.get(assessment_id)? else {
        return Ok(SettleCompassResult { applied: false, message: "That assessment is no longer available.".into(), assessment: None });
    };
    let Some(recommendation) = assessment.recommendations.iter().find(|r| r.id.to_string() == recommendation_id) else {
        return Ok(SettleCompassResult { applied: false, message: "That recommendation is no longer available.".into(), assessment: Some(assessment) });
    };
    let trimmed = answer.trim();
    if trimmed.is_empty() {
        return Ok(SettleCompassResult { applied: false, message: "Write a short reflection first.".into(), assessment: Some(assessment) });
    }
    if recommendation.action_type == CompassActionType::CaptureReflection {
        let mut input = crate::journal::CreateJournalEntryInput::new(trimmed);
        input.kind = Some(crate::domain::JournalEntryKind::Reflection);
        input.now = Some(now.clone());
        let entry = crate::journal::create_journal_entry(input)?;
        store.journal_entries.save(&entry)?;
        let updated = settle(
            &assessment,
            recommendation_id,
            Some(CompassRecommendationStatus::Applied),
            Some(trimmed.to_string()),
            Some(now.clone()),
        );
        store.compass_assessments.save(&updated)?;
        return Ok(SettleCompassResult {
            applied: true,
            message: "Reflection saved to your Journal.".into(),
            assessment: Some(updated),
        });
    }
    let updated = settle(&assessment, recommendation_id, None, Some(trimmed.to_string()), None);
    store.compass_assessments.save(&updated)?;
    Ok(SettleCompassResult { applied: true, message: "Answer saved.".into(), assessment: Some(updated) })
}
