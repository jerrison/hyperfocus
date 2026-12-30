//! Focus score for a day (port of `focusScore.ts`).

use crate::date::add_days;
use crate::domain::{Block, BlockType, DateKey, Task};
use crate::recurrence::expand_blocks;
use std::collections::HashSet;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct FocusScoreDetail {
    pub completed_minutes: i64,
    pub total_minutes: i64,
    pub completed_blocks: u32,
    pub total_blocks: u32,
    pub planned_tasks: u32,
    pub completed_planned_tasks: u32,
    pub planned_task_minutes: u32,
    pub completed_planned_task_minutes: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct FocusScore {
    pub date_key: DateKey,
    pub score: u32,
    pub fraction: f64,
    pub detail: FocusScoreDetail,
}

fn occurrence_minutes(occurrence: &crate::recurrence::BlockOccurrence) -> f64 {
    (occurrence.end_minutes - occurrence.start_minutes).max(0.0)
}

pub fn compute_focus_score(date_key: &DateKey, blocks: &[Block], tasks: &[Task]) -> FocusScore {
    let day_occurrences: Vec<_> = expand_blocks(blocks, date_key, date_key)
        .into_iter()
        .filter(|occurrence| &occurrence.date_key == date_key)
        .collect();
    let counted_blocks: Vec<_> = day_occurrences
        .iter()
        .filter(|occurrence| {
            occurrence.block.block_type != BlockType::Protected
                && !occurrence.block.excluded_from_focus_score
                && !occurrence.block.is_all_day
        })
        .collect();

    let horizon = add_days(date_key, 60);
    let scheduled_task_ids: HashSet<_> = expand_blocks(blocks, date_key, &horizon)
        .into_iter()
        .filter(|occurrence| !occurrence.block.is_all_day && occurrence.block.task_id.is_some())
        .filter_map(|occurrence| occurrence.block.task_id)
        .collect();

    let planned_tasks: Vec<&Task> = tasks
        .iter()
        .filter(|task| {
            task.planned_for.as_ref() == Some(date_key)
                && task.estimated_minutes.is_some()
                && !task.is_habit
                && !scheduled_task_ids.contains(&task.id)
        })
        .collect();

    let completed_blocks: Vec<_> = counted_blocks
        .iter()
        .filter(|occurrence| occurrence.block.is_completed)
        .collect();
    let completed_tasks: Vec<&Task> = planned_tasks
        .iter()
        .filter(|task| task.completed_at.is_some())
        .copied()
        .collect();

    let planned_task_minutes: u64 = planned_tasks
        .iter()
        .map(|task| task.estimated_minutes.unwrap_or(0) as u64)
        .sum();
    let completed_planned_task_minutes: u64 = completed_tasks
        .iter()
        .map(|task| task.estimated_minutes.unwrap_or(0) as u64)
        .sum();
    let total_minutes = counted_blocks
        .iter()
        .map(|occurrence| occurrence_minutes(occurrence))
        .sum::<f64>()
        + planned_task_minutes as f64;
    let completed_minutes = completed_blocks
        .iter()
        .map(|occurrence| occurrence_minutes(occurrence))
        .sum::<f64>()
        + completed_planned_task_minutes as f64;
    let fraction = if total_minutes == 0.0 {
        0.0
    } else {
        (completed_minutes / total_minutes).min(1.0)
    };
    let score = (fraction * 100.0).round().clamp(0.0, 100.0) as u32;

    FocusScore {
        date_key: date_key.clone(),
        score,
        fraction,
        detail: FocusScoreDetail {
            completed_minutes: completed_minutes.round() as i64,
            total_minutes: total_minutes.round() as i64,
            completed_blocks: completed_blocks.len() as u32 + completed_tasks.len() as u32,
            total_blocks: counted_blocks.len() as u32 + planned_tasks.len() as u32,
            planned_tasks: planned_tasks.len() as u32,
            completed_planned_tasks: completed_tasks.len() as u32,
            planned_task_minutes: planned_task_minutes.min(u32::MAX as u64) as u32,
            completed_planned_task_minutes: completed_planned_task_minutes.min(u32::MAX as u64) as u32,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{BlockSource, Timestamp};
    use crate::ids::{BlockId, TaskId};
    use crate::tasks::CreateTaskInput;

    fn dk(value: &str) -> DateKey {
        DateKey::new(value).unwrap()
    }

    fn ts(value: &str) -> Timestamp {
        Timestamp::new(value).unwrap()
    }

    fn block(title: &str, start: f64, end: f64, completed: bool, kind: BlockType, excluded: bool, all_day: bool) -> Block {
        let day = dk("2026-12-21");
        Block {
            id: BlockId::new(),
            title: title.into(),
            notes: String::new(),
            block_type: kind,
            start_time: crate::date::timestamp_for(&day, start),
            end_time: crate::date::timestamp_for(&day, end),
            goal_id: None,
            task_id: None,
            is_completed: completed,
            is_all_day: all_day,
            ritual: None,
            recurrence: None,
            recurrence_exceptions: vec![],
            excluded_from_focus_score: excluded,
            energy_rating: None,
            reflection: None,
            source: BlockSource::Local,
            external_id: None,
        }
    }

    #[test]
    fn scores_finished_minutes_over_planned_minutes() {
        let day = dk("2026-12-21");
        let blocks = vec![
            block("Done", 540.0, 600.0, true, BlockType::Task, false, false),
            block("Open", 600.0, 660.0, false, BlockType::Task, false, false),
            block("Protected", 480.0, 540.0, true, BlockType::Protected, false, false),
            block("Excluded", 420.0, 480.0, true, BlockType::Event, true, false),
            block("All day", 0.0, 1440.0, true, BlockType::Event, false, true),
        ];
        let mut task = crate::tasks::create_task(CreateTaskInput {
            title: "Planned".into(),
            estimated_minutes: Some(30),
            planned_for: Some(day.clone()),
            ..Default::default()
        });
        task.order = 0;
        let score = compute_focus_score(&day, &blocks, &[task]);
        assert_eq!(score.detail.total_minutes, 150);
        assert_eq!(score.detail.completed_minutes, 60);
        assert_eq!(score.score, 40);
        assert_eq!(score.detail.total_blocks, 3);
        assert_eq!(score.detail.completed_blocks, 1);
        assert_eq!(score.detail.planned_tasks, 1);
    }

    #[test]
    fn clamps_to_one_hundred_and_ignores_scheduled_planned_tasks() {
        let day = dk("2026-12-21");
        let mut block = block("Done", 540.0, 600.0, true, BlockType::Task, false, false);
        let mut task = crate::tasks::create_task(CreateTaskInput {
            title: "Linked".into(),
            estimated_minutes: Some(30),
            planned_for: Some(day.clone()),
            ..Default::default()
        });
        task.completed_at = Some(ts("2026-12-21T20:00:00.000Z"));
        task.order = 0;
        block.task_id = Some(task.id);
        let score = compute_focus_score(&day, &[block.clone()], &[task.clone()]);
        assert_eq!(score.detail.planned_tasks, 0);
        assert_eq!(score.score, 100);
        let empty = compute_focus_score(&day, &[], &[]);
        assert_eq!(empty.score, 0);
        assert_eq!(empty.fraction, 0.0);
        let _ = TaskId::new();
    }

    #[test]
    fn huge_estimates_do_not_overflow_the_score() {
        let day = dk("2026-12-21");
        let make = |title: &str, estimate: u32, completed: bool| Task {
            id: TaskId::new(),
            title: title.into(),
            notes: String::new(),
            goal_id: None,
            milestone_id: None,
            estimated_minutes: Some(estimate),
            deadline: None,
            planned_for: Some(day.clone()),
            planned_order: Some(0),
            is_habit: false,
            recurrence: None,
            completed_at: completed.then(|| ts("2026-12-21T12:00:00.000Z")),
            completion_dates: Vec::new(),
            order: 0,
            created_at: ts("2026-12-20T12:00:00.000Z"),
        };
        let tasks = vec![
            make("Huge", u32::MAX, true),
            make("One", 1, false),
        ];
        let score = compute_focus_score(&day, &[], &tasks);
        assert_eq!(score.detail.planned_task_minutes, u32::MAX);
        assert_eq!(score.detail.completed_planned_task_minutes, u32::MAX);
        assert!((0.0..=1.0).contains(&score.fraction));
        assert!(score.score <= 100);
    }
}
