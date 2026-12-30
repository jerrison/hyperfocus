//! Block creation, editing, moving, deleting, all-day conversion, visibility,
//! and contained moves (port of `blockEditing.ts`).

use crate::date::{
    add_days, date_key_of_timestamp, minutes_between, start_of_week,
    timestamp_for, timestamp_minutes_of_day, try_add_days,
};
use crate::domain::{
    Block, BlockSource, BlockType, CalendarSettings, DateKey, EnergyRating, ProtectedTimeScope,
    Ritual, Task, Timestamp, WeekStart,
};
use crate::ids::{BlockId, GoalId, TaskId};
use crate::recurrence::{
    count_occurrences_before, ensure_recurrence_includes_date, expand_block, expand_blocks, has_recurrence,
    matches_recurrence, normalize_recurrence_rule, parse_recurrence, recurrence_count,
    shift_contained_weekdays, shift_timestamp, split_block_occurrence, split_series_for_following,
    truncate_series_before, with_recurrence_count, weekday_of, RecurrenceFrequency, RecurrenceRule,
    SplitSeriesResult,
};
use crate::seasons::diff_days;
use crate::tasks::is_task_completed_on;
use std::collections::{HashMap, HashSet};

pub const RITUAL_BLOCK_DURATION_MINUTES: f64 = 30.0;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum RecurrenceScope {
    #[default]
    Occurrence,
    Following,
    Series,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct BlockMutation {
    pub save: Vec<Block>,
    pub delete: Vec<BlockId>,
}

impl BlockMutation {
    pub fn is_empty(&self) -> bool {
        self.save.is_empty() && self.delete.is_empty()
    }
}

#[derive(Clone, Debug)]
pub struct BlockMoveTarget {
    pub date_key: DateKey,
    pub start_minutes: f64,
    pub end_minutes: f64,
}

#[derive(Clone, Debug)]
pub struct CreateBlockInput {
    pub title: String,
    pub date_key: DateKey,
    pub start_minutes: f64,
    pub end_minutes: f64,
    pub block_type: Option<BlockType>,
    pub goal_id: Option<GoalId>,
    pub task_id: Option<TaskId>,
    pub notes: Option<String>,
    pub is_all_day: bool,
    pub ritual: Option<Ritual>,
    pub recurrence: Option<String>,
    pub excluded_from_focus_score: bool,
    pub is_completed: bool,
}

impl Default for CreateBlockInput {
    fn default() -> Self {
        Self {
            title: String::new(),
            date_key: crate::date::today_key(),
            start_minutes: 0.0,
            end_minutes: 0.0,
            block_type: None,
            goal_id: None,
            task_id: None,
            notes: None,
            is_all_day: false,
            ritual: None,
            recurrence: None,
            excluded_from_focus_score: false,
            is_completed: false,
        }
    }
}

pub fn create_block(input: CreateBlockInput) -> Block {
    let start = input.start_minutes.round().clamp(0.0, 1440.0 - 15.0);
    let end = input.end_minutes.round().clamp(start + 15.0, 1440.0);
    Block {
        id: BlockId::new(),
        title: input.title,
        notes: input.notes.unwrap_or_default(),
        block_type: input.block_type.unwrap_or(BlockType::Task),
        start_time: timestamp_for(&input.date_key, start),
        end_time: timestamp_for(&input.date_key, end),
        goal_id: input.goal_id,
        task_id: input.task_id,
        is_completed: input.is_completed,
        is_all_day: input.is_all_day,
        ritual: input.ritual,
        recurrence: input.recurrence,
        recurrence_exceptions: Vec::new(),
        excluded_from_focus_score: input.excluded_from_focus_score,
        energy_rating: None,
        reflection: None,
        source: BlockSource::Local,
        external_id: None,
    }
}

pub fn ritual_title(kind: Ritual) -> &'static str {
    match kind {
        Ritual::DailySync => "Daily sync",
        Ritual::WeeklySync => "Weekly sync",
    }
}

pub fn ritual_recurrence(kind: Ritual) -> &'static str {
    match kind {
        Ritual::DailySync => "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
        Ritual::WeeklySync => "FREQ=WEEKLY",
    }
}

pub fn create_ritual_block(kind: Ritual, date_key: &DateKey, start_minutes: f64) -> Block {
    let start = start_minutes
        .round()
        .clamp(0.0, 1440.0 - RITUAL_BLOCK_DURATION_MINUTES);
    create_block(CreateBlockInput {
        title: ritual_title(kind).to_string(),
        date_key: date_key.clone(),
        start_minutes: start,
        end_minutes: start + RITUAL_BLOCK_DURATION_MINUTES,
        block_type: Some(BlockType::Ritual),
        ritual: Some(kind),
        recurrence: Some(ritual_recurrence(kind).to_string()),
        excluded_from_focus_score: true,
        ..Default::default()
    })
}

pub fn duplicate_block_to_next_day(block: &Block, occurrence_date: &DateKey) -> Block {
    let occurrence = expand_block(block, occurrence_date, occurrence_date)
        .into_iter()
        .find(|item| item.block.id == block.id);
    let start_minutes = occurrence
        .as_ref()
        .map(|item| item.start_minutes)
        .unwrap_or_else(|| timestamp_minutes_of_day(&block.start_time));
    let end_minutes = occurrence
        .as_ref()
        .map(|item| item.end_minutes)
        .unwrap_or_else(|| {
            start_minutes + minutes_between(&block.start_time, &block.end_time).max(15.0)
        });
    let target_date = add_days(occurrence_date, 1);
    if block.is_all_day {
        let days = ((end_minutes - start_minutes) / 1440.0).ceil().max(1.0) as i64;
        return Block {
            id: BlockId::new(),
            start_time: timestamp_for(&target_date, 0.0),
            end_time: timestamp_for(&add_days(&target_date, days), 0.0),
            is_completed: false,
            recurrence: None,
            recurrence_exceptions: Vec::new(),
            source: BlockSource::Local,
            external_id: None,
            ..block.clone()
        };
    }
    Block {
        id: BlockId::new(),
        start_time: timestamp_for(&target_date, start_minutes),
        end_time: timestamp_for(&target_date, end_minutes),
        is_completed: false,
        recurrence: None,
        recurrence_exceptions: Vec::new(),
        source: BlockSource::Local,
        external_id: None,
        ..block.clone()
    }
}

pub fn paste_block_at(
    source: &Block,
    target_date: &DateKey,
    target_start_minutes: f64,
    target_end_minutes: Option<f64>,
) -> Block {
    if source.is_all_day {
        let days = (minutes_between(&source.start_time, &source.end_time) / 1440.0)
            .ceil()
            .max(1.0) as i64;
        return Block {
            id: BlockId::new(),
            start_time: timestamp_for(target_date, 0.0),
            end_time: timestamp_for(&add_days(target_date, days), 0.0),
            is_completed: false,
            recurrence: None,
            recurrence_exceptions: Vec::new(),
            source: BlockSource::Local,
            external_id: None,
            ..source.clone()
        };
    }
    let duration = minutes_between(&source.start_time, &source.end_time).max(15.0);
    let start = target_start_minutes.round().clamp(0.0, 1440.0 - 15.0);
    let end = match target_end_minutes {
        Some(end) if end > target_start_minutes => end.round().clamp(start + 15.0, 1440.0),
        _ => (start + duration).min(1440.0),
    };
    Block {
        id: BlockId::new(),
        start_time: timestamp_for(target_date, start),
        end_time: timestamp_for(target_date, end),
        is_completed: false,
        recurrence: None,
        recurrence_exceptions: Vec::new(),
        source: BlockSource::Local,
        external_id: None,
        ..source.clone()
    }
}

pub fn block_to_all_day(block: &Block, date_key: &DateKey) -> Block {
    let days = if block.is_all_day {
        (minutes_between(&block.start_time, &block.end_time) / 1440.0)
            .ceil()
            .max(1.0) as i64
    } else {
        1
    };
    Block {
        is_all_day: true,
        start_time: timestamp_for(date_key, 0.0),
        end_time: timestamp_for(&add_days(date_key, days), 0.0),
        ..block.clone()
    }
}

pub fn block_from_all_day(
    block: &Block,
    date_key: &DateKey,
    start_minutes: f64,
    duration_minutes: f64,
) -> Block {
    let start = start_minutes.round().clamp(0.0, 1440.0 - 15.0);
    let end = (start + duration_minutes.round().max(15.0)).min(1440.0);
    Block {
        is_all_day: false,
        start_time: timestamp_for(date_key, start),
        end_time: timestamp_for(date_key, end),
        ..block.clone()
    }
}

#[derive(Clone, Debug, Default)]
pub struct BlockChanges {
    pub title: Option<String>,
    pub notes: Option<String>,
    pub block_type: Option<BlockType>,
    pub start_time: Option<Timestamp>,
    pub end_time: Option<Timestamp>,
    pub goal_id: Option<Option<GoalId>>,
    pub task_id: Option<Option<TaskId>>,
    pub is_completed: Option<bool>,
    pub is_all_day: Option<bool>,
    pub ritual: Option<Option<Ritual>>,
    pub recurrence: Option<Option<String>>,
    pub recurrence_exceptions: Option<Vec<DateKey>>,
    pub excluded_from_focus_score: Option<bool>,
    pub energy_rating: Option<Option<EnergyRating>>,
    pub reflection: Option<Option<String>>,
}

impl BlockChanges {
    pub fn title(title: impl Into<String>) -> Self {
        Self {
            title: Some(title.into()),
            ..Self::default()
        }
    }

    pub fn apply_to(&self, block: &Block) -> Block {
        Block {
            id: block.id,
            title: self.title.clone().unwrap_or_else(|| block.title.clone()),
            notes: self.notes.clone().unwrap_or_else(|| block.notes.clone()),
            block_type: self.block_type.unwrap_or(block.block_type),
            start_time: self
                .start_time
                .clone()
                .unwrap_or_else(|| block.start_time.clone()),
            end_time: self.end_time.clone().unwrap_or_else(|| block.end_time.clone()),
            goal_id: self.goal_id.unwrap_or(block.goal_id),
            task_id: self.task_id.unwrap_or(block.task_id),
            is_completed: self.is_completed.unwrap_or(block.is_completed),
            is_all_day: self.is_all_day.unwrap_or(block.is_all_day),
            ritual: self.ritual.unwrap_or(block.ritual),
            recurrence: self
                .recurrence
                .clone()
                .unwrap_or_else(|| block.recurrence.clone()),
            recurrence_exceptions: self
                .recurrence_exceptions
                .clone()
                .unwrap_or_else(|| block.recurrence_exceptions.clone()),
            excluded_from_focus_score: self
                .excluded_from_focus_score
                .unwrap_or(block.excluded_from_focus_score),
            energy_rating: self.energy_rating.unwrap_or(block.energy_rating),
            reflection: self.reflection.clone().unwrap_or_else(|| block.reflection.clone()),
            source: block.source,
            external_id: block.external_id.clone(),
        }
    }
}

fn all_day_change(changes: &BlockChanges, block: &Block) -> bool {
    changes
        .is_all_day
        .is_some_and(|value| value != block.is_all_day)
}

pub fn apply_block_edit(
    block: &Block,
    occurrence_date: &DateKey,
    changes: &BlockChanges,
    scope: RecurrenceScope,
) -> BlockMutation {
    if !has_recurrence(block) {
        return BlockMutation {
            save: vec![changes.apply_to(block)],
            delete: Vec::new(),
        };
    }
    let occurrence = expand_block(block, occurrence_date, occurrence_date)
        .into_iter()
        .find(|item| item.block.id == block.id);
    let Some(occurrence) = occurrence else {
        return BlockMutation::default();
    };
    match scope {
        RecurrenceScope::Series => {
            let series_start = date_key_of_timestamp(&block.start_time);
            if all_day_change(changes, block) {
                if changes.is_all_day == Some(true) {
                    let mut next = changes.apply_to(block);
                    next.start_time = timestamp_for(&series_start, 0.0);
                    next.end_time = timestamp_for(&add_days(&series_start, 1), 0.0);
                    return BlockMutation {
                        save: vec![next],
                        delete: Vec::new(),
                    };
                }
                let new_start = changes
                    .start_time
                    .clone()
                    .unwrap_or_else(|| timestamp_for(&series_start, 9.0 * 60.0));
                let new_end = changes
                    .end_time
                    .clone()
                    .unwrap_or_else(|| timestamp_for(&series_start, 10.0 * 60.0));
                let start_date = date_key_of_timestamp(&new_start);
                let end_date = date_key_of_timestamp(&new_end);
                let mut next = changes.apply_to(block);
                next.start_time = timestamp_for(&series_start, timestamp_minutes_of_day(&new_start));
                next.end_time = timestamp_for(
                    &add_days(&series_start, diff_days(&start_date, &end_date)),
                    timestamp_minutes_of_day(&new_end),
                );
                return BlockMutation {
                    save: vec![next],
                    delete: Vec::new(),
                };
            }
            let mut next_changes = changes.clone();
            if changes.start_time.is_some() || changes.end_time.is_some() {
                let new_start = changes
                    .start_time
                    .clone()
                    .unwrap_or_else(|| timestamp_for(occurrence_date, occurrence.start_minutes));
                let new_end = changes
                    .end_time
                    .clone()
                    .unwrap_or_else(|| timestamp_for(occurrence_date, occurrence.end_minutes));
                let start_date = date_key_of_timestamp(&new_start);
                let end_date = date_key_of_timestamp(&new_end);
                let delta_start_days = diff_days(occurrence_date, &start_date);
                let delta_end_days = diff_days(occurrence_date, &end_date);
                let delta_start_minutes =
                    timestamp_minutes_of_day(&new_start) - occurrence.start_minutes;
                let delta_end_minutes = timestamp_minutes_of_day(&new_end) - occurrence.end_minutes;
                let next_start = shift_timestamp(&block.start_time, delta_start_days, delta_start_minutes);
                let next_end = shift_timestamp(&block.end_time, delta_end_days, delta_end_minutes);
                let next_start_date = date_key_of_timestamp(&next_start);
                next_changes.start_time = Some(next_start);
                next_changes.end_time = Some(next_end);
                next_changes.recurrence_exceptions = Some(
                    block
                        .recurrence_exceptions
                        .iter()
                        .map(|date| add_days(date, delta_start_days))
                        .filter(|date| date >= &next_start_date)
                        .collect(),
                );
            }
            BlockMutation {
                save: vec![next_changes.apply_to(block)],
                delete: Vec::new(),
            }
        }
        RecurrenceScope::Following => {
            let target_date = changes
                .start_time
                .as_ref()
                .map(date_key_of_timestamp)
                .unwrap_or_else(|| occurrence_date.clone());
            let split_date = if target_date < *occurrence_date {
                target_date.clone()
            } else {
                occurrence_date.clone()
            };
            let Some(split) = split_series_for_following(block, &split_date) else {
                return BlockMutation::default();
            };
            let following_changes = if all_day_change(changes, block) {
                let mut next = changes.clone();
                if changes.is_all_day == Some(true) {
                    next.start_time = Some(timestamp_for(&split_date, 0.0));
                    next.end_time = Some(timestamp_for(&add_days(&split_date, 1), 0.0));
                } else {
                    next.start_time = Some(
                        changes
                            .start_time
                            .clone()
                            .unwrap_or_else(|| timestamp_for(&split_date, 9.0 * 60.0)),
                    );
                    next.end_time = Some(
                        changes
                            .end_time
                            .clone()
                            .unwrap_or_else(|| timestamp_for(&split_date, 10.0 * 60.0)),
                    );
                }
                next
            } else {
                changes.clone()
            };
            let rule = if changes.start_time.is_some() {
                ensure_recurrence_includes_date(
                    split
                        .following
                        .recurrence
                        .as_deref()
                        .or(block.recurrence.as_deref())
                        .unwrap_or(""),
                    &target_date,
                )
            } else {
                split.following.recurrence.clone().unwrap_or_default()
            };
            if let Some(before) = split.before {
                let mut after = following_changes.apply_to(&split.following);
                after.recurrence = Some(rule);
                return BlockMutation {
                    save: vec![before, after],
                    delete: Vec::new(),
                };
            }
            let mut after = following_changes.apply_to(block);
            after.recurrence = Some(rule);
            BlockMutation {
                save: vec![after],
                delete: Vec::new(),
            }
        }
        RecurrenceScope::Occurrence => {
            let Some(split) = split_block_occurrence(block, occurrence_date) else {
                return BlockMutation::default();
            };
            BlockMutation {
                save: vec![split.series, changes.apply_to(&split.single)],
                delete: Vec::new(),
            }
        }
    }
}

pub fn apply_block_move(
    block: &Block,
    occurrence_date: &DateKey,
    target: &BlockMoveTarget,
    scope: RecurrenceScope,
) -> BlockMutation {
    let occurrence = expand_block(block, occurrence_date, occurrence_date)
        .into_iter()
        .find(|item| item.block.id == block.id);
    let Some(occurrence) = occurrence else {
        return BlockMutation::default();
    };
    let start = target.start_minutes.round().clamp(0.0, 1440.0 - 15.0);
    let end = target.end_minutes.round().clamp(start + 15.0, 1440.0);
    let target_start = timestamp_for(&target.date_key, start);
    let target_end = timestamp_for(&target.date_key, end);
    if !has_recurrence(block) {
        return BlockMutation {
            save: vec![Block {
                start_time: target_start,
                end_time: target_end,
                ..block.clone()
            }],
            delete: Vec::new(),
        };
    }
    match scope {
        RecurrenceScope::Series => {
            let delta_days = diff_days(occurrence_date, &target.date_key);
            let delta_start_minutes = start - occurrence.start_minutes;
            let delta_end_minutes = end - occurrence.end_minutes;
            let next_start = shift_timestamp(&block.start_time, delta_days, delta_start_minutes);
            let next_end = shift_timestamp(&block.end_time, delta_days, delta_end_minutes);
            let next_start_date = date_key_of_timestamp(&next_start);
            BlockMutation {
                save: vec![Block {
                    start_time: next_start,
                    end_time: next_end,
                    recurrence_exceptions: block
                        .recurrence_exceptions
                        .iter()
                        .map(|date| add_days(date, delta_days))
                        .filter(|date| date >= &next_start_date)
                        .collect(),
                    ..block.clone()
                }],
                delete: Vec::new(),
            }
        }
        RecurrenceScope::Following => {
            let split_date = if target.date_key < *occurrence_date {
                target.date_key.clone()
            } else {
                occurrence_date.clone()
            };
            let Some(split) = split_series_for_following(block, &split_date) else {
                return BlockMutation::default();
            };
            let delta_days = diff_days(&split_date, &target.date_key);
            let moved_exceptions: Vec<DateKey> = split
                .following
                .recurrence_exceptions
                .iter()
                .map(|date| add_days(date, delta_days))
                .filter(|date| date >= &target.date_key)
                .collect();
            let rule = ensure_recurrence_includes_date(
                split
                    .following
                    .recurrence
                    .as_deref()
                    .or(block.recurrence.as_deref())
                    .unwrap_or(""),
                &target.date_key,
            );
            if let Some(before) = split.before {
                return BlockMutation {
                    save: vec![
                        before,
                        Block {
                            start_time: target_start,
                            end_time: target_end,
                            recurrence: Some(rule),
                            recurrence_exceptions: moved_exceptions,
                            ..split.following
                        },
                    ],
                    delete: Vec::new(),
                };
            }
            BlockMutation {
                save: vec![Block {
                    start_time: target_start,
                    end_time: target_end,
                    recurrence: Some(rule),
                    recurrence_exceptions: moved_exceptions,
                    ..block.clone()
                }],
                delete: Vec::new(),
            }
        }
        RecurrenceScope::Occurrence => {
            let Some(split) = split_block_occurrence(block, occurrence_date) else {
                return BlockMutation::default();
            };
            BlockMutation {
                save: vec![
                    split.series,
                    Block {
                        start_time: target_start,
                        end_time: target_end,
                        ..split.single
                    },
                ],
                delete: Vec::new(),
            }
        }
    }
}

pub fn apply_block_delete(
    block: &Block,
    occurrence_date: &DateKey,
    scope: RecurrenceScope,
) -> BlockMutation {
    if !has_recurrence(block) || scope == RecurrenceScope::Series {
        return BlockMutation {
            save: Vec::new(),
            delete: vec![block.id],
        };
    }
    if scope == RecurrenceScope::Following {
        return match truncate_series_before(block, occurrence_date) {
            Some(before) => BlockMutation {
                save: vec![before],
                delete: Vec::new(),
            },
            None => BlockMutation {
                save: Vec::new(),
                delete: vec![block.id],
            },
        };
    }
    let mut exceptions = block.recurrence_exceptions.clone();
    if !exceptions.contains(occurrence_date) {
        exceptions.push(occurrence_date.clone());
    }
    BlockMutation {
        save: vec![Block {
            recurrence_exceptions: exceptions,
            ..block.clone()
        }],
        delete: Vec::new(),
    }
}

pub fn apply_block_all_day_change(
    block: &Block,
    occurrence_date: &DateKey,
    to_all_day: bool,
    scope: RecurrenceScope,
) -> BlockMutation {
    let changes = if to_all_day {
        BlockChanges {
            is_all_day: Some(true),
            start_time: Some(timestamp_for(occurrence_date, 0.0)),
            end_time: Some(timestamp_for(&add_days(occurrence_date, 1), 0.0)),
            ..Default::default()
        }
    } else {
        BlockChanges {
            is_all_day: Some(false),
            start_time: Some(timestamp_for(occurrence_date, 9.0 * 60.0)),
            end_time: Some(timestamp_for(occurrence_date, 10.0 * 60.0)),
            ..Default::default()
        }
    };
    apply_block_edit(block, occurrence_date, &changes, scope)
}

pub fn apply_block_all_day_move(
    block: &Block,
    occurrence_date: &DateKey,
    target_date: &DateKey,
    scope: RecurrenceScope,
) -> BlockMutation {
    if !has_recurrence(block) {
        return BlockMutation {
            save: vec![block_to_all_day(block, target_date)],
            delete: Vec::new(),
        };
    }
    let moved = apply_block_move(
        block,
        occurrence_date,
        &BlockMoveTarget {
            date_key: target_date.clone(),
            start_minutes: 0.0,
            end_minutes: 1440.0,
        },
        scope,
    );
    let moved_id = moved
        .save
        .iter()
        .find(|item| item.id != block.id)
        .map(|item| item.id)
        .unwrap_or(block.id);
    BlockMutation {
        save: moved
            .save
            .into_iter()
            .map(|item| {
                if item.id != moved_id {
                    return item;
                }
                let date_key = date_key_of_timestamp(&item.start_time);
                Block {
                    is_all_day: true,
                    start_time: timestamp_for(&date_key, 0.0),
                    end_time: timestamp_for(&add_days(&date_key, 1), 0.0),
                    ..item
                }
            })
            .collect(),
        delete: moved.delete,
    }
}

pub fn merge_block_mutations(mutations: &[BlockMutation]) -> BlockMutation {
    let mut order: Vec<BlockId> = Vec::new();
    let mut map: HashMap<BlockId, Option<Block>> = HashMap::new();
    for mutation in mutations {
        for block in &mutation.save {
            if !map.contains_key(&block.id) {
                order.push(block.id);
            }
            map.insert(block.id, Some(block.clone()));
        }
        for id in &mutation.delete {
            if !map.contains_key(id) {
                order.push(*id);
            }
            map.insert(*id, None);
        }
    }
    let mut save = Vec::new();
    let mut delete = Vec::new();
    for id in order {
        match map.remove(&id).flatten() {
            Some(block) => save.push(block),
            None => delete.push(id),
        }
    }
    BlockMutation { save, delete }
}

// ---- visibility ----

#[derive(Clone, Debug)]
pub struct CalendarVisibilitySettings {
    pub protected_time_visible: bool,
    pub protected_time_scope: ProtectedTimeScope,
    pub show_scheduled_tasks: bool,
    pub show_tasks_finished_today: bool,
    pub show_all_finished_tasks: bool,
    pub week_starts_on: WeekStart,
}

impl CalendarVisibilitySettings {
    pub fn from_settings(settings: &CalendarSettings, week_starts_on: WeekStart) -> Self {
        Self {
            protected_time_visible: settings.protected_time_visible,
            protected_time_scope: settings.protected_time_scope,
            show_scheduled_tasks: settings.show_scheduled_tasks,
            show_tasks_finished_today: settings.show_tasks_finished_today,
            show_all_finished_tasks: settings.show_all_finished_tasks,
            week_starts_on,
        }
    }
}

fn end_of_week_key(date_key: &DateKey, week_starts_on: WeekStart) -> DateKey {
    let day = weekday_of(date_key) as i64;
    let start_day = if week_starts_on == WeekStart::Sunday { 0 } else { 1 };
    let offset = (day - start_day + 7) % 7;
    add_days(date_key, 6 - offset)
}

pub fn is_task_block(block: &Block) -> bool {
    block.block_type == BlockType::Task || block.block_type == BlockType::Habit || block.task_id.is_some()
}

pub fn is_occurrence_visible(
    block: &Block,
    occurrence_date: &DateKey,
    today_key: &DateKey,
    settings: &CalendarVisibilitySettings,
    task: Option<&Task>,
) -> bool {
    if block.block_type == BlockType::Protected {
        if !settings.protected_time_visible {
            return false;
        }
        match settings.protected_time_scope {
            ProtectedTimeScope::RemainingWeek => {
                return occurrence_date >= today_key
                    && occurrence_date <= &end_of_week_key(today_key, settings.week_starts_on);
            }
            ProtectedTimeScope::Today => return occurrence_date == today_key,
            ProtectedTimeScope::FullWeek => return true,
        }
    }
    if !is_task_block(block) {
        return true;
    }
    if !settings.show_scheduled_tasks {
        return false;
    }
    let task_completed = task.is_some_and(|task| {
        if task.is_habit {
            is_task_completed_on(task, occurrence_date)
        } else {
            task.completed_at.is_some()
        }
    });
    let completed = block.is_completed || task_completed;
    if !completed {
        return true;
    }
    if settings.show_all_finished_tasks {
        return true;
    }
    let completed_today = if has_recurrence(block) {
        let task_completed_today = match task {
            Some(task) => {
                if task.is_habit {
                    is_task_completed_on(task, today_key)
                } else {
                    task.completed_at
                        .as_ref()
                        .is_some_and(|completed_at| &date_key_of_timestamp(completed_at) == today_key)
                }
            }
            None => true,
        };
        occurrence_date == today_key && task_completed_today
    } else if task.is_some_and(|task| task.is_habit) {
        occurrence_date == today_key && is_task_completed_on(task.expect("checked"), today_key)
    } else if let Some(task) = task.filter(|task| task.completed_at.is_some()) {
        task.completed_at
            .as_ref()
            .is_some_and(|completed_at| &date_key_of_timestamp(completed_at) == today_key)
    } else {
        occurrence_date == today_key
    };
    completed_today && settings.show_tasks_finished_today
}

pub fn find_free_slot(
    blocks: &[Block],
    date_key: &DateKey,
    duration_minutes: f64,
    preferred_start_minutes: f64,
) -> f64 {
    let duration = 15.0_f64.max((duration_minutes.round() / 15.0).ceil() * 15.0);
    let mut intervals: Vec<(f64, f64)> = blocks
        .iter()
        .flat_map(|block| expand_block(block, date_key, date_key))
        .filter(|occurrence| &occurrence.date_key == date_key && !occurrence.block.is_all_day)
        .map(|occurrence| (occurrence.start_minutes, occurrence.end_minutes))
        .collect();
    intervals.sort_by(|a, b| a.0.total_cmp(&b.0));
    let fallback = (preferred_start_minutes / 15.0).ceil() * 15.0;
    let fallback = fallback.clamp(0.0, (1440.0 - duration).max(0.0));
    let mut start = fallback;
    for _ in 0..200 {
        let conflict = intervals
            .iter()
            .find(|(interval_start, interval_end)| start < *interval_end && start + duration > *interval_start);
        let Some((_, conflict_end)) = conflict else {
            return start;
        };
        let next = (conflict_end / 15.0).ceil() * 15.0;
        if next + duration > 1440.0 {
            return fallback;
        }
        start = next;
    }
    fallback
}

// ---- contained moves (moving a protected block carries the blocks inside it) ----

fn rule_weekday_offsets(rule: &RecurrenceRule, series_start_key: &DateKey) -> Vec<u8> {
    let mut weekdays = match &rule.weekdays {
        Some(days) => {
            let mut days = days.clone();
            days.sort_unstable();
            days.dedup();
            days
        }
        None => vec![weekday_of(series_start_key)],
    };
    weekdays = weekdays.iter().map(|day| (day + 6) % 7).collect();
    weekdays.sort_unstable();
    weekdays
}

fn occurrence_index(rule: &RecurrenceRule, series_start_key: &DateKey, date_key: &DateKey) -> Option<i64> {
    let start_day = crate::recurrence::day_number(series_start_key);
    let day = crate::recurrence::day_number(date_key);
    if day < start_day {
        return None;
    }
    if rule.frequency == RecurrenceFrequency::Daily {
        let diff = day - start_day;
        if diff % rule.interval as i64 != 0 {
            return None;
        }
        return Some(diff / rule.interval as i64 + 1);
    }
    let mut weekdays = match &rule.weekdays {
        Some(days) => days.clone(),
        None => vec![weekday_of(series_start_key)],
    };
    weekdays.sort_unstable();
    weekdays.dedup();
    let weekday = weekday_of(date_key);
    if !weekdays.contains(&weekday) {
        return None;
    }
    let week_start = start_of_week(series_start_key);
    let week_start_day = crate::recurrence::day_number(&week_start);
    let week_diff_days =
        crate::recurrence::day_number(&start_of_week(date_key)) - week_start_day;
    if week_diff_days < 0 || week_diff_days % (rule.interval as i64 * 7) != 0 {
        return None;
    }
    let week_index = week_diff_days / (rule.interval as i64 * 7);
    let offsets = rule_weekday_offsets(rule, series_start_key);
    let first_week_offsets: Vec<u8> = offsets
        .iter()
        .copied()
        .filter(|offset| week_start_day + *offset as i64 >= start_day)
        .collect();
    let target_offset = (weekday + 6) % 7;
    let before = if week_index == 0 {
        first_week_offsets
            .iter()
            .filter(|offset| **offset < target_offset)
            .count() as i64
    } else {
        first_week_offsets.len() as i64
            + (week_index - 1) * offsets.len() as i64
            + offsets
                .iter()
                .filter(|offset| **offset < target_offset)
                .count() as i64
    };
    Some(before + 1)
}

fn occurrence_date_at(rule: &RecurrenceRule, series_start_key: &DateKey, index: i64) -> Option<DateKey> {
    if index < 1 {
        return None;
    }
    if rule.frequency == RecurrenceFrequency::Daily {
        let days = (index - 1).checked_mul(rule.interval as i64)?;
        return try_add_days(series_start_key, days);
    }
    let week_start = start_of_week(series_start_key);
    let week_start_day = crate::recurrence::day_number(&week_start);
    let start_day = crate::recurrence::day_number(series_start_key);
    let offsets = rule_weekday_offsets(rule, series_start_key);
    let first_week_offsets: Vec<u8> = offsets
        .iter()
        .copied()
        .filter(|offset| week_start_day + *offset as i64 >= start_day)
        .collect();
    if index <= first_week_offsets.len() as i64 {
        return try_add_days(&week_start, first_week_offsets[(index - 1) as usize] as i64);
    }
    let remaining = index - first_week_offsets.len() as i64;
    let week_index = 1 + (remaining - 1) / offsets.len() as i64;
    let offset_index = ((remaining - 1) % offsets.len() as i64) as usize;
    let days = week_index
        .checked_mul(rule.interval as i64)?
        .checked_mul(7)?
        .checked_add(offsets[offset_index] as i64)?;
    try_add_days(&week_start, days)
}

fn count_occurrences_up_to(rule: &RecurrenceRule, series_start_key: &DateKey, date_key: &DateKey) -> i64 {
    let start_day = crate::recurrence::day_number(series_start_key);
    let day = crate::recurrence::day_number(date_key);
    if day < start_day {
        return 0;
    }
    if rule.frequency == RecurrenceFrequency::Daily {
        return (day - start_day) / rule.interval as i64 + 1;
    }
    let week_start = start_of_week(series_start_key);
    let week_start_day = crate::recurrence::day_number(&week_start);
    let offsets = rule_weekday_offsets(rule, series_start_key);
    let first_week_offsets: Vec<u8> = offsets
        .iter()
        .copied()
        .filter(|offset| week_start_day + *offset as i64 >= start_day)
        .collect();
    let week_diff_days = crate::recurrence::day_number(&start_of_week(date_key)) - week_start_day;
    if week_diff_days < 0 {
        return 0;
    }
    let week_index = week_diff_days / 7;
    let full_active_weeks = if week_index <= 0 {
        0
    } else {
        (week_index - 1) / rule.interval as i64 + 1
    };
    let mut total = if full_active_weeks == 0 {
        0
    } else {
        first_week_offsets.len() as i64 + (full_active_weeks - 1) * offsets.len() as i64
    };
    if week_index % rule.interval as i64 == 0 {
        let day_offset = day - (week_start_day + week_index * 7);
        total += if week_index == 0 {
            first_week_offsets
                .iter()
                .filter(|offset| **offset as i64 <= day_offset)
                .count() as i64
        } else {
            offsets
                .iter()
                .filter(|offset| **offset as i64 <= day_offset)
                .count() as i64
        };
    }
    total
}

fn count_with_exceptions(base_count: i64, exception_indices: &[i64]) -> i64 {
    let mut count = base_count;
    let mut indices = exception_indices.to_vec();
    indices.sort_unstable();
    for index in indices {
        if index <= count {
            count += 1;
        } else {
            break;
        }
    }
    count.max(1)
}

fn build_weekly_rule(interval: u32, weekdays: &[u8]) -> String {
    let mut parts = vec!["FREQ=WEEKLY".to_string()];
    if interval > 1 {
        parts.push(format!("INTERVAL={interval}"));
    }
    let mut sorted = weekdays.to_vec();
    sorted.sort_unstable();
    sorted.dedup();
    if !sorted.is_empty() {
        const CODES: [&str; 7] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
        let codes: Vec<&str> = sorted
            .iter()
            .filter_map(|day| CODES.get(*day as usize).copied())
            .collect();
        parts.push(format!("BYDAY={}", codes.join(",")));
    }
    parts.join(";")
}

struct AffectedPattern {
    weekdays: HashSet<u8>,
    end: Option<DateKey>,
    deviations: HashSet<DateKey>,
}

fn compute_affected_pattern(
    protected_block: &Block,
    moved_protected_block: &Block,
    split_date: &DateKey,
    delta_days: i64,
    span_end: Option<DateKey>,
) -> Option<AffectedPattern> {
    let protected_rule = parse_recurrence(protected_block.recurrence.as_deref())?;
    let moved_rule = parse_recurrence(moved_protected_block.recurrence.as_deref())?;
    if protected_rule.interval != 1 || moved_rule.interval != 1 {
        return None;
    }
    let protected_start = date_key_of_timestamp(&protected_block.start_time);
    let moved_start = date_key_of_timestamp(&moved_protected_block.start_time);
    let protected_weekdays: Vec<u8> = if protected_rule.frequency == RecurrenceFrequency::Daily {
        (0..7).collect()
    } else {
        protected_rule
            .weekdays
            .clone()
            .unwrap_or_else(|| vec![weekday_of(&protected_start)])
    };
    let moved_weekdays: Vec<u8> = if moved_rule.frequency == RecurrenceFrequency::Daily {
        (0..7).collect()
    } else {
        moved_rule
            .weekdays
            .clone()
            .unwrap_or_else(|| vec![weekday_of(&moved_start)])
    };
    let weekdays: HashSet<u8> = protected_weekdays
        .into_iter()
        .filter(|weekday| {
            let shifted = ((*weekday as i64 + delta_days) % 7 + 7) % 7;
            moved_weekdays.contains(&(shifted as u8))
        })
        .collect();
    let mut end: Option<DateKey> = None;
    if let Some(moved_count) = recurrence_count(moved_protected_block.recurrence.as_deref()) {
        if let Some(moved_end_raw) = occurrence_date_at(&moved_rule, &moved_start, moved_count as i64) {
            if let Some(moved_end) = try_add_days(&moved_end_raw, -delta_days) {
                end = Some(moved_end);
            }
        }
    }
    if let Some(protected_count) = recurrence_count(protected_block.recurrence.as_deref()) {
        if let Some(protected_end) = occurrence_date_at(&protected_rule, &protected_start, protected_count as i64) {
            if end.as_ref().is_none_or(|current| {
                crate::recurrence::day_number(&protected_end) < crate::recurrence::day_number(current)
            }) {
                end = Some(protected_end);
            }
        }
    }
    if let Some(span_end) = span_end {
        if end.as_ref().is_none_or(|current| {
            crate::recurrence::day_number(&span_end) < crate::recurrence::day_number(current)
        }) {
            end = Some(span_end);
        }
    }
    let end_day = end.as_ref().map(crate::recurrence::day_number);
    let mut deviations: HashSet<DateKey> = HashSet::new();
    for date in &protected_block.recurrence_exceptions {
        if date < split_date {
            continue;
        }
        if end_day.is_some_and(|end_day| crate::recurrence::day_number(date) > end_day) {
            continue;
        }
        if !weekdays.contains(&weekday_of(date)) {
            continue;
        }
        if !matches_recurrence(&protected_rule, date, &protected_start) {
            continue;
        }
        deviations.insert(date.clone());
    }
    for date in &moved_protected_block.recurrence_exceptions {
        let Some(original_date) = try_add_days(date, -delta_days) else {
            continue;
        };
        if &original_date < split_date {
            continue;
        }
        if end_day.is_some_and(|end_day| crate::recurrence::day_number(&original_date) > end_day) {
            continue;
        }
        if !weekdays.contains(&weekday_of(&original_date)) {
            continue;
        }
        if !matches_recurrence(&protected_rule, &original_date, &protected_start) {
            continue;
        }
        deviations.insert(original_date);
    }
    Some(AffectedPattern {
        weekdays,
        end,
        deviations,
    })
}

struct MappedOccupancyInput<'a> {
    date_key: &'a DateKey,
    rule: &'a RecurrenceRule,
    series_start_key: &'a DateKey,
    first_index: i64,
    last_index: Option<i64>,
    exceptions: &'a HashSet<DateKey>,
    affected_weekdays: &'a HashSet<u8>,
    affected_end: Option<&'a DateKey>,
    deviations: &'a HashSet<DateKey>,
    delta_days: i64,
}

fn is_mapped_date_occupied(input: &MappedOccupancyInput<'_>) -> bool {
    let in_range = |index: Option<i64>| {
        index.is_some_and(|index| {
            index >= input.first_index && input.last_index.is_none_or(|last| index <= last)
        })
    };
    let is_occurrence = |date: &DateKey| {
        if input.exceptions.contains(date) {
            return false;
        }
        in_range(occurrence_index(input.rule, input.series_start_key, date))
    };
    let is_affected = |date: &DateKey| {
        input.affected_weekdays.contains(&weekday_of(date))
            && input
                .affected_end
                .is_none_or(|end| date <= end)
            && !input.deviations.contains(date)
    };
    if is_occurrence(input.date_key) && !is_affected(input.date_key) {
        return true;
    }
    let Some(source) = try_add_days(input.date_key, -input.delta_days) else {
        return false;
    };
    is_occurrence(&source) && is_affected(&source)
}

#[allow(clippy::too_many_arguments)]
fn make_following_block(
    template: &Block,
    id: BlockId,
    start_date: &DateKey,
    start_minutes: f64,
    duration: f64,
    rule: Option<String>,
    exceptions: Vec<DateKey>,
) -> Block {
    Block {
        id,
        start_time: timestamp_for(start_date, start_minutes),
        end_time: timestamp_for(start_date, start_minutes + duration),
        is_completed: false,
        recurrence: rule,
        recurrence_exceptions: exceptions,
        ..template.clone()
    }
}

struct ContainedFollowingResult {
    blocks: Vec<Block>,
    delete_id: Option<BlockId>,
}

fn first_weekday_occurrence(
    rule: &RecurrenceRule,
    series_start_key: &DateKey,
    weekday: u8,
) -> Option<DateKey> {
    let week_start = start_of_week(series_start_key);
    let start_day = crate::recurrence::day_number(series_start_key);
    let week_start_day = crate::recurrence::day_number(&week_start);
    let offset = ((weekday as i64 + 6) % 7) as i64;
    if week_start_day + offset >= start_day {
        try_add_days(&week_start, offset)
    } else {
        try_add_days(&week_start, rule.interval as i64 * 7 + offset)
    }
}

fn weekday_slot_index(first_w: &DateKey, interval: i64, date_key: &DateKey) -> Option<i64> {
    let diff = crate::recurrence::day_number(date_key) - crate::recurrence::day_number(first_w);
    if diff < 0 {
        return None;
    }
    let step = interval * 7;
    if diff % step != 0 {
        return None;
    }
    Some(diff / step + 1)
}

fn weekday_slot_date(first_w: &DateKey, interval: i64, slot_index: i64) -> Option<DateKey> {
    if slot_index < 1 {
        return None;
    }
    let days = (slot_index - 1).checked_mul(interval)?.checked_mul(7)?;
    try_add_days(first_w, days)
}

fn weekday_slots_up_to(first_w: &DateKey, interval: i64, date_key: &DateKey) -> i64 {
    let diff = crate::recurrence::day_number(date_key) - crate::recurrence::day_number(first_w);
    if diff < 0 {
        return 0;
    }
    diff / (interval * 7) + 1
}

struct WeeklyFollowingInput<'a> {
    block_id: BlockId,
    split: SplitSeriesResult,
    rule: RecurrenceRule,
    series_start_key: DateKey,
    split_date: DateKey,
    delta_days: i64,
    start_minutes: f64,
    duration: f64,
    existing_count: Option<i64>,
    exceptions_set: &'a HashSet<DateKey>,
    pattern: AffectedPattern,
}

fn build_weekly_following_blocks(input: WeeklyFollowingInput<'_>) -> ContainedFollowingResult {
    let WeeklyFollowingInput {
        block_id,
        split,
        rule,
        series_start_key,
        split_date,
        delta_days,
        start_minutes,
        duration,
        existing_count,
        exceptions_set,
        pattern,
    } = input;
    let mut contained_weekdays = match &rule.weekdays {
        Some(days) => {
            let mut days = days.clone();
            days.sort_unstable();
            days.dedup();
            days
        }
        None => vec![weekday_of(&series_start_key)],
    };
    contained_weekdays.sort_unstable();
    let interval = rule.interval as i64;
    let step = interval * 7;
    let weekday_count = contained_weekdays.len() as i64;
    let split_day = crate::recurrence::day_number(&split_date);
    let mut blocks: Vec<Block> = Vec::new();
    let affected_weekdays = &pattern.weekdays;
    let affected_end = pattern.end.as_ref();
    let deviations = &pattern.deviations;

    for weekday in contained_weekdays {
        let Some(first_w) = first_weekday_occurrence(&rule, &series_start_key, weekday) else {
            continue;
        };
        let first_w_day = crate::recurrence::day_number(&first_w);
        let Some(global_first) = occurrence_index(&rule, &series_start_key, &first_w) else {
            continue;
        };
        let count_w_in_series = existing_count.map(|existing| {
            if existing < global_first {
                0
            } else {
                (existing - global_first) / weekday_count + 1
            }
        });
        if count_w_in_series.is_some_and(|count| count <= 0) {
            continue;
        }
        let slots_before_split = if first_w_day >= split_day {
            0
        } else {
            (split_day - 1 - first_w_day) / step + 1
        };
        let first_remaining_slot = slots_before_split + 1;
        if count_w_in_series.is_some_and(|count| first_remaining_slot > count) {
            continue;
        }
        let in_remaining_range = |slot: i64| {
            slot >= first_remaining_slot && count_w_in_series.is_none_or(|count| slot <= count)
        };
        let mut exceptions_w: Vec<(DateKey, i64)> = exceptions_set
            .iter()
            .filter(|date| weekday_of(date) == weekday)
            .filter_map(|date| {
                let slot = weekday_slot_index(&first_w, interval, date)?;
                in_remaining_range(slot).then(|| (date.clone(), slot))
            })
            .collect();
        exceptions_w.sort_by_key(|(_, slot)| *slot);
        let mut deviations_w: Vec<(DateKey, i64)> = deviations
            .iter()
            .filter(|date| !exceptions_set.contains(*date))
            .filter(|date| weekday_of(date) == weekday)
            .filter_map(|date| {
                let slot = weekday_slot_index(&first_w, interval, date)?;
                in_remaining_range(slot).then(|| (date.clone(), slot))
            })
            .collect();
        deviations_w.sort_by_key(|(_, slot)| *slot);
        let is_affected = affected_weekdays.contains(&weekday);
        let mapped_weekday = if is_affected {
            (((weekday as i64 + delta_days) % 7 + 7) % 7) as u8
        } else {
            weekday
        };
        let original_rule_string = build_weekly_rule(interval as u32, &[weekday]);
        let mapped_rule_string = build_weekly_rule(interval as u32, &[mapped_weekday]);

        let build_segment = |blocks: &mut Vec<Block>,
                             segment_first_slot: i64,
                             segment_last_slot: Option<i64>,
                             segment_exceptions: &[(DateKey, i64)],
                             segment_deviations: &[(DateKey, i64)],
                             mapped: bool| {
            let excluded_slots: HashSet<i64> = segment_exceptions
                .iter()
                .map(|(_, slot)| *slot)
                .chain(segment_deviations.iter().map(|(_, slot)| *slot))
                .collect();
            let mut first_actual_slot = segment_first_slot;
            while excluded_slots.contains(&first_actual_slot)
                && segment_last_slot.is_none_or(|last| first_actual_slot <= last)
            {
                first_actual_slot += 1;
            }
            if segment_last_slot.is_some_and(|last| first_actual_slot > last) {
                return;
            }
            let segment_slots = segment_last_slot.map(|last| last - segment_first_slot + 1);
            let actual_count = segment_slots.map(|slots| {
                slots - segment_exceptions.len() as i64 - segment_deviations.len() as i64
            });
            if actual_count.is_some_and(|count| count <= 0) {
                return;
            }
            let Some(first_actual_date) = weekday_slot_date(&first_w, interval, first_actual_slot) else {
                return;
            };
            let start_date = if mapped {
                match try_add_days(&first_actual_date, delta_days) {
                    Some(date) => date,
                    None => return,
                }
            } else {
                first_actual_date
            };
            let mut exceptions: HashSet<DateKey> = HashSet::new();
            for (date, slot) in segment_exceptions {
                if *slot < first_actual_slot {
                    continue;
                }
                let mapped_date = if mapped {
                    try_add_days(date, delta_days)
                } else {
                    Some(date.clone())
                };
                if let Some(mapped_date) = mapped_date {
                    exceptions.insert(mapped_date);
                }
            }
            for (date, slot) in segment_deviations {
                if *slot < first_actual_slot {
                    continue;
                }
                if let Some(mapped_date) = try_add_days(date, delta_days) {
                    exceptions.insert(mapped_date);
                }
            }
            let mut exception_indices: Vec<i64> = Vec::new();
            for date in &exceptions {
                let diff = crate::recurrence::day_number(date) - crate::recurrence::day_number(&start_date);
                if diff % step == 0 {
                    let index = diff / step + 1;
                    if index >= 1 {
                        exception_indices.push(index);
                    }
                }
            }
            let rule_string = if mapped {
                &mapped_rule_string
            } else {
                &original_rule_string
            };
            let final_rule = match actual_count {
                None => rule_string.clone(),
                Some(count) => {
                    with_recurrence_count(rule_string, count_with_exceptions(count, &exception_indices) as u32)
                }
            };
            let mut sorted_exceptions: Vec<DateKey> = exceptions.into_iter().collect();
            sorted_exceptions.sort();
            blocks.push(make_following_block(
                &split.following,
                BlockId::new(),
                &start_date,
                start_minutes,
                duration,
                Some(final_rule),
                sorted_exceptions,
            ));
        };

        if !is_affected {
            build_segment(
                &mut blocks,
                first_remaining_slot,
                count_w_in_series,
                &exceptions_w,
                &[],
                false,
            );
            continue;
        }

        let affected_last_slot: Option<i64> = match affected_end {
            None => count_w_in_series,
            Some(end) => {
                let slots_up_to_end = weekday_slots_up_to(&first_w, interval, end);
                let affected_slots = (slots_up_to_end - slots_before_split).max(0);
                Some(match count_w_in_series {
                    None => slots_before_split + affected_slots,
                    Some(count) => count.min(slots_before_split + affected_slots),
                })
            }
        };
        let has_affected_segment =
            affected_last_slot.is_none_or(|last| last >= first_remaining_slot);
        let affected_exceptions: Vec<(DateKey, i64)> = if has_affected_segment {
            exceptions_w
                .iter()
                .filter(|(_, slot)| affected_last_slot.is_none_or(|last| *slot <= last))
                .cloned()
                .collect()
        } else {
            Vec::new()
        };
        let affected_deviations: Vec<(DateKey, i64)> = if has_affected_segment {
            deviations_w
                .iter()
                .filter(|(_, slot)| affected_last_slot.is_none_or(|last| *slot <= last))
                .cloned()
                .collect()
        } else {
            Vec::new()
        };
        if has_affected_segment {
            build_segment(
                &mut blocks,
                first_remaining_slot,
                affected_last_slot,
                &affected_exceptions,
                &affected_deviations,
                true,
            );
        }
        for (date, _) in &affected_deviations {
            blocks.push(make_following_block(
                &split.following,
                BlockId::new(),
                date,
                start_minutes,
                duration,
                None,
                Vec::new(),
            ));
        }
        if let Some(end) = affected_end {
            let slots_up_to_end = weekday_slots_up_to(&first_w, interval, end);
            let unaffected_first_slot = first_remaining_slot.max(slots_up_to_end + 1);
            if count_w_in_series.is_none_or(|count| unaffected_first_slot <= count) {
                let unaffected_exceptions: Vec<(DateKey, i64)> = exceptions_w
                    .iter()
                    .filter(|(_, slot)| *slot >= unaffected_first_slot)
                    .cloned()
                    .collect();
                build_segment(
                    &mut blocks,
                    unaffected_first_slot,
                    count_w_in_series,
                    &unaffected_exceptions,
                    &[],
                    false,
                );
            }
        }
    }

    if blocks.is_empty() {
        return ContainedFollowingResult {
            blocks: Vec::new(),
            delete_id: if split.before.is_none() {
                Some(block_id)
            } else {
                None
            },
        };
    }
    ContainedFollowingResult {
        blocks,
        delete_id: None,
    }
}

struct DailyFollowingInput<'a> {
    block_id: BlockId,
    split: SplitSeriesResult,
    base_rule: String,
    rule: RecurrenceRule,
    series_start_key: DateKey,
    split_date: DateKey,
    delta_days: i64,
    start_minutes: f64,
    duration: f64,
    existing_count: Option<i64>,
    first_remaining_index: i64,
    total_remaining: Option<i64>,
    exceptions_set: &'a HashSet<DateKey>,
    pattern: AffectedPattern,
}

fn build_daily_following_blocks(input: DailyFollowingInput<'_>) -> ContainedFollowingResult {
    let DailyFollowingInput {
        block_id,
        split,
        base_rule,
        rule,
        series_start_key,
        split_date,
        delta_days,
        start_minutes,
        duration,
        existing_count,
        first_remaining_index,
        total_remaining,
        exceptions_set,
        pattern,
    } = input;
    let affected_weekdays = &pattern.weekdays;
    let affected_end = pattern.end.as_ref();
    let deviations = &pattern.deviations;
    let is_affected_date = |date: &DateKey| {
        affected_weekdays.contains(&weekday_of(date))
            && affected_end.is_none_or(|end| date <= end)
            && !deviations.contains(date)
    };
    let mapped_date = |date: &DateKey| -> Option<DateKey> {
        if is_affected_date(date) {
            try_add_days(date, delta_days)
        } else {
            Some(date.clone())
        }
    };
    let mut first_actual_index = first_remaining_index;
    loop {
        if existing_count.is_some_and(|last| first_actual_index > last) {
            break;
        }
        let Some(date) = occurrence_date_at(&rule, &series_start_key, first_actual_index) else {
            break;
        };
        if !exceptions_set.contains(&date) {
            break;
        }
        first_actual_index += 1;
    }
    if existing_count.is_some_and(|last| first_actual_index > last) {
        return ContainedFollowingResult {
            blocks: Vec::new(),
            delete_id: if split.before.is_none() {
                Some(block_id)
            } else {
                None
            },
        };
    }
    let mut following_start_date: Option<DateKey> = None;
    let mut scanned = 0;
    let mut index = first_actual_index;
    while existing_count.is_none_or(|last| index <= last) && scanned <= delta_days {
        let Some(date) = occurrence_date_at(&rule, &series_start_key, index) else {
            break;
        };
        if !exceptions_set.contains(&date) {
            scanned += 1;
            let Some(mapped) = mapped_date(&date) else {
                break;
            };
            if following_start_date.as_ref().is_none_or(|current| mapped < *current) {
                following_start_date = Some(mapped);
            }
        }
        index += 1;
    }
    let Some(following_start_date) = following_start_date else {
        return ContainedFollowingResult {
            blocks: Vec::new(),
            delete_id: if split.before.is_none() {
                Some(block_id)
            } else {
                None
            },
        };
    };
    let mut exceptions: HashSet<DateKey> = HashSet::new();
    for date in exceptions_set {
        if date < &split_date {
            continue;
        }
        let Some(index) = occurrence_index(&rule, &series_start_key, date) else {
            continue;
        };
        if index < first_remaining_index {
            continue;
        }
        if existing_count.is_some_and(|last| index > last) {
            continue;
        }
        let Some(mapped) = mapped_date(date) else {
            continue;
        };
        if mapped < following_start_date {
            continue;
        }
        if is_mapped_date_occupied(&MappedOccupancyInput {
            date_key: &mapped,
            rule: &rule,
            series_start_key: &series_start_key,
            first_index: first_remaining_index,
            last_index: existing_count,
            exceptions: exceptions_set,
            affected_weekdays,
            affected_end,
            deviations,
            delta_days,
        }) {
            continue;
        }
        exceptions.insert(mapped);
    }
    for date in deviations {
        if exceptions_set.contains(date) {
            continue;
        }
        let Some(index) = occurrence_index(&rule, &series_start_key, date) else {
            continue;
        };
        if index < first_remaining_index {
            continue;
        }
        if existing_count.is_some_and(|last| index > last) {
            continue;
        }
        let Some(mapped) = try_add_days(date, delta_days) else {
            continue;
        };
        if mapped < following_start_date {
            continue;
        }
        if is_mapped_date_occupied(&MappedOccupancyInput {
            date_key: &mapped,
            rule: &rule,
            series_start_key: &series_start_key,
            first_index: first_remaining_index,
            last_index: existing_count,
            exceptions: exceptions_set,
            affected_weekdays,
            affected_end,
            deviations,
            delta_days,
        }) {
            continue;
        }
        exceptions.insert(mapped);
    }
    let mut sorted_exceptions: Vec<DateKey> = exceptions.into_iter().collect();
    sorted_exceptions.sort();
    if existing_count.is_none() {
        return ContainedFollowingResult {
            blocks: vec![make_following_block(
                &split.following,
                BlockId::new(),
                &following_start_date,
                start_minutes,
                duration,
                Some(normalize_recurrence_rule(&base_rule)),
                sorted_exceptions,
            )],
            delete_id: None,
        };
    }
    let start_day = crate::recurrence::day_number(&following_start_date);
    let exception_indices: Vec<i64> = sorted_exceptions
        .iter()
        .map(|date| crate::recurrence::day_number(date) - start_day + 1)
        .filter(|index| *index >= 1)
        .collect();
    let final_count = count_with_exceptions(total_remaining.unwrap_or(1), &exception_indices);
    ContainedFollowingResult {
        blocks: vec![make_following_block(
            &split.following,
            BlockId::new(),
            &following_start_date,
            start_minutes,
            duration,
            Some(with_recurrence_count(
                &normalize_recurrence_rule(&base_rule),
                final_count.max(1) as u32,
            )),
            sorted_exceptions,
        )],
        delete_id: None,
    }
}

struct ContainedFollowingInput<'a> {
    block: &'a Block,
    split: SplitSeriesResult,
    base_rule: Option<String>,
    protected_block: &'a Block,
    moved_protected_block: &'a Block,
    split_date: DateKey,
    delta_days: i64,
    start_minutes: f64,
    duration: f64,
}

fn build_contained_following_blocks(input: ContainedFollowingInput<'_>) -> Option<ContainedFollowingResult> {
    let ContainedFollowingInput {
        block,
        split,
        base_rule,
        protected_block,
        moved_protected_block,
        split_date,
        delta_days,
        start_minutes,
        duration,
    } = input;
    let base_rule = base_rule?;
    let rule = parse_recurrence(Some(&base_rule))?;
    let series_start_key = date_key_of_timestamp(&block.start_time);
    let existing_count = recurrence_count(block.recurrence.as_deref()).map(|count| count as i64);
    let count_before = count_occurrences_up_to(&rule, &series_start_key, &add_days(&split_date, -1));
    let first_remaining_index = count_before + 1;
    let remaining_count = existing_count.map(|count| count - count_before);
    let exceptions_set: HashSet<DateKey> = block.recurrence_exceptions.iter().cloned().collect();
    let remaining_exception_dates: Vec<DateKey> = exceptions_set
        .iter()
        .filter(|date| *date >= &split_date)
        .filter(|date| {
            occurrence_index(&rule, &series_start_key, date).is_some_and(|index| {
                index >= first_remaining_index
                    && existing_count.is_none_or(|last| index <= last)
            })
        })
        .cloned()
        .collect();
    let total_remaining =
        remaining_count.map(|count| count - remaining_exception_dates.len() as i64);
    if total_remaining.is_some_and(|total| total <= 0) {
        return Some(ContainedFollowingResult {
            blocks: Vec::new(),
            delete_id: if split.before.is_none() {
                Some(block.id)
            } else {
                None
            },
        });
    }
    let mut first_actual_index = first_remaining_index;
    loop {
        if existing_count.is_some_and(|last| first_actual_index > last) {
            break;
        }
        let Some(date) = occurrence_date_at(&rule, &series_start_key, first_actual_index) else {
            break;
        };
        if !exceptions_set.contains(&date) {
            break;
        }
        first_actual_index += 1;
    }
    if existing_count.is_some_and(|last| first_actual_index > last) {
        return Some(ContainedFollowingResult {
            blocks: Vec::new(),
            delete_id: if split.before.is_none() {
                Some(block.id)
            } else {
                None
            },
        });
    }
    let Some(first_actual_date) = occurrence_date_at(&rule, &series_start_key, first_actual_index) else {
        return Some(ContainedFollowingResult {
            blocks: Vec::new(),
            delete_id: if split.before.is_none() {
                Some(block.id)
            } else {
                None
            },
        });
    };
    if delta_days == 0 {
        let mut kept_exceptions: Vec<DateKey> = remaining_exception_dates
            .into_iter()
            .filter(|date| date >= &first_actual_date)
            .collect();
        kept_exceptions.sort();
        let final_rule = match remaining_count {
            Some(_) => with_recurrence_count(
                &base_rule,
                (total_remaining.unwrap_or(1) + kept_exceptions.len() as i64).max(1) as u32,
            ),
            None => normalize_recurrence_rule(&base_rule),
        };
        return Some(ContainedFollowingResult {
            blocks: vec![make_following_block(
                &split.following,
                BlockId::new(),
                &first_actual_date,
                start_minutes,
                duration,
                Some(final_rule),
                kept_exceptions,
            )],
            delete_id: None,
        });
    }
    let last_slot_date = existing_count.and_then(|count| occurrence_date_at(&rule, &series_start_key, count));
    let pattern = compute_affected_pattern(
        protected_block,
        moved_protected_block,
        &split_date,
        delta_days,
        last_slot_date,
    )?;
    if rule.frequency == RecurrenceFrequency::Weekly {
        return Some(build_weekly_following_blocks(WeeklyFollowingInput {
            block_id: block.id,
            split,
            rule,
            series_start_key,
            split_date,
            delta_days,
            start_minutes,
            duration,
            existing_count,
            exceptions_set: &exceptions_set,
            pattern,
        }));
    }
    if rule.frequency == RecurrenceFrequency::Daily && rule.interval == 1 {
        return Some(build_daily_following_blocks(DailyFollowingInput {
            block_id: block.id,
            split,
            base_rule,
            rule,
            series_start_key,
            split_date,
            delta_days,
            start_minutes,
            duration,
            existing_count,
            first_remaining_index,
            total_remaining,
            exceptions_set: &exceptions_set,
            pattern,
        }));
    }
    None
}

pub fn apply_contained_block_moves(
    blocks: &[Block],
    protected_block: &Block,
    occurrence_date: &DateKey,
    target: &BlockMoveTarget,
    scope: RecurrenceScope,
) -> BlockMutation {
    if !has_recurrence(protected_block) && scope != RecurrenceScope::Occurrence {
        return BlockMutation::default();
    }
    let Some(original) = expand_block(protected_block, occurrence_date, occurrence_date)
        .into_iter()
        .find(|item| item.block.id == protected_block.id)
    else {
        return BlockMutation::default();
    };
    let duration = original.end_minutes - original.start_minutes;
    if (target.end_minutes - target.start_minutes) != duration {
        return BlockMutation::default();
    }
    let delta_minutes = target.start_minutes - original.start_minutes;
    let split_date = if scope == RecurrenceScope::Following && target.date_key < *occurrence_date {
        target.date_key.clone()
    } else {
        occurrence_date.clone()
    };
    let delta_days = if scope == RecurrenceScope::Following {
        diff_days(&split_date, &target.date_key)
    } else {
        diff_days(occurrence_date, &target.date_key)
    };
    if delta_minutes == 0.0 && delta_days == 0 {
        return BlockMutation::default();
    }
    let affected_start = if scope == RecurrenceScope::Series {
        add_days(occurrence_date, -366)
    } else {
        split_date.clone()
    };
    let affected_end = if scope == RecurrenceScope::Series {
        add_days(occurrence_date, 366)
    } else {
        add_days(&split_date, 366)
    };
    let mut affected_dates: Vec<DateKey> = if scope == RecurrenceScope::Occurrence {
        vec![occurrence_date.clone()]
    } else {
        expand_block(protected_block, &affected_start, &affected_end)
            .into_iter()
            .filter(|occurrence| occurrence.block.id == protected_block.id)
            .map(|occurrence| occurrence.date_key)
            .collect()
    };
    let mut moved_protected_block: Option<Block> = None;
    if scope != RecurrenceScope::Occurrence {
        let moved_protected = apply_block_move(protected_block, occurrence_date, target, scope);
        let moved_block = moved_protected
            .save
            .iter()
            .find(|item| item.id != protected_block.id)
            .or_else(|| moved_protected.save.first())
            .cloned();
        if let Some(moved_block) = moved_block {
            let mapped_occurrence = add_days(occurrence_date, delta_days);
            let moved_start = if scope == RecurrenceScope::Series {
                add_days(&mapped_occurrence, -366)
            } else {
                split_date.clone()
            };
            let moved_end = if scope == RecurrenceScope::Series {
                add_days(&mapped_occurrence, 366)
            } else {
                add_days(&split_date, 366)
            };
            let moved_dates: HashSet<DateKey> = expand_block(&moved_block, &moved_start, &moved_end)
                .into_iter()
                .map(|occurrence| occurrence.date_key)
                .collect();
            affected_dates = affected_dates
                .into_iter()
                .filter(|date| moved_dates.contains(&add_days(date, delta_days)))
                .collect();
            moved_protected_block = Some(moved_block);
        }
    }
    let affected_date_set: HashSet<DateKey> = affected_dates.iter().cloned().collect();
    let mut contained_order: Vec<BlockId> = Vec::new();
    let mut contained_blocks: HashMap<BlockId, Block> = HashMap::new();
    for date_key in &affected_dates {
        for occurrence in expand_blocks(blocks, date_key, date_key) {
            if occurrence.block.id == protected_block.id {
                continue;
            }
            if occurrence.block.block_type == BlockType::Protected || occurrence.block.is_all_day {
                continue;
            }
            if occurrence.start_minutes < original.start_minutes
                || occurrence.end_minutes > original.end_minutes
            {
                continue;
            }
            if !contained_blocks.contains_key(&occurrence.block.id) {
                contained_order.push(occurrence.block.id);
            }
            contained_blocks.insert(occurrence.block.id, occurrence.block.clone());
        }
    }
    let mut save: Vec<Block> = Vec::new();
    let mut remove: Vec<BlockId> = Vec::new();
    for id in contained_order {
        let Some(block) = contained_blocks.remove(&id) else {
            continue;
        };
        if !has_recurrence(&block) {
            let date_key = affected_dates.iter().find(|date| {
                expand_block(&block, date, date).into_iter().any(|occurrence| {
                    occurrence.block.id == block.id
                        && occurrence.start_minutes >= original.start_minutes
                        && occurrence.end_minutes <= original.end_minutes
                })
            });
            let Some(date_key) = date_key else {
                continue;
            };
            let Some(occurrence) = expand_block(&block, date_key, date_key)
                .into_iter()
                .find(|item| item.block.id == block.id)
            else {
                continue;
            };
            let start = (occurrence.start_minutes + delta_minutes)
                .round()
                .clamp(0.0, 1440.0 - 15.0);
            let end = (occurrence.end_minutes + delta_minutes)
                .round()
                .clamp(start + 15.0, 1440.0);
            let target_date = add_days(date_key, delta_days);
            save.push(Block {
                start_time: timestamp_for(&target_date, start),
                end_time: timestamp_for(&target_date, end),
                ..block.clone()
            });
            continue;
        }
        if scope == RecurrenceScope::Occurrence || !has_recurrence(protected_block) {
            let Some(occurrence) = expand_block(&block, occurrence_date, occurrence_date)
                .into_iter()
                .find(|item| item.block.id == block.id)
            else {
                continue;
            };
            let Some(split) = split_block_occurrence(&block, occurrence_date) else {
                continue;
            };
            let start = (occurrence.start_minutes + delta_minutes)
                .round()
                .clamp(0.0, 1440.0 - 15.0);
            let end = (occurrence.end_minutes + delta_minutes)
                .round()
                .clamp(start + 15.0, 1440.0);
            let target_date = add_days(occurrence_date, delta_days);
            save.push(split.series);
            save.push(Block {
                start_time: timestamp_for(&target_date, start),
                end_time: timestamp_for(&target_date, end),
                ..split.single
            });
            continue;
        }
        if scope == RecurrenceScope::Series {
            let new_start = shift_timestamp(&block.start_time, delta_days, delta_minutes);
            let new_end = shift_timestamp(&block.end_time, delta_days, delta_minutes);
            let new_start_date = date_key_of_timestamp(&new_start);
            let exceptions: Vec<DateKey> = block
                .recurrence_exceptions
                .iter()
                .map(|date| add_days(date, delta_days))
                .filter(|date| date >= &new_start_date)
                .collect();
            save.push(Block {
                start_time: new_start,
                end_time: new_end,
                recurrence_exceptions: exceptions,
                ..block.clone()
            });
            continue;
        }
        let Some(split) = split_series_for_following(&block, &split_date) else {
            continue;
        };
        let base_rule = split.following.recurrence.clone().or_else(|| block.recurrence.clone());
        let start_minutes = timestamp_minutes_of_day(&split.following.start_time) + delta_minutes;
        let duration = minutes_between(&split.following.start_time, &split.following.end_time).max(15.0);
        let built = match &moved_protected_block {
            Some(moved) => build_contained_following_blocks(ContainedFollowingInput {
                block: &block,
                split: split.clone(),
                base_rule: base_rule.clone(),
                protected_block,
                moved_protected_block: moved,
                split_date: split_date.clone(),
                delta_days,
                start_minutes,
                duration,
            }),
            None => None,
        };
        if let Some(built) = built {
            if let Some(before) = split.before.clone() {
                save.push(before);
            }
            let mut ordered = built.blocks;
            ordered.sort_by(|a, b| {
                a.start_time
                    .to_utc()
                    .cmp(&b.start_time.to_utc())
                    .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
            });
            let has_before = split.before.is_some();
            for (index, following_block) in ordered.into_iter().enumerate() {
                if has_before {
                    save.push(Block {
                        id: if index == 0 {
                            split.following.id
                        } else {
                            following_block.id
                        },
                        ..following_block
                    });
                } else {
                    save.push(Block {
                        id: if index == 0 { block.id } else { following_block.id },
                        is_completed: if index == 0 {
                            block.is_completed
                        } else {
                            following_block.is_completed
                        },
                        ..following_block
                    });
                }
            }
            if let Some(delete_id) = built.delete_id {
                remove.push(delete_id);
            }
            continue;
        }
        let base_rule = base_rule.unwrap_or_default();
        let remaining_count = recurrence_count(Some(&base_rule)).map(|count| count as i64);
        let mut remaining_exception_count = 0i64;
        if remaining_count.is_some() {
            if let (Some(block_rule), Some(existing_count)) = (
                parse_recurrence(block.recurrence.as_deref()),
                recurrence_count(block.recurrence.as_deref()),
            ) {
                let series_start = date_key_of_timestamp(&block.start_time);
                let first_remaining_index = count_occurrences_before(&block, &split_date) as i64 + 1;
                for date in &block.recurrence_exceptions {
                    if date < &split_date {
                        continue;
                    }
                    let Some(index) = occurrence_index(&block_rule, &series_start, date) else {
                        continue;
                    };
                    if index < first_remaining_index {
                        continue;
                    }
                    if index > existing_count as i64 {
                        continue;
                    }
                    remaining_exception_count += 1;
                }
            }
        }
        let actual_remaining_count = remaining_count.map(|count| (count - remaining_exception_count).max(0));
        if actual_remaining_count == Some(0) {
            if let Some(before) = split.before.clone() {
                save.push(before);
            } else {
                remove.push(block.id);
            }
            continue;
        }
        let parsed_base = parse_recurrence(Some(&base_rule));
        let gap_days = parsed_base
            .as_ref()
            .map(|rule| {
                if rule.frequency == RecurrenceFrequency::Daily {
                    rule.interval as i64
                } else {
                    rule.interval as i64 * 7
                }
            })
            .unwrap_or(7);
        let horizon_days = match remaining_count {
            Some(count) => {
                let span = (count as i64)
                    .saturating_mul(gap_days.max(1))
                    .saturating_add(gap_days.max(1));
                (366 * 100).min(366.max(span))
            }
            None => 366,
        };
        let horizon_end =
            try_add_days(&split_date, horizon_days).unwrap_or_else(|| add_days(&split_date, horizon_days));
        let mut block_affected_dates = affected_dates.clone();
        let mut block_affected_date_set = affected_date_set.clone();
        if remaining_count.is_some() && delta_days != 0 {
            if let Some(moved) = &moved_protected_block {
                let moved_end = try_add_days(&horizon_end, delta_days)
                    .unwrap_or_else(|| add_days(&horizon_end, delta_days));
                let moved_dates: HashSet<DateKey> =
                    expand_block(moved, &split_date, &moved_end)
                        .into_iter()
                        .map(|occurrence| occurrence.date_key)
                        .collect();
                block_affected_dates = expand_block(protected_block, &split_date, &horizon_end)
                    .into_iter()
                    .filter(|occurrence| occurrence.block.id == protected_block.id)
                    .map(|occurrence| occurrence.date_key)
                    .filter(|date| {
                        try_add_days(date, delta_days)
                            .is_some_and(|mapped| moved_dates.contains(&mapped))
                    })
                    .collect();
                block_affected_date_set = block_affected_dates.iter().cloned().collect();
            }
        }
        let mut mapped_dates: HashSet<DateKey> = HashSet::new();
        let mut following_start_date: Option<DateKey> = None;
        let mut following_end_date: Option<DateKey> = None;
        for occurrence in expand_block(&block, &split_date, &horizon_end) {
            let mapped_date = if block_affected_date_set.contains(&occurrence.date_key) {
                try_add_days(&occurrence.date_key, delta_days)
                    .unwrap_or_else(|| add_days(&occurrence.date_key, delta_days))
            } else {
                occurrence.date_key.clone()
            };
            mapped_dates.insert(mapped_date.clone());
            if following_start_date.as_ref().is_none_or(|current| mapped_date < *current) {
                following_start_date = Some(mapped_date.clone());
            }
            if following_end_date.as_ref().is_none_or(|current| mapped_date > *current) {
                following_end_date = Some(mapped_date);
            }
        }
        let start_date = following_start_date.clone().unwrap_or_else(|| {
            date_key_of_timestamp(&shift_timestamp(&split.following.start_time, delta_days, 0.0))
        });
        let new_start = timestamp_for(&start_date, start_minutes);
        let new_end = timestamp_for(&start_date, start_minutes + duration);
        let new_start_date = date_key_of_timestamp(&new_start);
        let rule = ensure_recurrence_includes_date(
            &shift_contained_weekdays(&base_rule, delta_days, &block_affected_dates),
            &new_start_date,
        );
        let mut exceptions: HashSet<DateKey> = HashSet::new();
        let mut generated_exception_count = 0usize;
        let parsed_rule = parse_recurrence(Some(&rule));
        if parsed_rule.as_ref().and_then(|rule| rule.weekdays.as_ref()).is_some()
            && following_start_date.is_some()
            && following_end_date.is_some()
        {
            let generated = Block {
                start_time: new_start.clone(),
                end_time: new_end.clone(),
                recurrence: Some(crate::recurrence::without_recurrence_count(&rule)),
                recurrence_exceptions: Vec::new(),
                ..split.following.clone()
            };
            for occurrence in expand_block(
                &generated,
                following_start_date.as_ref().expect("checked"),
                following_end_date.as_ref().expect("checked"),
            ) {
                if !mapped_dates.contains(&occurrence.date_key) {
                    exceptions.insert(occurrence.date_key);
                    generated_exception_count += 1;
                }
            }
        }
        let affected_weekdays: HashSet<u8> = block_affected_dates.iter().map(weekday_of).collect();
        for date in &block.recurrence_exceptions {
            if date <= &split_date {
                continue;
            }
            let mapped_date = if affected_weekdays.contains(&weekday_of(date)) {
                add_days(date, delta_days)
            } else {
                date.clone()
            };
            if mapped_date >= new_start_date && !mapped_dates.contains(&mapped_date) {
                exceptions.insert(mapped_date);
            }
        }
        let mut exception_indices: Vec<i64> = Vec::new();
        if let Some(parsed_rule) = &parsed_rule {
            if parsed_rule.weekdays.is_none() {
                for date in &exceptions {
                    if let Some(index) = occurrence_index(parsed_rule, &new_start_date, date) {
                        if index >= 1 {
                            exception_indices.push(index);
                        }
                    }
                }
            }
        }
        let final_rule = if remaining_count.is_some() {
            if parsed_rule.as_ref().and_then(|rule| rule.weekdays.as_ref()).is_some() {
                with_recurrence_count(
                    &rule,
                    (mapped_dates.len() + generated_exception_count).max(1) as u32,
                )
            } else {
                with_recurrence_count(
                    &rule,
                    count_with_exceptions(actual_remaining_count.unwrap_or(1).max(1), &exception_indices)
                        as u32,
                )
            }
        } else {
            rule
        };
        let mut exception_dates: Vec<DateKey> = exceptions.into_iter().collect();
        exception_dates.sort();
        if let Some(before) = split.before.clone() {
            save.push(before);
            save.push(Block {
                start_time: new_start,
                end_time: new_end,
                recurrence: Some(final_rule),
                recurrence_exceptions: exception_dates,
                ..split.following
            });
        } else {
            save.push(Block {
                start_time: new_start,
                end_time: new_end,
                recurrence: Some(final_rule),
                recurrence_exceptions: exception_dates,
                ..block.clone()
            });
        }
    }
    BlockMutation {
        save,
        delete: remove,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::date::add_days;
    use crate::domain::{BlockType, CalendarSettings, ProtectedTimeScope, Timestamp, WeekStart};
    use crate::tasks::{create_task, CreateTaskInput};

    fn dk(value: &str) -> DateKey {
        DateKey::new(value).unwrap()
    }

    fn ts(value: &str) -> Timestamp {
        Timestamp::new(value).unwrap()
    }

    fn lunch() -> Block {
        create_block(CreateBlockInput {
            title: "lunch".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 11.0 * 60.0 + 15.0,
            end_minutes: 12.0 * 60.0 + 30.0,
            block_type: Some(BlockType::Event),
            recurrence: Some("FREQ=DAILY".into()),
            excluded_from_focus_score: true,
            ..Default::default()
        })
    }

    fn weekday_protected() -> Block {
        create_block(CreateBlockInput {
            title: "Deep work".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 9.0 * 60.0,
            end_minutes: 11.0 * 60.0,
            block_type: Some(BlockType::Protected),
            recurrence: Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR".into()),
            ..Default::default()
        })
    }

    fn dates(blocks: &[Block], start: &str, end: &str) -> Vec<String> {
        expand_blocks(blocks, &dk(start), &dk(end))
            .into_iter()
            .map(|item| item.date_key.as_str().to_string())
            .collect()
    }

    fn local_hour(timestamp: &Timestamp) -> u32 {
        use chrono::Timelike;
        timestamp.to_datetime().with_timezone(&chrono::Local).hour()
    }

    fn local_day(timestamp: &Timestamp) -> u32 {
        use chrono::Datelike;
        timestamp.to_datetime().with_timezone(&chrono::Local).day()
    }

    #[test]
    fn creates_blocks_with_defaults_and_clamps_times() {
        let block = create_block(CreateBlockInput {
            title: "Write spec".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 9.0 * 60.0,
            end_minutes: 10.0 * 60.0,
            ..Default::default()
        });
        assert_eq!(block.block_type, BlockType::Task);
        assert!(block.recurrence.is_none());
        assert!(block.recurrence_exceptions.is_empty());
        assert_eq!(local_hour(&block.start_time), 9);
        assert_eq!(local_hour(&block.end_time), 10);

        let clamped = create_block(CreateBlockInput {
            title: "Late".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 1430.0,
            end_minutes: 1500.0,
            ..Default::default()
        });
        assert_eq!(local_hour(&clamped.start_time), 23);
        assert_eq!(local_hour(&clamped.end_time), 0);
        assert_eq!(local_day(&clamped.end_time), 22);
    }

    #[test]
    fn creates_ritual_blocks_for_daily_and_weekly_syncs() {
        let daily = create_ritual_block(Ritual::DailySync, &dk("2026-12-21"), 9.0 * 60.0);
        assert_eq!(daily.block_type, BlockType::Ritual);
        assert_eq!(daily.ritual, Some(Ritual::DailySync));
        assert_eq!(daily.title, "Daily sync");
        assert_eq!(
            daily.recurrence.as_deref(),
            Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")
        );
        assert!(daily.excluded_from_focus_score);
        assert_eq!(minutes_between(&daily.start_time, &daily.end_time), 30.0);
        assert_eq!(dates(&[daily], "2026-12-21", "2026-12-25").len(), 5);

        let weekly = create_ritual_block(Ritual::WeeklySync, &dk("2026-12-25"), 16.0 * 60.0);
        assert_eq!(weekly.ritual, Some(Ritual::WeeklySync));
        assert_eq!(weekly.title, "Weekly sync");
        assert_eq!(weekly.recurrence.as_deref(), Some("FREQ=WEEKLY"));
        assert_eq!(dates(&[weekly], "2026-12-21", "2026-12-31"), ["2026-12-25"]);
    }

    #[test]
    fn duplicates_a_block_to_the_next_day_as_a_single_copy() {
        let source = lunch();
        let copy = duplicate_block_to_next_day(&source, &dk("2026-12-22"));
        assert_ne!(copy.id, source.id);
        assert!(copy.recurrence.is_none());
        assert!(copy.recurrence_exceptions.is_empty());
        assert!(!copy.is_completed);
        assert_eq!(local_day(&copy.start_time), 23);
        assert_eq!(local_hour(&copy.start_time), 11);
        assert_eq!(local_hour(&copy.end_time), 12);
        assert_eq!(timestamp_minutes_of_day(&copy.start_time), 675.0);
        assert_eq!(timestamp_minutes_of_day(&copy.end_time), 750.0);

        let all_day = create_block(CreateBlockInput {
            title: "Winter break".into(),
            date_key: dk("2026-12-25"),
            start_minutes: 0.0,
            end_minutes: 1440.0,
            is_all_day: true,
            ..Default::default()
        });
        let all_day_copy = duplicate_block_to_next_day(&all_day, &dk("2026-12-25"));
        assert!(all_day_copy.is_all_day);
        assert_eq!(local_day(&all_day_copy.start_time), 26);
        assert_eq!(local_day(&all_day_copy.end_time), 27);
    }

    #[test]
    fn pastes_blocks_and_converts_between_all_day_and_timed() {
        let source = lunch();
        let copy = paste_block_at(&source, &dk("2026-12-22"), 14.0 * 60.0, Some(16.0 * 60.0));
        assert_eq!(local_hour(&copy.start_time), 14);
        assert_eq!(local_hour(&copy.end_time), 16);
        let pasted = paste_block_at(&source, &dk("2026-12-24"), 14.0 * 60.0, None);
        assert_ne!(pasted.id, source.id);
        assert!(pasted.recurrence.is_none());
        assert_eq!(timestamp_minutes_of_day(&pasted.start_time), 14.0 * 60.0);
        assert_eq!(timestamp_minutes_of_day(&pasted.end_time), 15.0 * 60.0 + 15.0);
        let late = paste_block_at(&source, &dk("2026-12-24"), 23.0 * 60.0 + 30.0, None);
        assert_eq!(local_hour(&late.end_time), 0);
        assert_eq!(local_day(&late.end_time), 25);
        let all_day = create_block(CreateBlockInput {
            title: "Winter break".into(),
            date_key: dk("2026-12-25"),
            start_minutes: 0.0,
            end_minutes: 1440.0,
            is_all_day: true,
            ..Default::default()
        });
        let pasted_all_day = paste_block_at(&all_day, &dk("2026-12-21"), 600.0, None);
        assert!(pasted_all_day.is_all_day);
        assert_eq!(local_day(&pasted_all_day.start_time), 21);
        assert_eq!(local_day(&pasted_all_day.end_time), 22);

        let timed = create_block(CreateBlockInput {
            title: "Write spec".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 9.0 * 60.0,
            end_minutes: 10.0 * 60.0,
            ..Default::default()
        });
        let all_day = block_to_all_day(&timed, &dk("2026-12-22"));
        assert!(all_day.is_all_day);
        assert_eq!(local_day(&all_day.start_time), 22);
        assert_eq!(local_day(&all_day.end_time), 23);
        let back = block_from_all_day(&all_day, &dk("2026-12-23"), 14.0 * 60.0, 90.0);
        assert!(!back.is_all_day);
        assert_eq!(local_hour(&back.start_time), 14);
        assert_eq!(local_hour(&back.end_time), 15);
        assert_eq!(timestamp_minutes_of_day(&back.end_time), 15.0 * 60.0 + 30.0);
    }

    #[test]
    fn applies_edits_to_one_occurrence_following_or_all_instances() {
        let block = weekday_protected();
        let occurrence = apply_block_edit(
            &block,
            &dk("2026-12-23"),
            &BlockChanges::title("Deep work (moved)"),
            RecurrenceScope::Occurrence,
        );
        assert_eq!(occurrence.save.len(), 2);
        let series = occurrence.save.iter().find(|b| b.id == block.id).unwrap();
        let single = occurrence.save.iter().find(|b| b.id != block.id).unwrap();
        assert!(series.recurrence_exceptions.contains(&dk("2026-12-23")));
        assert_eq!(single.title, "Deep work (moved)");
        assert!(single.recurrence.is_none());
        assert_eq!(local_hour(&single.start_time), 9);

        let following = apply_block_edit(
            &block,
            &dk("2026-12-23"),
            &BlockChanges::title("Deep work v2"),
            RecurrenceScope::Following,
        );
        assert_eq!(following.save.len(), 2);
        let before = following.save.iter().find(|b| b.id == block.id).unwrap();
        let after = following.save.iter().find(|b| b.id != block.id).unwrap();
        assert_eq!(
            before.recurrence.as_deref(),
            Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=2")
        );
        assert_eq!(before.title, "Deep work");
        assert_eq!(after.title, "Deep work v2");
        assert_eq!(dates(&[after.clone()], "2026-12-21", "2026-12-25"), ["2026-12-23", "2026-12-24", "2026-12-25"]);

        let all = apply_block_edit(
            &block,
            &dk("2026-12-23"),
            &BlockChanges::title("Deep work all"),
            RecurrenceScope::Series,
        );
        assert_eq!(all.save.len(), 1);
        assert_eq!(all.save[0].id, block.id);
        assert_eq!(all.save[0].title, "Deep work all");
        assert_eq!(all.save[0].recurrence, block.recurrence);
    }

    #[test]
    fn shifts_the_whole_series_and_handles_independent_start_and_end_changes() {
        let block = weekday_protected();
        let changes = BlockChanges {
            start_time: Some(timestamp_for(&dk("2026-12-23"), 10.0 * 60.0)),
            end_time: Some(timestamp_for(&dk("2026-12-23"), 12.0 * 60.0)),
            ..Default::default()
        };
        let all = apply_block_edit(&block, &dk("2026-12-23"), &changes, RecurrenceScope::Series);
        let updated = &all.save[0];
        assert_eq!(local_day(&updated.start_time), 21);
        assert_eq!(local_hour(&updated.start_time), 10);
        assert_eq!(local_hour(&updated.end_time), 12);
        let occurrences = expand_blocks(&[updated.clone()], &dk("2026-12-21"), &dk("2026-12-25"));
        assert!(occurrences
            .iter()
            .all(|item| item.start_minutes == 600.0 && item.end_minutes == 720.0));

        let following = apply_block_edit(&block, &dk("2026-12-23"), &changes, RecurrenceScope::Following);
        let after = following.save.iter().find(|b| b.id != block.id).unwrap();
        assert_eq!(local_hour(&after.start_time), 10);
        assert_eq!(local_hour(&after.end_time), 12);
        let before = following.save.iter().find(|b| b.id == block.id).unwrap();
        assert_eq!(local_hour(&before.start_time), 9);

        let end_only = apply_block_edit(
            &block,
            &dk("2026-12-23"),
            &BlockChanges {
                start_time: Some(timestamp_for(&dk("2026-12-23"), 9.0 * 60.0)),
                end_time: Some(timestamp_for(&dk("2026-12-23"), 12.0 * 60.0)),
                ..Default::default()
            },
            RecurrenceScope::Series,
        );
        assert_eq!(local_hour(&end_only.save[0].end_time), 12);
        let shorter = apply_block_edit(
            &block,
            &dk("2026-12-23"),
            &BlockChanges {
                start_time: Some(timestamp_for(&dk("2026-12-23"), 10.0 * 60.0)),
                end_time: Some(timestamp_for(&dk("2026-12-23"), 11.0 * 60.0)),
                ..Default::default()
            },
            RecurrenceScope::Series,
        );
        let occurrences = expand_blocks(&shorter.save, &dk("2026-12-21"), &dk("2026-12-25"));
        assert!(occurrences
            .iter()
            .all(|item| item.start_minutes == 600.0 && item.end_minutes == 660.0));
    }

    #[test]
    fn keeps_earlier_occurrences_when_an_all_day_series_becomes_timed() {
        let all_day = block_to_all_day(&weekday_protected(), &dk("2026-12-21"));
        let timed = apply_block_edit(
            &all_day,
            &dk("2026-12-23"),
            &BlockChanges {
                is_all_day: Some(false),
                start_time: Some(timestamp_for(&dk("2026-12-23"), 14.0 * 60.0)),
                end_time: Some(timestamp_for(&dk("2026-12-23"), 15.0 * 60.0)),
                ..Default::default()
            },
            RecurrenceScope::Series,
        );
        let timed = &timed.save[0];
        assert!(!timed.is_all_day);
        let occurrences = expand_blocks(&[timed.clone()], &dk("2026-12-21"), &dk("2026-12-25"));
        assert_eq!(
            occurrences
                .iter()
                .map(|item| item.date_key.as_str().to_string())
                .collect::<Vec<_>>(),
            ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"]
        );
        assert!(occurrences
            .iter()
            .all(|item| item.start_minutes == 840.0 && item.end_minutes == 900.0));
    }

    #[test]
    fn does_not_duplicate_occurrences_when_following_moves_earlier() {
        let block = weekday_protected();
        let moved = apply_block_move(
            &block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-22"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 12.0 * 60.0,
            },
            RecurrenceScope::Following,
        );
        let before = moved.save.iter().find(|b| b.id == block.id).unwrap();
        let after = moved.save.iter().find(|b| b.id != block.id).unwrap();
        assert_eq!(
            before.recurrence.as_deref(),
            Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=1")
        );
        assert_eq!(dates(&[before.clone()], "2026-12-21", "2026-12-25"), ["2026-12-21"]);
        assert_eq!(
            dates(&[after.clone()], "2026-12-21", "2026-12-25"),
            ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"]
        );
    }

    #[test]
    fn converts_only_the_moved_occurrence_or_following_part_to_all_day() {
        let block = weekday_protected();
        let occurrence = apply_block_all_day_move(&block, &dk("2026-12-23"), &dk("2026-12-23"), RecurrenceScope::Occurrence);
        let series = occurrence.save.iter().find(|b| b.id == block.id).unwrap();
        let single = occurrence.save.iter().find(|b| b.id != block.id).unwrap();
        assert!(!series.is_all_day);
        assert!(series.recurrence_exceptions.contains(&dk("2026-12-23")));
        assert!(single.is_all_day);
        assert_eq!(
            dates(&[series.clone()], "2026-12-21", "2026-12-25"),
            ["2026-12-21", "2026-12-22", "2026-12-24", "2026-12-25"]
        );

        let following = apply_block_all_day_move(&block, &dk("2026-12-23"), &dk("2026-12-23"), RecurrenceScope::Following);
        let before = following.save.iter().find(|b| b.id == block.id).unwrap();
        let after = following.save.iter().find(|b| b.id != block.id).unwrap();
        assert!(!before.is_all_day);
        assert!(after.is_all_day);
        assert_eq!(dates(&[before.clone()], "2026-12-21", "2026-12-25"), ["2026-12-21", "2026-12-22"]);

        let all = apply_block_all_day_move(&block, &dk("2026-12-23"), &dk("2026-12-24"), RecurrenceScope::Series);
        let updated = &all.save[0];
        assert!(updated.is_all_day);
        assert_eq!(local_day(&updated.start_time), 22);
        assert_eq!(local_day(&updated.end_time), 23);
    }

    #[test]
    fn moves_following_to_dates_not_part_of_the_recurrence() {
        let series = create_block(CreateBlockInput {
            title: "Standup".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 9.0 * 60.0,
            end_minutes: 10.0 * 60.0,
            recurrence: Some("FREQ=WEEKLY;BYDAY=MO,WE,FR".into()),
            ..Default::default()
        });
        let earlier = apply_block_move(
            &series,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-22"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 11.0 * 60.0,
            },
            RecurrenceScope::Following,
        );
        let before = earlier.save.iter().find(|b| b.id == series.id).unwrap();
        let after = earlier.save.iter().find(|b| b.id != series.id).unwrap();
        assert_eq!(dates(&[before.clone()], "2026-12-21", "2026-12-25"), ["2026-12-21"]);
        let earlier_occurrences = expand_blocks(&[after.clone()], &dk("2026-12-21"), &dk("2026-12-25"));
        assert_eq!(
            earlier_occurrences
                .iter()
                .map(|item| item.date_key.as_str().to_string())
                .collect::<Vec<_>>(),
            ["2026-12-22", "2026-12-23", "2026-12-25"]
        );
        assert_eq!(
            earlier_occurrences
                .iter()
                .find(|item| item.date_key == dk("2026-12-22"))
                .unwrap()
                .start_minutes,
            600.0
        );

        let later = apply_block_move(
            &series,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-26"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 11.0 * 60.0,
            },
            RecurrenceScope::Following,
        );
        let before_later = later.save.iter().find(|b| b.id == series.id).unwrap();
        let after_later = later.save.iter().find(|b| b.id != series.id).unwrap();
        assert_eq!(dates(&[before_later.clone()], "2026-12-21", "2026-12-27"), ["2026-12-21"]);
        let later_dates = dates(&[after_later.clone()], "2026-12-21", "2026-12-31");
        assert!(later_dates.contains(&"2026-12-26".to_string()));
        assert!(later_dates.contains(&"2026-12-28".to_string()));
        assert!(!later_dates.contains(&"2026-12-23".to_string()));
    }

    #[test]
    fn moves_one_occurrence_following_or_all_instances() {
        let block = weekday_protected();
        let target = BlockMoveTarget {
            date_key: dk("2026-12-24"),
            start_minutes: 10.0 * 60.0,
            end_minutes: 12.0 * 60.0,
        };
        let occurrence = apply_block_move(&block, &dk("2026-12-23"), &target, RecurrenceScope::Occurrence);
        let single = occurrence.save.iter().find(|b| b.id != block.id).unwrap();
        assert_eq!(local_day(&single.start_time), 24);
        assert_eq!(local_hour(&single.start_time), 10);
        assert!(occurrence
            .save
            .iter()
            .find(|b| b.id == block.id)
            .unwrap()
            .recurrence_exceptions
            .contains(&dk("2026-12-23")));

        let following = apply_block_move(&block, &dk("2026-12-23"), &target, RecurrenceScope::Following);
        let before = following.save.iter().find(|b| b.id == block.id).unwrap();
        let after = following.save.iter().find(|b| b.id != block.id).unwrap();
        assert_eq!(
            before.recurrence.as_deref(),
            Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=2")
        );
        assert_eq!(local_day(&after.start_time), 24);
        assert_eq!(local_hour(&after.start_time), 10);
        assert_eq!(local_hour(&after.end_time), 12);
        assert_eq!(dates(&[after.clone()], "2026-12-21", "2026-12-25"), ["2026-12-24", "2026-12-25"]);

        let all = apply_block_move(&block, &dk("2026-12-23"), &target, RecurrenceScope::Series);
        let updated = &all.save[0];
        assert_eq!(local_day(&updated.start_time), 22);
        assert_eq!(local_hour(&updated.start_time), 10);
        assert_eq!(local_hour(&updated.end_time), 12);
        let occurrences = expand_blocks(&[updated.clone()], &dk("2026-12-21"), &dk("2026-12-25"));
        assert_eq!(
            occurrences
                .iter()
                .map(|item| item.date_key.as_str().to_string())
                .collect::<Vec<_>>(),
            ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"]
        );
        assert!(occurrences.iter().all(|item| item.start_minutes == 600.0));
    }

    #[test]
    fn deletes_one_occurrence_following_or_all_instances() {
        let block = lunch();
        let occurrence = apply_block_delete(&block, &dk("2026-12-23"), RecurrenceScope::Occurrence);
        assert!(occurrence.delete.is_empty());
        assert!(occurrence.save[0].recurrence_exceptions.contains(&dk("2026-12-23")));
        let following = apply_block_delete(&block, &dk("2026-12-23"), RecurrenceScope::Following);
        assert!(following.delete.is_empty());
        assert_eq!(following.save[0].recurrence.as_deref(), Some("FREQ=DAILY;COUNT=2"));
        assert_eq!(dates(&following.save, "2026-12-21", "2026-12-25"), ["2026-12-21", "2026-12-22"]);
        let first_following = apply_block_delete(&block, &dk("2026-12-21"), RecurrenceScope::Following);
        assert_eq!(first_following.delete, vec![block.id]);
        let series = apply_block_delete(&block, &dk("2026-12-23"), RecurrenceScope::Series);
        assert_eq!(series.delete, vec![block.id]);
    }

    #[test]
    fn converts_a_recurring_block_to_all_day_for_each_scope() {
        let block = weekday_protected();
        let occurrence = apply_block_all_day_change(&block, &dk("2026-12-23"), true, RecurrenceScope::Occurrence);
        let single = occurrence.save.iter().find(|b| b.id != block.id).unwrap();
        assert!(single.is_all_day);
        assert_eq!(local_day(&single.start_time), 23);
        assert_eq!(local_day(&single.end_time), 24);
        let following = apply_block_all_day_change(&block, &dk("2026-12-23"), true, RecurrenceScope::Following);
        let after = following.save.iter().find(|b| b.id != block.id).unwrap();
        assert!(after.is_all_day);
        assert_eq!(local_day(&after.start_time), 23);
        assert_eq!(local_day(&after.end_time), 24);
        let all = apply_block_all_day_change(&block, &dk("2026-12-23"), true, RecurrenceScope::Series);
        let updated = &all.save[0];
        assert!(updated.is_all_day);
        assert_eq!(local_day(&updated.start_time), 21);
        assert_eq!(local_day(&updated.end_time), 22);
    }

    #[test]
    fn ignores_edits_for_an_occurrence_that_does_not_exist() {
        let mut block = lunch();
        block.recurrence_exceptions = vec![dk("2026-12-23")];
        assert_eq!(
            apply_block_edit(&block, &dk("2026-12-23"), &BlockChanges::title("Nope"), RecurrenceScope::Occurrence),
            BlockMutation::default()
        );
        assert_eq!(
            apply_block_edit(&block, &dk("2026-12-23"), &BlockChanges::title("Nope"), RecurrenceScope::Series),
            BlockMutation::default()
        );
    }

    #[test]
    fn shifts_recurrence_exceptions_when_a_series_moves_across_days() {
        let mut series = create_block(CreateBlockInput {
            title: "Standup".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 9.0 * 60.0,
            end_minutes: 10.0 * 60.0,
            recurrence: Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR".into()),
            ..Default::default()
        });
        series.recurrence_exceptions = vec![dk("2026-12-23")];
        let moved = apply_block_move(
            &series,
            &dk("2026-12-22"),
            &BlockMoveTarget {
                date_key: dk("2026-12-23"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 11.0 * 60.0,
            },
            RecurrenceScope::Series,
        );
        assert_eq!(moved.save[0].recurrence_exceptions, vec![dk("2026-12-24")]);
        let edited = apply_block_edit(
            &series,
            &dk("2026-12-22"),
            &BlockChanges {
                start_time: Some(timestamp_for(&dk("2026-12-23"), 10.0 * 60.0)),
                end_time: Some(timestamp_for(&dk("2026-12-23"), 11.0 * 60.0)),
                ..Default::default()
            },
            RecurrenceScope::Series,
        );
        assert_eq!(edited.save[0].recurrence_exceptions, vec![dk("2026-12-24")]);
    }

    #[test]
    fn filters_protected_time_by_scope() {
        let block = weekday_protected();
        let today = dk("2026-12-23");
        let visible = |date: &str, scope: ProtectedTimeScope| {
            let settings = CalendarSettings {
                protected_time_scope: scope,
                ..Default::default()
            };
            let visibility = CalendarVisibilitySettings::from_settings(&settings, WeekStart::Monday);
            is_occurrence_visible(&block, &dk(date), &today, &visibility, None)
        };
        assert!(visible("2026-12-21", ProtectedTimeScope::FullWeek));
        assert!(visible("2026-12-25", ProtectedTimeScope::FullWeek));
        assert!(!visible("2026-12-21", ProtectedTimeScope::RemainingWeek));
        assert!(visible("2026-12-23", ProtectedTimeScope::RemainingWeek));
        assert!(visible("2026-12-25", ProtectedTimeScope::RemainingWeek));
        assert!(!visible("2026-12-21", ProtectedTimeScope::Today));
        assert!(visible("2026-12-23", ProtectedTimeScope::Today));
        assert!(!visible("2026-12-25", ProtectedTimeScope::Today));
        let next_monday = add_days(&dk("2026-12-25"), 3);
        let visibility = CalendarVisibilitySettings::from_settings(
            &CalendarSettings {
                protected_time_scope: ProtectedTimeScope::RemainingWeek,
                ..Default::default()
            },
            WeekStart::Monday,
        );
        assert!(!is_occurrence_visible(&block, &next_monday, &today, &visibility, None));
        let visibility = CalendarVisibilitySettings::from_settings(&CalendarSettings::default(), WeekStart::Monday);
        assert!(is_occurrence_visible(&block, &next_monday, &today, &visibility, None));
    }

    #[test]
    fn filters_finished_tasks_and_uses_the_linked_task_completion_date() {
        let today = dk("2026-12-23");
        let base = CalendarVisibilitySettings::from_settings(&CalendarSettings::default(), WeekStart::Monday);
        let task_block = create_block(CreateBlockInput {
            title: "Backtest".into(),
            date_key: today.clone(),
            start_minutes: 13.0 * 60.0,
            end_minutes: 14.0 * 60.0,
            ..Default::default()
        });
        let hidden = CalendarVisibilitySettings {
            show_scheduled_tasks: false,
            ..base.clone()
        };
        assert!(!is_occurrence_visible(&task_block, &today, &today, &hidden, None));
        let event = create_block(CreateBlockInput {
            title: "Dinner".into(),
            date_key: today.clone(),
            start_minutes: 18.0 * 60.0,
            end_minutes: 19.0 * 60.0,
            block_type: Some(BlockType::Event),
            ..Default::default()
        });
        assert!(is_occurrence_visible(&event, &today, &today, &hidden, None));

        let completed_today = create_block(CreateBlockInput {
            title: "Done today".into(),
            date_key: today.clone(),
            start_minutes: 13.0 * 60.0,
            end_minutes: 14.0 * 60.0,
            is_completed: true,
            ..Default::default()
        });
        let completed_earlier = create_block(CreateBlockInput {
            title: "Done earlier".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 13.0 * 60.0,
            end_minutes: 14.0 * 60.0,
            is_completed: true,
            ..Default::default()
        });
        assert!(is_occurrence_visible(&completed_today, &today, &today, &base, None));
        let hide_today = CalendarVisibilitySettings {
            show_tasks_finished_today: false,
            ..base.clone()
        };
        assert!(!is_occurrence_visible(&completed_today, &today, &today, &hide_today, None));
        assert!(!is_occurrence_visible(&completed_earlier, &dk("2026-12-21"), &today, &base, None));
        let show_all = CalendarVisibilitySettings {
            show_all_finished_tasks: true,
            ..base.clone()
        };
        assert!(is_occurrence_visible(&completed_earlier, &dk("2026-12-21"), &today, &show_all, None));
        let show_all_only = CalendarVisibilitySettings {
            show_all_finished_tasks: true,
            show_tasks_finished_today: false,
            ..base.clone()
        };
        assert!(is_occurrence_visible(&completed_today, &today, &today, &show_all_only, None));

        let mut linked = create_task(CreateTaskInput {
            title: "Linked task".into(),
            completed_at: Some(ts("2026-12-21T12:00:00.000Z")),
            ..Default::default()
        });
        linked.order = 0;
        let block = create_block(CreateBlockInput {
            title: "Linked task".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 13.0 * 60.0,
            end_minutes: 14.0 * 60.0,
            task_id: Some(linked.id),
            ..Default::default()
        });
        assert!(!is_occurrence_visible(&block, &dk("2026-12-21"), &today, &base, Some(&linked)));
        assert!(is_occurrence_visible(&block, &dk("2026-12-21"), &today, &show_all, Some(&linked)));
    }

    #[test]
    fn tracks_habit_completion_per_occurrence_date() {
        let today = dk("2026-12-23");
        let base = CalendarVisibilitySettings::from_settings(&CalendarSettings::default(), WeekStart::Monday);
        let mut habit = create_task(CreateTaskInput {
            title: "Morning run".into(),
            is_habit: true,
            completed_at: Some(timestamp_for(&dk("2026-12-21"), 15.0 * 60.0)),
            ..Default::default()
        });
        habit.order = 0;
        habit.completion_dates = vec![dk("2026-12-21")];
        let block = create_block(CreateBlockInput {
            title: "Morning run".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 7.0 * 60.0,
            end_minutes: 8.0 * 60.0,
            block_type: Some(BlockType::Habit),
            task_id: Some(habit.id),
            recurrence: Some("FREQ=DAILY".into()),
            ..Default::default()
        });
        assert!(is_occurrence_visible(&block, &dk("2026-12-22"), &today, &base, Some(&habit)));
        assert!(is_occurrence_visible(&block, &today, &today, &base, Some(&habit)));
        assert!(!is_occurrence_visible(&block, &dk("2026-12-21"), &today, &base, Some(&habit)));
        let show_all = CalendarVisibilitySettings {
            show_all_finished_tasks: true,
            ..base.clone()
        };
        assert!(is_occurrence_visible(&block, &dk("2026-12-21"), &today, &show_all, Some(&habit)));

        let mut earlier = create_task(CreateTaskInput {
            title: "Daily report".into(),
            completed_at: Some(timestamp_for(&dk("2026-12-22"), 20.0 * 60.0)),
            ..Default::default()
        });
        earlier.order = 0;
        let block = create_block(CreateBlockInput {
            title: "Daily report".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 9.0 * 60.0,
            end_minutes: 10.0 * 60.0,
            task_id: Some(earlier.id),
            recurrence: Some("FREQ=DAILY".into()),
            ..Default::default()
        });
        assert!(!is_occurrence_visible(&block, &today, &today, &base, Some(&earlier)));
        assert!(is_occurrence_visible(&block, &today, &today, &show_all, Some(&earlier)));

        let mut past = create_task(CreateTaskInput {
            title: "Past block".into(),
            completed_at: Some(timestamp_for(&dk("2026-12-23"), 20.0 * 60.0)),
            ..Default::default()
        });
        past.order = 0;
        let block = create_block(CreateBlockInput {
            title: "Past block".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 13.0 * 60.0,
            end_minutes: 14.0 * 60.0,
            task_id: Some(past.id),
            ..Default::default()
        });
        assert!(is_occurrence_visible(&block, &dk("2026-12-21"), &today, &base, Some(&past)));
        let hide_today = CalendarVisibilitySettings {
            show_tasks_finished_today: false,
            ..base.clone()
        };
        assert!(!is_occurrence_visible(&block, &dk("2026-12-21"), &today, &hide_today, Some(&past)));
    }

    #[test]
    fn merges_mutations_so_the_last_write_wins() {
        let block = lunch();
        let merged = merge_block_mutations(&[
            BlockMutation {
                save: vec![Block {
                    title: "first".into(),
                    ..block.clone()
                }],
                delete: vec![],
            },
            BlockMutation {
                save: vec![Block {
                    title: "second".into(),
                    ..block.clone()
                }],
                delete: vec![],
            },
        ]);
        assert_eq!(merged.save.len(), 1);
        assert_eq!(merged.save[0].title, "second");
        let removed = merge_block_mutations(&[
            BlockMutation {
                save: vec![block.clone()],
                delete: vec![],
            },
            BlockMutation {
                save: vec![],
                delete: vec![block.id],
            },
        ]);
        assert!(removed.save.is_empty());
        assert_eq!(removed.delete, vec![block.id]);
    }

    #[test]
    fn finds_the_first_free_slot() {
        let blocks = vec![
            create_block(CreateBlockInput {
                title: "A".into(),
                date_key: dk("2026-12-21"),
                start_minutes: 9.0 * 60.0,
                end_minutes: 10.0 * 60.0,
                ..Default::default()
            }),
            create_block(CreateBlockInput {
                title: "B".into(),
                date_key: dk("2026-12-21"),
                start_minutes: 10.0 * 60.0 + 30.0,
                end_minutes: 11.0 * 60.0,
                ..Default::default()
            }),
        ];
        let slot = find_free_slot(&blocks, &dk("2026-12-21"), 60.0, 9.0 * 60.0);
        assert_eq!(slot, 11.0 * 60.0);
        let free = find_free_slot(&blocks, &dk("2026-12-21"), 60.0, 12.0 * 60.0);
        assert_eq!(free, 12.0 * 60.0);
        let late = find_free_slot(&blocks, &dk("2026-12-21"), 60.0, 23.0 * 60.0 + 30.0);
        assert_eq!(late, 23.0 * 60.0);
    }

    #[test]
    fn moves_recurring_contained_blocks_once_per_occurrence() {
        let protected_block = weekday_protected();
        let standup = create_block(CreateBlockInput {
            title: "Standup".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 9.0 * 60.0 + 30.0,
            end_minutes: 10.0 * 60.0 + 30.0,
            recurrence: Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR".into()),
            ..Default::default()
        });
        let blocks = vec![protected_block.clone(), standup.clone()];
        let mutation = apply_contained_block_moves(
            &blocks,
            &protected_block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-23"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 12.0 * 60.0,
            },
            RecurrenceScope::Series,
        );
        let merged = merge_block_mutations(&[mutation]);
        let series = merged.save.iter().find(|b| b.id == standup.id).unwrap();
        assert!(series.recurrence_exceptions.is_empty());
        assert!(!merged
            .save
            .iter()
            .any(|b| b.title == "Standup" && b.recurrence.is_none()));
        let occurrences: Vec<_> = expand_blocks(&[protected_block.clone(), series.clone()], &dk("2026-12-21"), &dk("2026-12-25"))
            .into_iter()
            .filter(|item| item.block.title == "Standup")
            .collect();
        assert_eq!(occurrences.len(), 5);
        assert!(occurrences
            .iter()
            .all(|item| item.start_minutes == 630.0 && item.end_minutes == 690.0));

        let following = merge_block_mutations(&[apply_contained_block_moves(
            &blocks,
            &protected_block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-23"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 12.0 * 60.0,
            },
            RecurrenceScope::Following,
        )]);
        let following_occurrences: Vec<_> = expand_blocks(&following.save, &dk("2026-12-21"), &dk("2026-12-25"))
            .into_iter()
            .filter(|item| item.block.title == "Standup")
            .map(|item| (item.date_key.as_str().to_string(), item.start_minutes))
            .collect();
        assert_eq!(
            following_occurrences,
            vec![
                ("2026-12-21".to_string(), 570.0),
                ("2026-12-22".to_string(), 570.0),
                ("2026-12-23".to_string(), 630.0),
                ("2026-12-24".to_string(), 630.0),
                ("2026-12-25".to_string(), 630.0),
            ]
        );
        assert!(apply_contained_block_moves(
            &blocks,
            &protected_block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-23"),
                start_minutes: 9.0 * 60.0,
                end_minutes: 12.0 * 60.0,
            },
            RecurrenceScope::Series,
        )
        .is_empty());
    }

    #[test]
    fn keeps_contained_weekly_series_on_their_weekday_when_protected_shifts_time() {
        let protected_block = weekday_protected();
        let thursday_standup = create_block(CreateBlockInput {
            title: "Thursday standup".into(),
            date_key: dk("2026-12-24"),
            start_minutes: 9.0 * 60.0 + 30.0,
            end_minutes: 10.0 * 60.0 + 30.0,
            recurrence: Some("FREQ=WEEKLY;BYDAY=TH".into()),
            ..Default::default()
        });
        let mutation = apply_contained_block_moves(
            &[protected_block.clone(), thursday_standup.clone()],
            &protected_block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-23"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 12.0 * 60.0,
            },
            RecurrenceScope::Following,
        );
        let moved = mutation.save.iter().find(|b| b.id == thursday_standup.id).unwrap();
        assert_eq!(moved.recurrence.as_deref(), Some("FREQ=WEEKLY;BYDAY=TH"));
        let occurrences: Vec<_> = expand_blocks(&[moved.clone()], &dk("2026-12-21"), &dk("2027-01-10"))
            .into_iter()
            .map(|item| (item.date_key.as_str().to_string(), item.start_minutes))
            .collect();
        assert_eq!(
            occurrences,
            vec![
                ("2026-12-24".to_string(), 630.0),
                ("2026-12-31".to_string(), 630.0),
                ("2027-01-07".to_string(), 630.0),
            ]
        );

        let monday_standup = create_block(CreateBlockInput {
            title: "Monday standup".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 9.0 * 60.0 + 30.0,
            end_minutes: 10.0 * 60.0 + 30.0,
            recurrence: Some("FREQ=WEEKLY;BYDAY=MO".into()),
            ..Default::default()
        });
        let mutation = apply_contained_block_moves(
            &[protected_block.clone(), monday_standup.clone()],
            &protected_block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-23"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 12.0 * 60.0,
            },
            RecurrenceScope::Following,
        );
        let moved = mutation
            .save
            .iter()
            .find(|b| b.id != monday_standup.id)
            .unwrap();
        assert_eq!(moved.recurrence.as_deref(), Some("FREQ=WEEKLY;BYDAY=MO"));
        let occurrences: Vec<_> = expand_blocks(&mutation.save, &dk("2026-12-21"), &dk("2027-01-11"))
            .into_iter()
            .map(|item| (item.date_key.as_str().to_string(), item.start_minutes))
            .collect();
        assert_eq!(
            occurrences,
            vec![
                ("2026-12-21".to_string(), 570.0),
                ("2026-12-28".to_string(), 630.0),
                ("2027-01-04".to_string(), 630.0),
                ("2027-01-11".to_string(), 630.0),
            ]
        );
    }

    #[test]
    fn moves_contained_weekly_series_to_shifted_weekday_when_protected_moves_across_days() {
        let protected_block = weekday_protected();
        let thursday_standup = create_block(CreateBlockInput {
            title: "Thursday standup".into(),
            date_key: dk("2026-12-24"),
            start_minutes: 9.0 * 60.0 + 30.0,
            end_minutes: 10.0 * 60.0 + 30.0,
            recurrence: Some("FREQ=WEEKLY;BYDAY=TH".into()),
            ..Default::default()
        });
        let mutation = apply_contained_block_moves(
            &[protected_block.clone(), thursday_standup.clone()],
            &protected_block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-24"),
                start_minutes: 9.0 * 60.0,
                end_minutes: 11.0 * 60.0,
            },
            RecurrenceScope::Following,
        );
        let moved = mutation.save.iter().find(|b| b.id == thursday_standup.id).unwrap();
        assert_eq!(moved.recurrence.as_deref(), Some("FREQ=WEEKLY;BYDAY=FR"));
        let occurrences: Vec<_> = expand_blocks(&[moved.clone()], &dk("2026-12-21"), &dk("2027-01-10"))
            .into_iter()
            .map(|item| (item.date_key.as_str().to_string(), item.start_minutes))
            .collect();
        assert_eq!(
            occurrences,
            vec![
                ("2026-12-25".to_string(), 570.0),
                ("2027-01-01".to_string(), 570.0),
                ("2027-01-08".to_string(), 570.0),
            ]
        );
    }

    #[test]
    fn keeps_non_contained_weekdays_and_deleted_saturdays_when_following_shifts() {
        let protected_block = weekday_protected();
        let study = create_block(CreateBlockInput {
            title: "Study".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 9.0 * 60.0 + 30.0,
            end_minutes: 10.0 * 60.0 + 30.0,
            recurrence: Some("FREQ=WEEKLY;BYDAY=MO,TH,SA".into()),
            ..Default::default()
        });
        let mutation = apply_contained_block_moves(
            &[protected_block.clone(), study.clone()],
            &protected_block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-23"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 12.0 * 60.0,
            },
            RecurrenceScope::Following,
        );
        let moved = mutation.save.iter().find(|b| b.id != study.id).unwrap();
        assert_eq!(moved.recurrence.as_deref(), Some("FREQ=WEEKLY;BYDAY=MO,TH,SA"));
        let occurrences: Vec<_> = expand_blocks(&mutation.save, &dk("2026-12-21"), &dk("2027-01-10"))
            .into_iter()
            .filter(|item| item.block.title == "Study")
            .map(|item| (item.date_key.as_str().to_string(), item.start_minutes))
            .collect();
        assert_eq!(
            occurrences,
            vec![
                ("2026-12-21".to_string(), 570.0),
                ("2026-12-24".to_string(), 630.0),
                ("2026-12-26".to_string(), 630.0),
                ("2026-12-28".to_string(), 630.0),
                ("2026-12-31".to_string(), 630.0),
                ("2027-01-02".to_string(), 630.0),
                ("2027-01-04".to_string(), 630.0),
                ("2027-01-07".to_string(), 630.0),
                ("2027-01-09".to_string(), 630.0),
            ]
        );

        let study = create_block(CreateBlockInput {
            title: "Study".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 9.0 * 60.0 + 30.0,
            end_minutes: 10.0 * 60.0 + 30.0,
            recurrence: Some("FREQ=WEEKLY;BYDAY=MO,SA".into()),
            ..Default::default()
        });
        let mut with_exception = study.clone();
        with_exception.recurrence_exceptions = vec![dk("2027-01-02")];
        let mutation = apply_contained_block_moves(
            &[protected_block.clone(), with_exception],
            &protected_block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-24"),
                start_minutes: 9.0 * 60.0,
                end_minutes: 11.0 * 60.0,
            },
            RecurrenceScope::Following,
        );
        let dates: Vec<_> = expand_blocks(&mutation.save, &dk("2026-12-21"), &dk("2027-01-10"))
            .into_iter()
            .filter(|item| item.block.title == "Study")
            .map(|item| item.date_key.as_str().to_string())
            .collect();
        assert_eq!(
            dates,
            [
                "2026-12-21",
                "2026-12-26",
                "2026-12-29",
                "2027-01-05",
                "2027-01-09"
            ]
        );
    }

    #[test]
    fn moves_contained_blocks_near_the_dragged_occurrence_and_on_target_date() {
        let protected_block = create_block(CreateBlockInput {
            title: "Deep work".into(),
            date_key: dk("2024-01-01"),
            start_minutes: 9.0 * 60.0,
            end_minutes: 11.0 * 60.0,
            block_type: Some(BlockType::Protected),
            recurrence: Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR".into()),
            ..Default::default()
        });
        let contained = create_block(CreateBlockInput {
            title: "Contained".into(),
            date_key: dk("2026-12-23"),
            start_minutes: 9.0 * 60.0 + 30.0,
            end_minutes: 10.0 * 60.0 + 30.0,
            ..Default::default()
        });
        let mutation = apply_contained_block_moves(
            &[protected_block.clone(), contained.clone()],
            &protected_block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-23"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 12.0 * 60.0,
            },
            RecurrenceScope::Series,
        );
        let moved = mutation.save.iter().find(|b| b.id == contained.id).unwrap();
        assert_eq!(local_day(&moved.start_time), 23);
        assert_eq!(local_hour(&moved.start_time), 10);
        assert_eq!(timestamp_minutes_of_day(&moved.start_time), 630.0);

        let protected_block = weekday_protected();
        let contained = create_block(CreateBlockInput {
            title: "Contained".into(),
            date_key: dk("2026-12-22"),
            start_minutes: 9.0 * 60.0 + 30.0,
            end_minutes: 10.0 * 60.0 + 30.0,
            ..Default::default()
        });
        let mutation = apply_contained_block_moves(
            &[protected_block.clone(), contained.clone()],
            &protected_block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-22"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 12.0 * 60.0,
            },
            RecurrenceScope::Following,
        );
        assert_eq!(mutation.save.len(), 1);
        let moved = &mutation.save[0];
        assert_eq!(local_day(&moved.start_time), 22);
        assert_eq!(local_hour(&moved.start_time), 10);
        assert_eq!(timestamp_minutes_of_day(&moved.start_time), 630.0);
    }

    #[test]
    fn keeps_contained_weekdays_aligned_when_protected_series_moves_across_days() {
        let protected_block = weekday_protected();
        let standup = create_block(CreateBlockInput {
            title: "Standup".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 9.0 * 60.0 + 30.0,
            end_minutes: 10.0 * 60.0 + 30.0,
            recurrence: Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR".into()),
            ..Default::default()
        });
        let mutation = apply_contained_block_moves(
            &[protected_block.clone(), standup.clone()],
            &protected_block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-24"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 12.0 * 60.0,
            },
            RecurrenceScope::Series,
        );
        let moved = mutation.save.iter().find(|b| b.id == standup.id).unwrap();
        assert_eq!(
            moved.recurrence.as_deref(),
            Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")
        );
        assert_eq!(
            dates(&[moved.clone()], "2026-12-21", "2026-12-27"),
            ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"]
        );
    }

    #[test]
    fn does_not_move_contained_blocks_onto_dates_without_a_moved_protected_occurrence() {
        let protected_block = weekday_protected();
        let thursday = create_block(CreateBlockInput {
            title: "Thursday block".into(),
            date_key: dk("2026-12-24"),
            start_minutes: 9.0 * 60.0 + 30.0,
            end_minutes: 10.0 * 60.0 + 30.0,
            ..Default::default()
        });
        let friday = create_block(CreateBlockInput {
            title: "Friday block".into(),
            date_key: dk("2026-12-25"),
            start_minutes: 9.0 * 60.0 + 30.0,
            end_minutes: 10.0 * 60.0 + 30.0,
            ..Default::default()
        });
        let mutation = apply_contained_block_moves(
            &[protected_block.clone(), thursday.clone(), friday.clone()],
            &protected_block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-26"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 12.0 * 60.0,
            },
            RecurrenceScope::Following,
        );
        assert!(!mutation.save.iter().any(|b| b.id == thursday.id));
        let moved_friday = mutation.save.iter().find(|b| b.id == friday.id).unwrap();
        assert_eq!(local_day(&moved_friday.start_time), 28);
    }

    #[test]
    fn contained_moves_clamp_horizon_near_max_date() {
        let protected_block = create_block(CreateBlockInput {
            title: "Protected".into(),
            date_key: dk("9999-12-20"),
            start_minutes: 9.0 * 60.0,
            end_minutes: 11.0 * 60.0,
            block_type: Some(BlockType::Protected),
            recurrence: Some("FREQ=DAILY".into()),
            ..Default::default()
        });
        let contained = create_block(CreateBlockInput {
            title: "Standup".into(),
            date_key: dk("9999-12-21"),
            start_minutes: 9.0 * 60.0 + 30.0,
            end_minutes: 10.0 * 60.0 + 30.0,
            recurrence: Some("FREQ=DAILY".into()),
            ..Default::default()
        });
        let mutation = apply_contained_block_moves(
            &[protected_block.clone(), contained.clone()],
            &protected_block,
            &dk("9999-12-21"),
            &BlockMoveTarget {
                date_key: dk("9999-12-22"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 12.0 * 60.0,
            },
            RecurrenceScope::Following,
        );
        assert!(!mutation.save.is_empty());
        for saved in &mutation.save {
            assert!(DateKey::new(date_key_of_timestamp(&saved.start_time).as_str().to_string()).is_ok());
            assert!(DateKey::new(date_key_of_timestamp(&saved.end_time).as_str().to_string()).is_ok());
            assert!(saved.start_time.as_str().starts_with("9999-"));
            assert!(saved.end_time.as_str().starts_with("9999-"));
        }
    }

    #[test]
    fn does_not_duplicate_when_following_split_has_no_earlier_part() {
        let protected_block = weekday_protected();
        let standup = create_block(CreateBlockInput {
            title: "Standup".into(),
            date_key: dk("2026-12-23"),
            start_minutes: 9.0 * 60.0 + 30.0,
            end_minutes: 10.0 * 60.0 + 30.0,
            recurrence: Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR".into()),
            ..Default::default()
        });
        let mutation = apply_contained_block_moves(
            &[protected_block.clone(), standup.clone()],
            &protected_block,
            &dk("2026-12-23"),
            &BlockMoveTarget {
                date_key: dk("2026-12-23"),
                start_minutes: 10.0 * 60.0,
                end_minutes: 12.0 * 60.0,
            },
            RecurrenceScope::Following,
        );
        assert_eq!(mutation.save.len(), 1);
        assert_eq!(mutation.save[0].id, standup.id);
        let occurrences: Vec<_> = expand_blocks(&mutation.save, &dk("2026-12-21"), &dk("2026-12-25"))
            .into_iter()
            .map(|item| (item.date_key.as_str().to_string(), item.start_minutes))
            .collect();
        assert_eq!(
            occurrences,
            vec![
                ("2026-12-23".to_string(), 630.0),
                ("2026-12-24".to_string(), 630.0),
                ("2026-12-25".to_string(), 630.0),
            ]
        );
    }

    #[test]
    fn empty_recurrence_is_treated_as_non_recurring() {
        let mut block = create_block(CreateBlockInput {
            title: "Empty rule".into(),
            date_key: dk("2026-12-21"),
            start_minutes: 9.0 * 60.0,
            end_minutes: 10.0 * 60.0,
            ..Default::default()
        });
        block.recurrence = Some(String::new());
        assert!(!has_recurrence(&block));

        let target = BlockMoveTarget {
            date_key: dk("2026-12-22"),
            start_minutes: 9.0 * 60.0,
            end_minutes: 10.0 * 60.0,
        };
        let moved = apply_block_move(&block, &dk("2026-12-21"), &target, RecurrenceScope::Occurrence);
        assert_eq!(moved.save.len(), 1);
        assert_eq!(moved.save[0].id, block.id);
        assert!(moved.delete.is_empty());

        let edited = apply_block_edit(
            &block,
            &dk("2026-12-21"),
            &BlockChanges::title("Renamed".to_string()),
            RecurrenceScope::Occurrence,
        );
        assert_eq!(edited.save.len(), 1);
        assert_eq!(edited.save[0].id, block.id);
        assert_eq!(edited.save[0].title, "Renamed");

        let deleted = apply_block_delete(&block, &dk("2026-12-21"), RecurrenceScope::Occurrence);
        assert_eq!(deleted.delete, vec![block.id]);
        assert!(deleted.save.is_empty());
    }

    #[test]
    fn extreme_recurrence_intervals_and_counts_do_not_overflow_or_emit_invalid_dates() {
        for rule in [
            "FREQ=DAILY;INTERVAL=4294967295;COUNT=4294967295",
            "FREQ=WEEKLY;INTERVAL=4294967295;COUNT=4294967295",
        ] {
            let mut protected_block = weekday_protected();
            protected_block.recurrence = Some(rule.to_string());
            let standup = create_block(CreateBlockInput {
                title: "Standup".into(),
                date_key: dk("2026-12-23"),
                start_minutes: 9.0 * 60.0 + 30.0,
                end_minutes: 10.0 * 60.0 + 30.0,
                recurrence: Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR".into()),
                ..Default::default()
            });
            for scope in [RecurrenceScope::Following, RecurrenceScope::Series] {
                let mutation = apply_contained_block_moves(
                    &[protected_block.clone(), standup.clone()],
                    &protected_block,
                    &dk("2026-12-23"),
                    &BlockMoveTarget {
                        date_key: dk("2026-12-24"),
                        start_minutes: 10.0 * 60.0,
                        end_minutes: 12.0 * 60.0,
                    },
                    scope,
                );
                for saved in &mutation.save {
                    assert!(DateKey::new(date_key_of_timestamp(&saved.start_time).as_str().to_string()).is_ok());
                    assert!(DateKey::new(date_key_of_timestamp(&saved.end_time).as_str().to_string()).is_ok());
                    assert!(saved.start_time.as_str().starts_with("20"));
                    let _ = expand_blocks(std::slice::from_ref(saved), &dk("2026-12-21"), &dk("2026-12-27"));
                }
            }
        }
    }
}
