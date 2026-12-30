//! Tasks, goals, milestones, subtasks, and the Stack (port of `tasks.ts`).

use crate::date::date_key_of_timestamp;
use crate::domain::{
    Block, DateKey, Goal, GoalKind, Milestone, Subtask, Task, Timestamp,
};
use crate::ids::{GoalId, MilestoneId, SubtaskId, TaskId};
use std::collections::{HashMap, HashSet};

pub const GOAL_COLOR_CYCLE: [&str; 9] = [
    "blue", "green", "teal", "purple", "pink", "orange", "indigo", "yellow", "red",
];

#[derive(Clone, Debug)]
pub struct CreateGoalInput {
    pub name: String,
    pub kind: GoalKind,
    pub color: String,
    pub icon: String,
    pub order: Option<u32>,
    pub now: Option<Timestamp>,
}

pub fn create_goal(input: CreateGoalInput) -> Goal {
    Goal {
        id: GoalId::new(),
        name: input.name,
        kind: input.kind,
        color: input.color,
        icon: input.icon,
        archived: false,
        completed_at: None,
        order: input.order.unwrap_or(0),
        created_at: input.now.unwrap_or_else(Timestamp::now),
    }
}

#[derive(Clone, Debug)]
pub struct CreateTaskInput {
    pub title: String,
    pub goal_id: Option<GoalId>,
    pub milestone_id: Option<MilestoneId>,
    pub notes: Option<String>,
    pub estimated_minutes: Option<u32>,
    pub deadline: Option<DateKey>,
    pub planned_for: Option<DateKey>,
    pub planned_order: Option<u32>,
    pub is_habit: bool,
    pub recurrence: Option<String>,
    pub completed_at: Option<Timestamp>,
    pub order: Option<u32>,
    pub now: Option<Timestamp>,
}

impl Default for CreateTaskInput {
    fn default() -> Self {
        Self {
            title: String::new(),
            goal_id: None,
            milestone_id: None,
            notes: None,
            estimated_minutes: None,
            deadline: None,
            planned_for: None,
            planned_order: None,
            is_habit: false,
            recurrence: None,
            completed_at: None,
            order: None,
            now: None,
        }
    }
}

impl CreateTaskInput {
    pub fn new(title: impl Into<String>) -> Self {
        Self {
            title: title.into(),
            ..Self::default()
        }
    }
}

pub fn create_task(input: CreateTaskInput) -> Task {
    Task {
        id: TaskId::new(),
        title: input.title,
        notes: input.notes.unwrap_or_default(),
        goal_id: input.goal_id,
        milestone_id: input.milestone_id,
        estimated_minutes: input.estimated_minutes,
        deadline: input.deadline,
        planned_for: input.planned_for,
        planned_order: input.planned_order,
        is_habit: input.is_habit,
        recurrence: input.recurrence,
        completed_at: input.completed_at,
        completion_dates: Vec::new(),
        order: input.order.unwrap_or(0),
        created_at: input.now.unwrap_or_else(Timestamp::now),
    }
}

#[derive(Clone, Debug)]
pub struct CreateSubtaskInput {
    pub task_id: TaskId,
    pub title: String,
    pub order: u32,
}

pub fn create_subtask(input: CreateSubtaskInput) -> Subtask {
    Subtask {
        id: SubtaskId::new(),
        task_id: input.task_id,
        title: input.title,
        completed_at: None,
        block_id: None,
        order: input.order,
    }
}

#[derive(Clone, Debug)]
pub struct CreateMilestoneInput {
    pub goal_id: GoalId,
    pub title: String,
    pub due_date: Option<DateKey>,
    pub completed_at: Option<Timestamp>,
    pub order: u32,
    pub now: Option<Timestamp>,
}

pub fn create_milestone(input: CreateMilestoneInput) -> Milestone {
    Milestone {
        id: MilestoneId::new(),
        goal_id: input.goal_id,
        title: input.title,
        due_date: input.due_date,
        completed_at: input.completed_at,
        order: input.order,
        created_at: input.now.unwrap_or_else(Timestamp::now),
    }
}

pub fn next_order(orders: impl IntoIterator<Item = u32>) -> u32 {
    orders.into_iter().max().map_or(0, |max| max + 1)
}

pub fn sort_goals(goals: &[Goal]) -> Vec<Goal> {
    let mut sorted = goals.to_vec();
    sorted.sort_by(|a, b| {
        let a_inbox = if a.kind == GoalKind::Inbox { 0 } else { 1 };
        let b_inbox = if b.kind == GoalKind::Inbox { 0 } else { 1 };
        a_inbox
            .cmp(&b_inbox)
            .then_with(|| a.order.cmp(&b.order))
            .then_with(|| a.created_at.as_str().cmp(b.created_at.as_str()))
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    sorted
}

pub fn sort_milestones(milestones: &[Milestone]) -> Vec<Milestone> {
    let mut sorted = milestones.to_vec();
    sorted.sort_by(|a, b| {
        a.order
            .cmp(&b.order)
            .then_with(|| a.created_at.as_str().cmp(b.created_at.as_str()))
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    sorted
}

pub fn sort_subtasks(subtasks: &[Subtask]) -> Vec<Subtask> {
    let mut sorted = subtasks.to_vec();
    sorted.sort_by(|a, b| {
        a.order
            .cmp(&b.order)
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    sorted
}

pub fn sort_tasks(tasks: &[Task]) -> Vec<Task> {
    let mut sorted = tasks.to_vec();
    sorted.sort_by(|a, b| {
        a.order
            .cmp(&b.order)
            .then_with(|| a.created_at.as_str().cmp(b.created_at.as_str()))
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    sorted
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MoveDirection {
    Up,
    Down,
}

pub trait Ordered: Clone {
    fn ordered_id(&self) -> String;
    fn ordered_order(&self) -> u32;
    fn with_ordered_order(&self, order: u32) -> Self;
}

impl Ordered for Goal {
    fn ordered_id(&self) -> String {
        self.id.to_string()
    }
    fn ordered_order(&self) -> u32 {
        self.order
    }
    fn with_ordered_order(&self, order: u32) -> Self {
        Self {
            order,
            ..self.clone()
        }
    }
}

impl Ordered for Milestone {
    fn ordered_id(&self) -> String {
        self.id.to_string()
    }
    fn ordered_order(&self) -> u32 {
        self.order
    }
    fn with_ordered_order(&self, order: u32) -> Self {
        Self {
            order,
            ..self.clone()
        }
    }
}

impl Ordered for Subtask {
    fn ordered_id(&self) -> String {
        self.id.to_string()
    }
    fn ordered_order(&self) -> u32 {
        self.order
    }
    fn with_ordered_order(&self, order: u32) -> Self {
        Self {
            order,
            ..self.clone()
        }
    }
}

impl Ordered for Task {
    fn ordered_id(&self) -> String {
        self.id.to_string()
    }
    fn ordered_order(&self) -> u32 {
        self.order
    }
    fn with_ordered_order(&self, order: u32) -> Self {
        Self {
            order,
            ..self.clone()
        }
    }
}

pub fn move_ordered<T: Ordered>(items: &[T], id: &str, direction: MoveDirection) -> Vec<T> {
    let mut sorted = items.to_vec();
    sorted.sort_by(|a, b| {
        a.ordered_order()
            .cmp(&b.ordered_order())
            .then_with(|| a.ordered_id().cmp(&b.ordered_id()))
    });
    let Some(index) = sorted.iter().position(|item| item.ordered_id() == id) else {
        return items.to_vec();
    };
    let target = match direction {
        MoveDirection::Up => index as isize - 1,
        MoveDirection::Down => index as isize + 1,
    };
    if target >= 0 && (target as usize) < sorted.len() {
        let moved = sorted.remove(index);
        sorted.insert(target as usize, moved);
    }
    sorted
        .iter()
        .enumerate()
        .map(|(position, item)| {
            if item.ordered_order() == position as u32 {
                item.clone()
            } else {
                item.with_ordered_order(position as u32)
            }
        })
        .collect()
}

pub fn goal_tasks(tasks: &[Task], goal_id: GoalId) -> Vec<Task> {
    sort_tasks(
        &tasks
            .iter()
            .filter(|task| task.goal_id == Some(goal_id))
            .cloned()
            .collect::<Vec<_>>(),
    )
}

pub fn milestones_for_goal(milestones: &[Milestone], goal_id: GoalId) -> Vec<Milestone> {
    sort_milestones(
        &milestones
            .iter()
            .filter(|milestone| milestone.goal_id == goal_id)
            .cloned()
            .collect::<Vec<_>>(),
    )
}

pub fn milestones_for_all_day(
    milestones: &[Milestone],
    date_key: &DateKey,
    selected_goal_id: Option<GoalId>,
) -> Vec<Milestone> {
    sort_milestones(
        &milestones
            .iter()
            .filter(|milestone| {
                milestone.completed_at.is_none()
                    && milestone.due_date.as_ref() == Some(date_key)
                    && selected_goal_id.is_none_or(|goal_id| milestone.goal_id == goal_id)
            })
            .cloned()
            .collect::<Vec<_>>(),
    )
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct GoalProgress {
    pub total_tasks: u32,
    pub completed_tasks: u32,
    pub open_tasks: u32,
    pub total_milestones: u32,
    pub completed_milestones: u32,
    pub open_milestones: u32,
}

pub fn goal_progress(
    goal_id: GoalId,
    tasks: &[Task],
    milestones: &[Milestone],
    date_key: &DateKey,
) -> GoalProgress {
    let goal_task_list: Vec<&Task> = tasks.iter().filter(|task| task.goal_id == Some(goal_id)).collect();
    let goal_milestone_list: Vec<&Milestone> = milestones
        .iter()
        .filter(|milestone| milestone.goal_id == goal_id)
        .collect();
    let completed_tasks = goal_task_list
        .iter()
        .filter(|task| {
            if task.is_habit {
                is_task_completed_on(task, date_key)
            } else {
                task.completed_at.is_some()
            }
        })
        .count() as u32;
    let completed_milestones = goal_milestone_list
        .iter()
        .filter(|milestone| milestone.completed_at.is_some())
        .count() as u32;
    GoalProgress {
        total_tasks: goal_task_list.len() as u32,
        completed_tasks,
        open_tasks: goal_task_list.len() as u32 - completed_tasks,
        total_milestones: goal_milestone_list.len() as u32,
        completed_milestones,
        open_milestones: goal_milestone_list.len() as u32 - completed_milestones,
    }
}

pub fn can_complete_task(task: &Task) -> bool {
    task.is_habit || task.recurrence.as_deref().is_none_or(|rule| rule.trim().is_empty())
}

pub fn is_task_completed_on(task: &Task, date_key: &DateKey) -> bool {
    if task.completion_dates.contains(date_key) {
        return true;
    }
    task.completed_at
        .as_ref()
        .is_some_and(|completed_at| &date_key_of_timestamp(completed_at) == date_key)
}

pub fn set_task_completion(
    task: &Task,
    completed: bool,
    date_key: &DateKey,
    now_iso: &Timestamp,
) -> Task {
    if completed {
        let completion_dates = if task.is_habit {
            let mut dates = task.completion_dates.clone();
            if !dates.contains(date_key) {
                dates.push(date_key.clone());
            }
            dates.sort();
            dates
        } else {
            task.completion_dates.clone()
        };
        let completed_at = if task.is_habit && date_key != &date_key_of_timestamp(now_iso) {
            task.completed_at.clone()
        } else {
            Some(now_iso.clone())
        };
        Task {
            completed_at,
            completion_dates,
            ..task.clone()
        }
    } else {
        let completion_dates = if task.is_habit {
            task.completion_dates
                .iter()
                .filter(|date| *date != date_key)
                .cloned()
                .collect()
        } else {
            task.completion_dates.clone()
        };
        let completed_at = if task.is_habit
            && task
                .completed_at
                .as_ref()
                .is_some_and(|completed_at| &date_key_of_timestamp(completed_at) != date_key)
        {
            task.completed_at.clone()
        } else {
            None
        };
        Task {
            completed_at,
            completion_dates,
            ..task.clone()
        }
    }
}

pub fn complete_tasks(tasks: &[Task], ids: &HashSet<TaskId>, now_iso: &Timestamp) -> Vec<Task> {
    let today = date_key_of_timestamp(now_iso);
    tasks
        .iter()
        .map(|task| {
            if ids.contains(&task.id)
                && can_complete_task(task)
                && (task.completed_at.is_none() || (task.is_habit && !is_task_completed_on(task, &today)))
            {
                set_task_completion(task, true, &today, now_iso)
            } else {
                task.clone()
            }
        })
        .collect()
}

pub fn reopen_tasks(tasks: &[Task], ids: &HashSet<TaskId>, now_iso: &Timestamp) -> Vec<Task> {
    let today = date_key_of_timestamp(now_iso);
    tasks
        .iter()
        .map(|task| {
            if ids.contains(&task.id)
                && (task.completed_at.is_some() || (task.is_habit && is_task_completed_on(task, &today)))
            {
                set_task_completion(task, false, &today, now_iso)
            } else {
                task.clone()
            }
        })
        .collect()
}

pub fn move_tasks_to_goal(
    tasks: &[Task],
    ids: &HashSet<TaskId>,
    goal_id: GoalId,
    milestones: &[Milestone],
) -> Vec<Task> {
    let valid_milestones: HashSet<MilestoneId> = milestones
        .iter()
        .filter(|milestone| milestone.goal_id == goal_id)
        .map(|milestone| milestone.id)
        .collect();
    tasks
        .iter()
        .map(|task| {
            if !ids.contains(&task.id) {
                return task.clone();
            }
            let milestone_id = task
                .milestone_id
                .filter(|milestone_id| valid_milestones.contains(milestone_id));
            Task {
                goal_id: Some(goal_id),
                milestone_id,
                ..task.clone()
            }
        })
        .collect()
}

pub struct DeleteTasksCascadeResult {
    pub tasks: Vec<Task>,
    pub subtasks: Vec<Subtask>,
    pub blocks: Vec<Block>,
}

pub fn delete_tasks_cascade(
    tasks: &[Task],
    subtasks: &[Subtask],
    ids: &HashSet<TaskId>,
    blocks: &[Block],
) -> DeleteTasksCascadeResult {
    DeleteTasksCascadeResult {
        tasks: tasks.iter().filter(|task| !ids.contains(&task.id)).cloned().collect(),
        subtasks: subtasks
            .iter()
            .filter(|subtask| !ids.contains(&subtask.task_id))
            .cloned()
            .collect(),
        blocks: blocks
            .iter()
            .filter(|block| block.task_id.is_none_or(|task_id| !ids.contains(&task_id)))
            .cloned()
            .collect(),
    }
}

pub fn stack_tasks(tasks: &[Task], date_key: &DateKey) -> Vec<Task> {
    let mut items: Vec<Task> = tasks
        .iter()
        .filter(|task| {
            task.planned_for.as_ref() == Some(date_key)
                && (task.completed_at.is_none() || (task.is_habit && !is_task_completed_on(task, date_key)))
        })
        .cloned()
        .collect();
    items.sort_by(|a, b| {
        a.planned_order
            .unwrap_or(0)
            .cmp(&b.planned_order.unwrap_or(0))
            .then_with(|| a.order.cmp(&b.order))
            .then_with(|| a.created_at.as_str().cmp(b.created_at.as_str()))
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    items
}

pub fn add_tasks_to_stack(tasks: &[Task], ids: &HashSet<TaskId>, date_key: &DateKey) -> Vec<Task> {
    let mut next = tasks
        .iter()
        .filter(|task| task.planned_for.as_ref() == Some(date_key))
        .map(|task| task.planned_order.unwrap_or(0))
        .max()
        .map_or(0, |max| max + 1);
    tasks
        .iter()
        .map(|task| {
            if !ids.contains(&task.id) {
                return task.clone();
            }
            if task.planned_for.as_ref() == Some(date_key) && task.planned_order.is_some() {
                return task.clone();
            }
            let planned_order = next;
            next += 1;
            Task {
                planned_for: Some(date_key.clone()),
                planned_order: Some(planned_order),
                ..task.clone()
            }
        })
        .collect()
}

pub fn remove_tasks_from_stack(tasks: &[Task], ids: &HashSet<TaskId>) -> Vec<Task> {
    tasks
        .iter()
        .map(|task| {
            if ids.contains(&task.id) && (task.planned_for.is_some() || task.planned_order.is_some()) {
                Task {
                    planned_for: None,
                    planned_order: None,
                    ..task.clone()
                }
            } else {
                task.clone()
            }
        })
        .collect()
}

pub fn reorder_stack(
    tasks: &[Task],
    id: TaskId,
    direction: MoveDirection,
    date_key: &DateKey,
) -> Vec<Task> {
    let stack = stack_tasks(tasks, date_key);
    let Some(index) = stack.iter().position(|task| task.id == id) else {
        return tasks.to_vec();
    };
    let target = match direction {
        MoveDirection::Up => index as isize - 1,
        MoveDirection::Down => index as isize + 1,
    };
    if target < 0 || target as usize >= stack.len() {
        return tasks.to_vec();
    }
    let mut reordered = stack;
    let moved = reordered.remove(index);
    reordered.insert(target as usize, moved);
    let orders: HashMap<TaskId, u32> = reordered
        .iter()
        .enumerate()
        .map(|(position, task)| (task.id, position as u32))
        .collect();
    tasks
        .iter()
        .map(|task| match orders.get(&task.id) {
            Some(planned_order) if task.planned_order != Some(*planned_order) => Task {
                planned_order: Some(*planned_order),
                ..task.clone()
            },
            _ => task.clone(),
        })
        .collect()
}

pub fn ensure_inbox(goals: &[Goal], now: &Timestamp) -> (Vec<Goal>, Goal) {
    if let Some(existing) = goals.iter().find(|goal| goal.kind == GoalKind::Inbox) {
        return (goals.to_vec(), existing.clone());
    }
    let inbox = create_goal(CreateGoalInput {
        name: "Inbox".to_string(),
        kind: GoalKind::Inbox,
        color: "gray".to_string(),
        icon: "inbox".to_string(),
        order: Some(0),
        now: Some(now.clone()),
    });
    let mut out = Vec::with_capacity(goals.len() + 1);
    out.push(inbox.clone());
    out.extend_from_slice(goals);
    (out, inbox)
}

#[derive(Clone, Debug)]
pub struct DuplicateGoalInput {
    pub goal: Goal,
    pub milestones: Vec<Milestone>,
    pub tasks: Vec<Task>,
    pub subtasks: Vec<Subtask>,
    pub include_milestones: bool,
    pub include_tasks: bool,
    pub order: u32,
    pub now: Timestamp,
}

#[derive(Clone, Debug)]
pub struct DuplicateGoalResult {
    pub goal: Goal,
    pub milestones: Vec<Milestone>,
    pub tasks: Vec<Task>,
    pub subtasks: Vec<Subtask>,
}

pub fn duplicate_goal(input: DuplicateGoalInput) -> DuplicateGoalResult {
    let now_iso = input.now.clone();
    let goal = Goal {
        id: GoalId::new(),
        name: format!("{} copy", input.goal.name),
        kind: if input.goal.kind == GoalKind::Inbox {
            GoalKind::Support
        } else {
            input.goal.kind
        },
        color: input.goal.color.clone(),
        icon: input.goal.icon.clone(),
        archived: false,
        completed_at: None,
        order: input.order,
        created_at: now_iso.clone(),
    };

    let mut milestone_map: HashMap<MilestoneId, MilestoneId> = HashMap::new();
    let mut milestones = Vec::new();
    if input.include_milestones {
        let source: Vec<Milestone> = sort_milestones(
            &input
                .milestones
                .iter()
                .filter(|milestone| milestone.goal_id == input.goal.id)
                .cloned()
                .collect::<Vec<_>>(),
        );
        for (index, milestone) in source.iter().enumerate() {
            let id = MilestoneId::new();
            milestone_map.insert(milestone.id, id);
            milestones.push(Milestone {
                id,
                goal_id: goal.id,
                title: milestone.title.clone(),
                due_date: None,
                completed_at: None,
                order: index as u32,
                created_at: now_iso.clone(),
            });
        }
    }

    let mut tasks = Vec::new();
    let mut subtasks = Vec::new();
    if input.include_tasks {
        let today = date_key_of_timestamp(&now_iso);
        let source_tasks = sort_tasks(
            &input
                .tasks
                .iter()
                .filter(|task| {
                    task.goal_id == Some(input.goal.id)
                        && (task.completed_at.is_none()
                            || (task.is_habit && !is_task_completed_on(task, &today)))
                })
                .cloned()
                .collect::<Vec<_>>(),
        );
        for (index, task) in source_tasks.iter().enumerate() {
            let id = TaskId::new();
            tasks.push(Task {
                id,
                title: task.title.clone(),
                notes: task.notes.clone(),
                goal_id: Some(goal.id),
                milestone_id: task
                    .milestone_id
                    .and_then(|milestone_id| milestone_map.get(&milestone_id).copied()),
                estimated_minutes: task.estimated_minutes,
                deadline: None,
                planned_for: None,
                planned_order: None,
                is_habit: task.is_habit,
                recurrence: task.recurrence.clone(),
                completed_at: None,
                completion_dates: Vec::new(),
                order: index as u32,
                created_at: now_iso.clone(),
            });
            let source_subtasks = sort_subtasks(
                &input
                    .subtasks
                    .iter()
                    .filter(|subtask| subtask.task_id == task.id)
                    .cloned()
                    .collect::<Vec<_>>(),
            );
            for (sub_index, subtask) in source_subtasks.iter().enumerate() {
                subtasks.push(Subtask {
                    id: SubtaskId::new(),
                    task_id: id,
                    title: subtask.title.clone(),
                    completed_at: None,
                    block_id: None,
                    order: sub_index as u32,
                });
            }
        }
    }

    DuplicateGoalResult {
        goal,
        milestones,
        tasks,
        subtasks,
    }
}

pub struct DeleteGoalInput {
    pub goal: Goal,
    pub goals: Vec<Goal>,
    pub tasks: Vec<Task>,
    pub milestones: Vec<Milestone>,
    pub blocks: Vec<Block>,
    pub now: Timestamp,
}

pub struct DeleteGoalResult {
    pub goals: Vec<Goal>,
    pub tasks: Vec<Task>,
    pub milestones: Vec<Milestone>,
    pub blocks: Vec<Block>,
    pub inbox: Goal,
}

pub fn delete_goal(input: DeleteGoalInput) -> DeleteGoalResult {
    let (with_inbox, inbox) = ensure_inbox(&input.goals, &input.now);
    let blocks = input.blocks.clone();
    if input.goal.kind == GoalKind::Inbox {
        return DeleteGoalResult {
            goals: with_inbox,
            tasks: input.tasks,
            milestones: input.milestones,
            blocks,
            inbox,
        };
    }
    DeleteGoalResult {
        goals: with_inbox
            .into_iter()
            .filter(|goal| goal.id != input.goal.id)
            .collect(),
        tasks: input
            .tasks
            .iter()
            .map(|task| {
                if task.goal_id == Some(input.goal.id) {
                    Task {
                        goal_id: Some(inbox.id),
                        milestone_id: None,
                        ..task.clone()
                    }
                } else {
                    task.clone()
                }
            })
            .collect(),
        milestones: input
            .milestones
            .iter()
            .filter(|milestone| milestone.goal_id != input.goal.id)
            .cloned()
            .collect(),
        blocks: blocks
            .into_iter()
            .map(|block| {
                if block.goal_id == Some(input.goal.id) {
                    Block {
                        goal_id: Some(inbox.id),
                        ..block
                    }
                } else {
                    block
                }
            })
            .collect(),
        inbox,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{BlockSource, BlockType};
    use crate::ids::BlockId;

    fn ts(value: &str) -> Timestamp {
        Timestamp::new(value).unwrap()
    }

    fn dk(value: &str) -> DateKey {
        DateKey::new(value).unwrap()
    }

    #[test]
    fn creates_entities_with_sensible_defaults() {
        let now = ts("2026-12-21T15:00:00.000Z");
        let goal = create_goal(CreateGoalInput {
            name: "Ship".into(),
            kind: GoalKind::Season,
            color: "blue".into(),
            icon: "target".into(),
            order: Some(2),
            now: Some(now.clone()),
        });
        assert_eq!(goal.order, 2);
        assert!(!goal.archived);
        assert!(goal.completed_at.is_none());
        let task = create_task(CreateTaskInput::new("Do it"));
        assert_eq!(task.title, "Do it");
        assert!(task.notes.is_empty());
        assert!(!task.is_habit);
        assert!(task.completion_dates.is_empty());
        let subtask = create_subtask(CreateSubtaskInput {
            task_id: task.id,
            title: "Step".into(),
            order: 0,
        });
        assert_eq!(subtask.task_id, task.id);
        let milestone = create_milestone(CreateMilestoneInput {
            goal_id: goal.id,
            title: "M1".into(),
            due_date: Some(dk("2026-12-31")),
            completed_at: None,
            order: 1,
            now: Some(now),
        });
        assert_eq!(milestone.goal_id, goal.id);
    }

    #[test]
    fn sorts_inbox_first_then_by_order_and_creation_time() {
        let now = ts("2026-12-21T15:00:00.000Z");
        let inbox = create_goal(CreateGoalInput {
            name: "Inbox".into(),
            kind: GoalKind::Inbox,
            color: "gray".into(),
            icon: "inbox".into(),
            order: Some(5),
            now: Some(now.clone()),
        });
        let mut b = create_goal(CreateGoalInput {
            name: "B".into(),
            kind: GoalKind::Season,
            color: "blue".into(),
            icon: "target".into(),
            order: Some(1),
            now: Some(now.clone()),
        });
        let a = create_goal(CreateGoalInput {
            name: "A".into(),
            kind: GoalKind::Season,
            color: "blue".into(),
            icon: "target".into(),
            order: Some(0),
            now: Some(now.clone()),
        });
        b.created_at = ts("2026-12-20T15:00:00.000Z");
        let sorted = sort_goals(&[b.clone(), a.clone(), inbox.clone()]);
        assert_eq!(
            sorted.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(),
            ["Inbox", "A", "B"]
        );
    }

    #[test]
    fn moves_ordered_items_and_reindexes() {
        let now = ts("2026-12-21T15:00:00.000Z");
        let mk = |name: &str, order: u32| {
            create_goal(CreateGoalInput {
                name: name.into(),
                kind: GoalKind::Season,
                color: "blue".into(),
                icon: "target".into(),
                order: Some(order),
                now: Some(now.clone()),
            })
        };
        let a = mk("A", 0);
        let b = mk("B", 1);
        let c = mk("C", 2);
        let moved = move_ordered(&[a.clone(), b.clone(), c.clone()], &c.id.to_string(), MoveDirection::Up);
        assert_eq!(
            moved.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(),
            ["A", "C", "B"]
        );
        assert_eq!(moved[1].order, 1);
        assert_eq!(moved[2].order, 2);
    }

    #[test]
    fn groups_tasks_and_milestones_by_goal() {
        let now = ts("2026-12-21T15:00:00.000Z");
        let goal = create_goal(CreateGoalInput {
            name: "G".into(),
            kind: GoalKind::Season,
            color: "blue".into(),
            icon: "target".into(),
            order: None,
            now: Some(now.clone()),
        });
        let other = create_goal(CreateGoalInput {
            name: "O".into(),
            kind: GoalKind::Season,
            color: "blue".into(),
            icon: "target".into(),
            order: None,
            now: Some(now.clone()),
        });
        let mut t2 = create_task(CreateTaskInput::new("Two"));
        t2.goal_id = Some(goal.id);
        t2.order = 2;
        let mut t1 = create_task(CreateTaskInput::new("One"));
        t1.goal_id = Some(goal.id);
        t1.order = 1;
        let mut other_task = create_task(CreateTaskInput::new("Other"));
        other_task.goal_id = Some(other.id);
        let grouped = goal_tasks(&[t2.clone(), other_task, t1.clone()], goal.id);
        assert_eq!(grouped.len(), 2);
        assert_eq!(grouped[0].title, "One");

        let mut m2 = create_milestone(CreateMilestoneInput {
            goal_id: goal.id,
            title: "M2".into(),
            due_date: Some(dk("2026-12-23")),
            completed_at: None,
            order: 2,
            now: Some(now.clone()),
        });
        let m1 = create_milestone(CreateMilestoneInput {
            goal_id: goal.id,
            title: "M1".into(),
            due_date: Some(dk("2026-12-23")),
            completed_at: None,
            order: 1,
            now: Some(now.clone()),
        });
        m2.completed_at = Some(now.clone());
        let due = milestones_for_all_day(&[m2.clone(), m1.clone()], &dk("2026-12-23"), None);
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].title, "M1");
        let filtered = milestones_for_all_day(&[m1.clone()], &dk("2026-12-23"), Some(other.id));
        assert!(filtered.is_empty());
    }

    #[test]
    fn summarizes_goal_progress_including_habits() {
        let now = ts("2026-12-21T15:00:00.000Z");
        let goal = create_goal(CreateGoalInput {
            name: "G".into(),
            kind: GoalKind::Season,
            color: "blue".into(),
            icon: "target".into(),
            order: None,
            now: Some(now.clone()),
        });
        let mut done = create_task(CreateTaskInput::new("Done"));
        done.goal_id = Some(goal.id);
        done.completed_at = Some(now.clone());
        let mut habit = create_task(CreateTaskInput::new("Habit"));
        habit.goal_id = Some(goal.id);
        habit.is_habit = true;
        habit.completion_dates = vec![dk("2026-12-20")];
        habit.completed_at = Some(ts("2026-12-20T15:00:00.000Z"));
        let mut open = create_task(CreateTaskInput::new("Open"));
        open.goal_id = Some(goal.id);
        let milestone = create_milestone(CreateMilestoneInput {
            goal_id: goal.id,
            title: "M".into(),
            due_date: None,
            completed_at: Some(now.clone()),
            order: 0,
            now: Some(now.clone()),
        });
        let progress = goal_progress(
            goal.id,
            &[done, habit, open],
            &[milestone],
            &date_key_of_timestamp(&now),
        );
        assert_eq!(progress.total_tasks, 3);
        assert_eq!(progress.completed_tasks, 1);
        assert_eq!(progress.open_tasks, 2);
        assert_eq!(progress.total_milestones, 1);
        assert_eq!(progress.completed_milestones, 1);
        assert_eq!(progress.open_milestones, 0);
    }

    #[test]
    fn completes_and_reopens_only_selected_finishable_tasks() {
        let now = ts("2026-12-21T15:00:00.000Z");
        let a = create_task(CreateTaskInput::new("A"));
        let mut recurring = create_task(CreateTaskInput::new("Recurring"));
        recurring.recurrence = Some("FREQ=DAILY".into());
        let mut habit = create_task(CreateTaskInput::new("Habit"));
        habit.is_habit = true;
        habit.recurrence = Some("FREQ=DAILY".into());
        let ids: HashSet<TaskId> = [a.id, recurring.id, habit.id].into_iter().collect();
        let completed = complete_tasks(&[a.clone(), recurring.clone(), habit.clone()], &ids, &now);
        assert!(completed[0].completed_at.is_some());
        assert!(completed[1].completed_at.is_none());
        assert!(completed[2].completed_at.is_some());
        assert_eq!(
            completed[2].completion_dates,
            vec![date_key_of_timestamp(&now)]
        );
        assert!(!can_complete_task(&recurring));
        assert!(can_complete_task(&habit));
        let mut empty_rule = create_task(CreateTaskInput::new("Empty rule"));
        empty_rule.recurrence = Some(String::new());
        let mut blank_rule = create_task(CreateTaskInput::new("Blank rule"));
        blank_rule.recurrence = Some("   ".into());
        assert!(can_complete_task(&empty_rule));
        assert!(can_complete_task(&blank_rule));

        let mut habit_done = habit.clone();
        habit_done.completed_at = Some(ts("2026-12-20T15:00:00.000Z"));
        habit_done.completion_dates = vec![dk("2026-12-20")];
        let reopened = reopen_tasks(&[completed[0].clone(), habit_done.clone()], &ids, &now);
        assert!(reopened[0].completed_at.is_none());
        assert_eq!(reopened[1].completion_dates, vec![dk("2026-12-20")]);
        assert!(reopened[1].completed_at.is_some());
    }

    #[test]
    fn records_habit_completion_dates_and_keeps_them_across_reopen() {
        let task = {
            let mut t = create_task(CreateTaskInput::new("Run"));
            t.is_habit = true;
            t
        };
        let today = dk("2026-12-21");
        let now = ts("2026-12-21T15:00:00.000Z");
        let done = set_task_completion(&task, true, &today, &now);
        assert!(is_task_completed_on(&done, &today));
        assert_eq!(done.completion_dates, vec![today.clone()]);
        let other_day = dk("2026-12-20");
        let done_other = set_task_completion(&task, true, &other_day, &now);
        assert!(!is_task_completed_on(&done_other, &today));
        assert!(done_other.completed_at.is_none());
        assert_eq!(done_other.completion_dates, vec![other_day.clone()]);
        let reopened = set_task_completion(&done, false, &today, &now);
        assert!(reopened.completion_dates.is_empty());
        assert!(reopened.completed_at.is_none());
        let still_other = set_task_completion(&done_other, false, &today, &now);
        assert_eq!(still_other.completion_dates, vec![other_day]);
    }

    #[test]
    fn moves_tasks_to_a_goal_and_clears_invalid_milestones() {
        let now = ts("2026-12-21T15:00:00.000Z");
        let goal = create_goal(CreateGoalInput {
            name: "G".into(),
            kind: GoalKind::Season,
            color: "blue".into(),
            icon: "target".into(),
            order: None,
            now: Some(now.clone()),
        });
        let other = create_goal(CreateGoalInput {
            name: "O".into(),
            kind: GoalKind::Season,
            color: "blue".into(),
            icon: "target".into(),
            order: None,
            now: Some(now.clone()),
        });
        let goal_milestone = create_milestone(CreateMilestoneInput {
            goal_id: goal.id,
            title: "M".into(),
            due_date: None,
            completed_at: None,
            order: 0,
            now: Some(now.clone()),
        });
        let other_milestone = create_milestone(CreateMilestoneInput {
            goal_id: other.id,
            title: "Other".into(),
            due_date: None,
            completed_at: None,
            order: 0,
            now: Some(now.clone()),
        });
        let mut a = create_task(CreateTaskInput::new("A"));
        a.milestone_id = Some(goal_milestone.id);
        let mut b = create_task(CreateTaskInput::new("B"));
        b.milestone_id = Some(other_milestone.id);
        let ids: HashSet<TaskId> = [a.id, b.id].into_iter().collect();
        let moved = move_tasks_to_goal(
            &[a, b],
            &ids,
            goal.id,
            &[goal_milestone.clone(), other_milestone],
        );
        assert_eq!(moved[0].goal_id, Some(goal.id));
        assert_eq!(moved[0].milestone_id, Some(goal_milestone.id));
        assert_eq!(moved[1].goal_id, Some(goal.id));
        assert_eq!(moved[1].milestone_id, None);
    }

    #[test]
    fn deletes_tasks_with_their_subtasks_and_linked_blocks() {
        let task = create_task(CreateTaskInput::new("A"));
        let subtask = create_subtask(CreateSubtaskInput {
            task_id: task.id,
            title: "Step".into(),
            order: 0,
        });
        let linked = Block {
            id: BlockId::new(),
            title: "A".into(),
            notes: String::new(),
            block_type: BlockType::Task,
            start_time: ts("2026-12-21T15:00:00.000Z"),
            end_time: ts("2026-12-21T16:00:00.000Z"),
            goal_id: None,
            task_id: Some(task.id),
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
        let ids: HashSet<TaskId> = [task.id].into_iter().collect();
        let result = delete_tasks_cascade(&[task], &[subtask], &ids, &[linked]);
        assert!(result.tasks.is_empty());
        assert!(result.subtasks.is_empty());
        assert!(result.blocks.is_empty());
    }

    #[test]
    fn orders_planned_tasks_and_manages_the_stack() {
        let now = ts("2026-12-21T15:00:00.000Z");
        let today = dk("2026-12-21");
        let mut a = create_task(CreateTaskInput::new("A"));
        a.planned_for = Some(today.clone());
        a.planned_order = Some(2);
        let mut b = create_task(CreateTaskInput::new("B"));
        b.planned_for = Some(today.clone());
        b.planned_order = Some(0);
        let mut c = create_task(CreateTaskInput::new("C"));
        c.planned_for = Some(today.clone());
        c.planned_order = Some(1);
        c.completed_at = Some(now.clone());
        let stack = stack_tasks(&[a.clone(), b.clone(), c.clone()], &today);
        assert_eq!(
            stack.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(),
            ["B", "A"]
        );

        let ids: HashSet<TaskId> = [a.id, c.id].into_iter().collect();
        let added = add_tasks_to_stack(&[a.clone(), b.clone(), c.clone()], &ids, &today);
        assert_eq!(added[0].planned_order, Some(2));
        assert_eq!(added[1].planned_order, Some(0));
        let reordered = reorder_stack(&[a.clone(), b.clone(), c.clone()], a.id, MoveDirection::Up, &today);
        assert_eq!(
            reordered
                .iter()
                .find(|t| t.id == a.id)
                .unwrap()
                .planned_order,
            Some(0)
        );
        assert_eq!(
            reordered
                .iter()
                .find(|t| t.id == b.id)
                .unwrap()
                .planned_order,
            Some(1)
        );
        let removed = remove_tasks_from_stack(&added, &ids);
        assert!(removed[0].planned_for.is_none());
        assert!(removed[0].planned_order.is_none());
        let mut habit = create_task(CreateTaskInput::new("Habit"));
        habit.is_habit = true;
        habit.planned_for = Some(today.clone());
        habit.completion_dates = vec![dk("2026-12-20")];
        assert_eq!(stack_tasks(&[habit.clone()], &today).len(), 1);
        habit.completion_dates = vec![today.clone()];
        habit.completed_at = Some(now.clone());
        assert!(stack_tasks(&[habit], &today).is_empty());
    }

    #[test]
    fn ensures_a_builtin_inbox_exists() {
        let now = ts("2026-12-21T15:00:00.000Z");
        let (goals, inbox) = ensure_inbox(&[], &now);
        assert_eq!(goals.len(), 1);
        assert_eq!(inbox.kind, GoalKind::Inbox);
        assert_eq!(inbox.name, "Inbox");
        let (again, same) = ensure_inbox(&goals, &now);
        assert_eq!(again.len(), 1);
        assert_eq!(same.id, inbox.id);
    }

    #[test]
    fn duplicates_a_goal_with_optional_milestones_and_open_tasks() {
        let now = ts("2026-12-21T15:00:00.000Z");
        let goal = create_goal(CreateGoalInput {
            name: "Ship".into(),
            kind: GoalKind::Season,
            color: "blue".into(),
            icon: "target".into(),
            order: Some(1),
            now: Some(now.clone()),
        });
        let milestone = create_milestone(CreateMilestoneInput {
            goal_id: goal.id,
            title: "M1".into(),
            due_date: Some(dk("2026-12-31")),
            completed_at: None,
            order: 0,
            now: Some(now.clone()),
        });
        let mut open = create_task(CreateTaskInput::new("Open"));
        open.goal_id = Some(goal.id);
        open.milestone_id = Some(milestone.id);
        open.deadline = Some(dk("2026-12-30"));
        open.order = 0;
        let mut done = create_task(CreateTaskInput::new("Done"));
        done.goal_id = Some(goal.id);
        done.completed_at = Some(now.clone());
        let mut habit = create_task(CreateTaskInput::new("Habit"));
        habit.goal_id = Some(goal.id);
        habit.is_habit = true;
        habit.order = 1;
        habit.completion_dates = vec![dk("2026-12-20")];
        habit.completed_at = Some(ts("2026-12-20T15:00:00.000Z"));
        let subtask = create_subtask(CreateSubtaskInput {
            task_id: open.id,
            title: "Step".into(),
            order: 0,
        });
        let result = duplicate_goal(DuplicateGoalInput {
            goal: goal.clone(),
            milestones: vec![milestone.clone()],
            tasks: vec![open.clone(), done.clone(), habit.clone()],
            subtasks: vec![subtask.clone()],
            include_milestones: true,
            include_tasks: true,
            order: 9,
            now: now.clone(),
        });
        assert_eq!(result.goal.name, "Ship copy");
        assert_eq!(result.goal.order, 9);
        assert_eq!(result.milestones.len(), 1);
        assert_eq!(result.milestones[0].goal_id, result.goal.id);
        assert!(result.milestones[0].due_date.is_none());
        assert_eq!(result.tasks.len(), 2);
        assert_eq!(result.tasks[0].milestone_id, Some(result.milestones[0].id));
        assert!(result.tasks[0].deadline.is_none());
        assert_eq!(result.tasks[1].title, "Habit");
        assert_eq!(result.subtasks.len(), 1);
        assert_eq!(result.subtasks[0].task_id, result.tasks[0].id);
    }

    #[test]
    fn deletes_a_goal_by_moving_tasks_to_inbox_and_removing_milestones() {
        let now = ts("2026-12-21T15:00:00.000Z");
        let goal = create_goal(CreateGoalInput {
            name: "G".into(),
            kind: GoalKind::Season,
            color: "blue".into(),
            icon: "target".into(),
            order: None,
            now: Some(now.clone()),
        });
        let mut task = create_task(CreateTaskInput::new("T"));
        task.goal_id = Some(goal.id);
        let milestone = create_milestone(CreateMilestoneInput {
            goal_id: goal.id,
            title: "M".into(),
            due_date: None,
            completed_at: None,
            order: 0,
            now: Some(now.clone()),
        });
        let result = delete_goal(DeleteGoalInput {
            goal: goal.clone(),
            goals: vec![goal.clone()],
            tasks: vec![task],
            milestones: vec![milestone],
            blocks: vec![],
            now: now.clone(),
        });
        assert_eq!(result.goals.len(), 1);
        assert_eq!(result.goals[0].kind, GoalKind::Inbox);
        assert_eq!(result.tasks[0].goal_id, Some(result.inbox.id));
        assert_eq!(result.tasks[0].milestone_id, None);
        assert!(result.milestones.is_empty());
        let inbox = result.inbox.clone();
        let untouched = delete_goal(DeleteGoalInput {
            goal: inbox.clone(),
            goals: result.goals,
            tasks: result.tasks,
            milestones: vec![],
            blocks: vec![],
            now,
        });
        assert!(untouched.tasks[0].goal_id == Some(inbox.id));
    }
}
