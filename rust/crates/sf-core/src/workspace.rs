//! Stateful workspace over the local store: cached collections, write-through
//! persistence, and snapshot-based undo/redo for plan entities.

use crate::clock::{Clock, SystemClock};
use crate::collection::Entity;
use crate::storage::CollectionName;
use crate::block_editing::{
    apply_block_delete, apply_block_edit, apply_block_move, create_ritual_block,
    duplicate_block_to_next_day, find_free_slot, paste_block_at, BlockChanges, BlockMoveTarget,
    BlockMutation, CreateBlockInput, RecurrenceScope,
};
use crate::date::date_key_of_timestamp;
use crate::domain::{
    AppSettings, AttentionBudgetDay, AttentionBudgetSettings, Block, BlockType, BlockingPreset,
    BlockingSettings, BlockingUnlock, CalendarSettings, DateKey, DesktopSettings, FocusSession,
    FocusSettings, Goal, GoalKind, JournalEntry, Milestone, MusicSettings, Notice, ReminderSettings,
    Season, SeasonPlan, SeasonPlanStep, SeasonStatus, Subtask, Task, Timestamp, ToolkitSettings,
    TopThingDay, TopThingSettings,
};
use crate::error::Result;
use crate::focus_score::{compute_focus_score, FocusScore};
use crate::recurrence::has_recurrence;
use crate::ids::{BlockId, GoalId, MilestoneId, SeasonPlanId, SubtaskId, TaskId};
use crate::seasons::{
    apply_goal_handoff, apply_season_plan, create_season_plan, season_recap, ApplySeasonPlanInput,
    ApplySeasonPlanResult, CreateSeasonPlanInput, GoalHandoffAction, GoalHandoffEntry, SeasonRecap,
    SeasonRecapInput,
};
use crate::store::LocalStore;
use crate::tasks::{
    add_tasks_to_stack, can_complete_task, complete_tasks, create_goal, create_milestone,
    create_subtask, create_task, delete_goal, delete_tasks_cascade, duplicate_goal, goal_tasks,
    milestones_for_goal, move_ordered, move_tasks_to_goal, next_order, remove_tasks_from_stack,
    reopen_tasks, reorder_stack, set_task_completion, sort_goals, sort_subtasks, CreateGoalInput,
    CreateMilestoneInput, CreateSubtaskInput, CreateTaskInput, DeleteGoalInput, DuplicateGoalInput,
    MoveDirection,
};
use crate::undo::{PlanSnapshot, UndoEntry, UndoHistory};
use crate::validation::Validate;
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::Arc;

pub struct Workspace {
    pub store: LocalStore,
    pub blocks: Vec<Block>,
    pub tasks: Vec<Task>,
    pub subtasks: Vec<Subtask>,
    pub goals: Vec<Goal>,
    pub milestones: Vec<Milestone>,
    pub seasons: Vec<Season>,
    pub season_plans: Vec<SeasonPlan>,
    pub focus_sessions: Vec<FocusSession>,
    pub journal_entries: Vec<JournalEntry>,
    pub notices: Vec<Notice>,
    pub calendar_settings: CalendarSettings,
    pub focus_settings: FocusSettings,
    pub reminder_settings: ReminderSettings,
    pub music_settings: MusicSettings,
    pub desktop_settings: DesktopSettings,
    pub app_settings: AppSettings,
    pub blocking_presets: Vec<BlockingPreset>,
    pub blocking_settings: BlockingSettings,
    pub blocking_unlocks: Vec<BlockingUnlock>,
    pub attention_budget_settings: AttentionBudgetSettings,
    pub attention_budget_days: Vec<AttentionBudgetDay>,
    pub top_thing_settings: TopThingSettings,
    pub top_thing_days: Vec<TopThingDay>,
    pub toolkit_settings: ToolkitSettings,
    pub undo: UndoHistory,
    pub today: DateKey,
    pub clock: Arc<dyn Clock>,
    last_error: Option<String>,
    plans_dirty: bool,
}

fn plan_snapshot(
    blocks: &[Block],
    tasks: &[Task],
    subtasks: &[Subtask],
    goals: &[Goal],
    milestones: &[Milestone],
    seasons: &[Season],
    season_plans: &[SeasonPlan],
) -> PlanSnapshot {
    PlanSnapshot {
        blocks: blocks.to_vec(),
        tasks: tasks.to_vec(),
        subtasks: subtasks.to_vec(),
        goals: goals.to_vec(),
        milestones: milestones.to_vec(),
        seasons: seasons.to_vec(),
        season_plans: season_plans.to_vec(),
    }
}

fn serialize_items<T: serde::Serialize>(items: &[T]) -> Result<Vec<Value>> {
    items
        .iter()
        .map(serde_json::to_value)
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(Into::into)
}

fn serialize_validated<T: serde::Serialize + Validate>(items: &[T]) -> Result<Vec<Value>> {
    for item in items {
        item.validate()?;
    }
    serialize_items(items)
}

pub(crate) fn upsert<T: Clone + Entity>(items: &mut Vec<T>, item: T) {
    if let Some(existing) = items.iter_mut().find(|existing| existing.entity_id() == item.entity_id()) {
        *existing = item;
    } else {
        items.push(item);
    }
}

pub(crate) fn remove_by_id<T: Entity>(items: &mut Vec<T>, id: &str) {
    items.retain(|item| item.entity_id() != id);
}

impl Workspace {
    pub fn open(store: LocalStore, today: DateKey) -> Result<Self> {
        Self::open_with(store, today, Arc::new(SystemClock))
    }

    pub fn open_at(store: LocalStore, clock: Arc<dyn Clock>) -> Result<Self> {
        let today = clock.today();
        Self::open_with(store, today, clock)
    }

    fn open_with(store: LocalStore, today: DateKey, clock: Arc<dyn Clock>) -> Result<Self> {
        let mut workspace = Self {
            store,
            blocks: Vec::new(),
            tasks: Vec::new(),
            subtasks: Vec::new(),
            goals: Vec::new(),
            milestones: Vec::new(),
            seasons: Vec::new(),
            season_plans: Vec::new(),
            focus_sessions: Vec::new(),
            journal_entries: Vec::new(),
            notices: Vec::new(),
            calendar_settings: crate::domain::default_calendar_settings(),
            focus_settings: crate::domain::default_focus_settings(),
            reminder_settings: crate::domain::default_reminder_settings(),
            music_settings: crate::domain::default_music_settings(),
            desktop_settings: crate::domain::default_desktop_settings(),
            app_settings: crate::domain::default_app_settings(),
            blocking_presets: Vec::new(),
            blocking_settings: crate::domain::default_blocking_settings(),
            blocking_unlocks: Vec::new(),
            attention_budget_settings: crate::domain::default_attention_budget_settings(),
            attention_budget_days: Vec::new(),
            top_thing_settings: crate::domain::default_top_thing_settings(),
            top_thing_days: Vec::new(),
            toolkit_settings: ToolkitSettings::default(),
            undo: UndoHistory::new(),
            today,
            clock,
            last_error: None,
            plans_dirty: false,
        };
        workspace.reload()?;
        let now = workspace.clock.now();
        workspace.migrate_summaries(Some(now));
        Ok(workspace)
    }

    pub fn reload(&mut self) -> Result<()> {
        self.blocks = self.store.blocks.list()?;
        self.tasks = self.store.tasks.list()?;
        self.subtasks = self.store.subtasks.list()?;
        self.goals = self.store.goals.list()?;
        self.milestones = self.store.milestones.list()?;
        self.seasons = self.store.seasons.list()?;
        self.season_plans = self.store.season_plans.list()?;
        self.focus_sessions = self.store.focus_sessions.list()?;
        self.journal_entries = self.store.journal_entries.list()?;
        self.notices = self.store.notices.list()?;
        self.focus_settings = self
            .store
            .focus_settings
            .get("focus")?
            .unwrap_or_else(crate::domain::default_focus_settings);
        self.reminder_settings = self
            .store
            .reminder_settings
            .get("reminders")?
            .unwrap_or_else(crate::domain::default_reminder_settings);
        self.music_settings = self
            .store
            .music_settings
            .get("music")?
            .unwrap_or_else(crate::domain::default_music_settings);
        self.desktop_settings = self
            .store
            .desktop_settings
            .get("desktop")?
            .unwrap_or_else(crate::domain::default_desktop_settings);
        self.calendar_settings = self
            .store
            .settings
            .list()?
            .into_iter()
            .next()
            .unwrap_or_else(crate::domain::default_calendar_settings);
        self.app_settings = self
            .store
            .app_settings
            .list()?
            .into_iter()
            .next()
            .unwrap_or_else(crate::domain::default_app_settings);
        self.reload_blocking_cache()?;
        Ok(())
    }

    pub fn now(&self) -> Timestamp {
        self.clock.now()
    }

    pub fn set_clock(&mut self, clock: Arc<dyn Clock>) {
        self.today = clock.today();
        self.clock = clock;
    }

    pub fn snapshot(&self) -> PlanSnapshot {
        plan_snapshot(
            &self.blocks,
            &self.tasks,
            &self.subtasks,
            &self.goals,
            &self.milestones,
            &self.seasons,
            &self.season_plans,
        )
    }

    pub fn take_error(&mut self) -> Option<String> {
        self.last_error.take()
    }

    pub fn last_error(&self) -> Option<&str> {
        self.last_error.as_deref()
    }

    pub(crate) fn set_error(&mut self, error: crate::error::CoreError) {
        self.last_error = Some(error.to_string());
    }

    fn apply_snapshot_memory(&mut self, snapshot: &PlanSnapshot) {
        self.blocks = snapshot.blocks.clone();
        self.tasks = snapshot.tasks.clone();
        self.subtasks = snapshot.subtasks.clone();
        self.goals = snapshot.goals.clone();
        self.milestones = snapshot.milestones.clone();
        self.seasons = snapshot.seasons.clone();
        self.season_plans = snapshot.season_plans.clone();
    }

    fn persist_overrides(&self, overrides: &[(CollectionName, Vec<Value>)]) -> Result<()> {
        let adapter = self.store.adapter();
        let mut collections = BTreeMap::new();
        for name in CollectionName::ALL {
            collections.insert(name, adapter.list(name)?);
        }
        for (name, items) in overrides {
            collections.insert(*name, items.clone());
        }
        adapter.replace_all(&collections)
    }

    pub(crate) fn persist_diff(&self, _before: &PlanSnapshot) -> Result<()> {
        self.persist_overrides(&[
            (CollectionName::Blocks, serialize_validated(&self.blocks)?),
            (CollectionName::Tasks, serialize_validated(&self.tasks)?),
            (CollectionName::Subtasks, serialize_validated(&self.subtasks)?),
            (CollectionName::Goals, serialize_validated(&self.goals)?),
            (CollectionName::Milestones, serialize_validated(&self.milestones)?),
            (CollectionName::Seasons, serialize_validated(&self.seasons)?),
            (CollectionName::SeasonPlans, serialize_validated(&self.season_plans)?),
        ])
    }

    fn persist_plans(&self) -> Result<()> {
        self.persist_overrides(&[(
            CollectionName::SeasonPlans,
            serialize_validated(&self.season_plans)?,
        )])
    }

    pub(crate) fn commit(&mut self, before: PlanSnapshot, description: &str) -> bool {
        if let Err(error) = self.persist_diff(&before) {
            self.apply_snapshot_memory(&before);
            self.set_error(error);
            return false;
        }
        self.plans_dirty = false;
        let after = self.snapshot();
        if after != before {
            self.undo.push(description, before, after);
        }
        true
    }

    pub fn undo(&mut self) -> Option<UndoEntry> {
        let entry = self.undo.undo()?;
        let current = self.snapshot();
        self.apply_snapshot_memory(&entry.before);
        if let Err(error) = self.persist_diff(&current) {
            self.apply_snapshot_memory(&current);
            let _ = self.undo.redo();
            self.set_error(error);
            return None;
        }
        self.plans_dirty = false;
        Some(entry)
    }

    pub fn redo(&mut self) -> Option<UndoEntry> {
        let entry = self.undo.redo()?;
        let current = self.snapshot();
        self.apply_snapshot_memory(&entry.after);
        if let Err(error) = self.persist_diff(&current) {
            self.apply_snapshot_memory(&current);
            let _ = self.undo.undo();
            self.set_error(error);
            return None;
        }
        self.plans_dirty = false;
        Some(entry)
    }

    pub fn undo_label(&self) -> Option<&str> {
        self.undo.peek_undo().map(|entry| entry.description.as_str())
    }

    pub fn redo_label(&self) -> Option<&str> {
        self.undo.peek_redo().map(|entry| entry.description.as_str())
    }

    // ---- lookups ----

    pub fn block(&self, id: BlockId) -> Option<&Block> {
        self.blocks.iter().find(|block| block.id == id)
    }

    pub fn task(&self, id: TaskId) -> Option<&Task> {
        self.tasks.iter().find(|task| task.id == id)
    }

    pub fn goal(&self, id: GoalId) -> Option<&Goal> {
        self.goals.iter().find(|goal| goal.id == id)
    }

    pub fn milestone(&self, id: MilestoneId) -> Option<&Milestone> {
        self.milestones.iter().find(|milestone| milestone.id == id)
    }

    pub fn focus_score(&self, date_key: &DateKey) -> FocusScore {
        compute_focus_score(date_key, &self.blocks, &self.tasks)
    }

    // ---- block operations ----

    fn apply_mutation_memory(&mut self, mutation: &BlockMutation) {
        for block in &mutation.save {
            upsert(&mut self.blocks, block.clone());
        }
        for id in &mutation.delete {
            remove_by_id(&mut self.blocks, &id.to_string());
        }
    }

    pub fn apply_block_mutation(&mut self, mutation: &BlockMutation, description: &str) -> BlockMutation {
        let before = self.snapshot();
        self.apply_mutation_memory(mutation);
        self.commit(before, description);
        mutation.clone()
    }

    pub fn create_block(&mut self, block: Block) -> Block {
        self.apply_block_mutation(
            &BlockMutation {
                save: vec![block.clone()],
                delete: Vec::new(),
            },
            "Created block",
        );
        block
    }

    pub fn create_ritual(&mut self, kind: crate::domain::Ritual, date_key: &DateKey, start_minutes: f64) -> Block {
        let block = create_ritual_block(kind, date_key, start_minutes);
        let description = format!("Created {} block", crate::block_editing::ritual_title(kind).to_lowercase());
        self.apply_block_mutation(
            &BlockMutation {
                save: vec![block.clone()],
                delete: Vec::new(),
            },
            &description,
        );
        block
    }

    pub fn edit_block(
        &mut self,
        block: &Block,
        occurrence_date: &DateKey,
        changes: &BlockChanges,
        scope: RecurrenceScope,
        description: &str,
    ) -> BlockMutation {
        let mutation = apply_block_edit(block, occurrence_date, changes, scope);
        self.apply_block_mutation(&mutation, description)
    }

    pub fn move_block(
        &mut self,
        block: &Block,
        occurrence_date: &DateKey,
        target: &BlockMoveTarget,
        scope: RecurrenceScope,
        description: &str,
    ) -> BlockMutation {
        let mutation = apply_block_move(block, occurrence_date, target, scope);
        self.apply_block_mutation(&mutation, description)
    }

    pub fn delete_block(
        &mut self,
        block: &Block,
        occurrence_date: &DateKey,
        scope: RecurrenceScope,
        description: &str,
    ) -> BlockMutation {
        let mutation = apply_block_delete(block, occurrence_date, scope);
        self.apply_block_mutation(&mutation, description)
    }

    pub fn duplicate_block_to_next_day(&mut self, block: &Block, occurrence_date: &DateKey) -> Block {
        let copy = duplicate_block_to_next_day(block, occurrence_date);
        self.apply_block_mutation(
            &BlockMutation {
                save: vec![copy.clone()],
                delete: Vec::new(),
            },
            "Duplicated block to next day",
        );
        copy
    }

    pub fn duplicate_block_at(&mut self, block: &Block, target: &BlockMoveTarget) -> Block {
        let copy = paste_block_at(block, &target.date_key, target.start_minutes, Some(target.end_minutes));
        self.apply_block_mutation(
            &BlockMutation {
                save: vec![copy.clone()],
                delete: Vec::new(),
            },
            "Duplicated block",
        );
        copy
    }

    pub fn paste_block(&mut self, source: &Block, date_key: &DateKey, start_minutes: f64) -> Block {
        let block = paste_block_at(source, date_key, start_minutes, None);
        self.apply_block_mutation(
            &BlockMutation {
                save: vec![block.clone()],
                delete: Vec::new(),
            },
            "Pasted block",
        );
        block
    }

    pub fn convert_block_all_day(
        &mut self,
        block: &Block,
        occurrence_date: &DateKey,
        to_all_day: bool,
        scope: RecurrenceScope,
    ) -> BlockMutation {
        if to_all_day {
            let mutation = crate::block_editing::apply_block_all_day_change(block, occurrence_date, true, scope);
            return self.apply_block_mutation(&mutation, "Moved block to all-day");
        }
        let start = 9.0 * 60.0;
        let end = 10.0 * 60.0;
        let changes = BlockChanges {
            is_all_day: Some(false),
            start_time: Some(crate::date::timestamp_for(occurrence_date, start)),
            end_time: Some(crate::date::timestamp_for(occurrence_date, end)),
            ..Default::default()
        };
        let mutation = apply_block_edit(block, occurrence_date, &changes, scope);
        self.apply_block_mutation(&mutation, "Moved block to calendar")
    }

    pub fn toggle_block_complete(&mut self, block: &Block, occurrence_date: &DateKey, task: Option<&Task>) -> Block {
        let completed = !block.is_completed;
        let now = self.clock.now();
        let before = self.snapshot();
        let mutation = apply_block_edit(
            block,
            occurrence_date,
            &BlockChanges {
                is_completed: Some(completed),
                ..Default::default()
            },
            RecurrenceScope::Occurrence,
        );
        let updated_block = mutation
            .save
            .iter()
            .find(|item| item.id != block.id)
            .or_else(|| mutation.save.first())
            .cloned()
            .unwrap_or_else(|| block.clone());
        self.apply_mutation_memory(&mutation);
        if let Some(task) = task.filter(|task| can_complete_task(task)) {
            let updated_task = set_task_completion(task, completed, occurrence_date, &now);
            upsert(&mut self.tasks, updated_task);
        }
        self.commit(before, if completed { "Completed block" } else { "Reopened block" });
        updated_block
    }

    pub fn toggle_task_complete(&mut self, task: &Task, completed: bool, date_key: &DateKey) -> Task {
        let now = self.clock.now();
        let before = self.snapshot();
        let updated_task = set_task_completion(task, completed, date_key, &now);
        let linked: Vec<Block> = self
            .blocks
            .iter()
            .filter(|block| {
                block.task_id == Some(task.id)
                    && !has_recurrence(block)
                    && (!task.is_habit || &date_key_of_timestamp(&block.start_time) == date_key)
            })
            .cloned()
            .collect();
        let mutations: Vec<BlockMutation> = linked
            .iter()
            .map(|block| {
                apply_block_edit(
                    block,
                    &date_key_of_timestamp(&block.start_time),
                    &BlockChanges {
                        is_completed: Some(completed),
                        ..Default::default()
                    },
                    RecurrenceScope::Occurrence,
                )
            })
            .collect();
        let merged = crate::block_editing::merge_block_mutations(&mutations);
        self.apply_mutation_memory(&merged);
        upsert(&mut self.tasks, updated_task.clone());
        self.commit(before, if completed { "Completed task" } else { "Reopened task" });
        updated_task
    }

    pub fn create_task_with_deadline(&mut self, date_key: &DateKey, goal_id: Option<GoalId>) -> Task {
        let order = next_order(
            self.tasks
                .iter()
                .filter(|task| task.goal_id == goal_id)
                .map(|task| task.order),
        );
        let task = create_task(CreateTaskInput {
            title: "New task".to_string(),
            deadline: Some(date_key.clone()),
            goal_id,
            order: Some(order),
            now: Some(self.clock.now()),
            ..Default::default()
        });
        let before = self.snapshot();
        self.tasks.push(task.clone());
        self.commit(before, "Created task with deadline");
        task
    }

    pub fn pin_task(&mut self, task: &Task, date_key: &DateKey, start_minutes: Option<f64>) -> Block {
        let duration = task.estimated_minutes.unwrap_or(60) as f64;
        let start = find_free_slot(&self.blocks, date_key, duration, start_minutes.unwrap_or(9.0 * 60.0));
        let block = crate::block_editing::create_block(CreateBlockInput {
            title: task.title.clone(),
            date_key: date_key.clone(),
            start_minutes: start,
            end_minutes: start + duration,
            block_type: Some(if task.is_habit {
                BlockType::Habit
            } else {
                BlockType::Task
            }),
            goal_id: task.goal_id,
            task_id: Some(task.id),
            ..Default::default()
        });
        let description = format!("Pinned “{}” to the calendar", task.title);
        self.apply_block_mutation(
            &BlockMutation {
                save: vec![block.clone()],
                delete: Vec::new(),
            },
            &description,
        );
        block
    }

    fn next_stack_order(&self, date_key: &DateKey) -> u32 {
        self.tasks
            .iter()
            .filter(|task| task.planned_for.as_ref() == Some(date_key))
            .map(|task| task.planned_order.unwrap_or(0))
            .max()
            .map_or(0, |max| max + 1)
    }

    pub fn unpin_block(&mut self, block: &Block, occurrence_date: &DateKey) -> Task {
        let before = self.snapshot();
        let existing = block.task_id.and_then(|task_id| self.task(task_id).cloned());
        let task = match &existing {
            Some(existing) => {
                let planned_order = if existing.planned_for.as_ref() == Some(occurrence_date)
                    && existing.planned_order.is_some()
                {
                    existing.planned_order
                } else {
                    Some(self.next_stack_order(occurrence_date))
                };
                Task {
                    planned_for: Some(occurrence_date.clone()),
                    planned_order,
                    ..existing.clone()
                }
            }
            None => create_task(CreateTaskInput {
                title: block.title.clone(),
                goal_id: block.goal_id,
                estimated_minutes: if block.is_all_day {
                    None
                } else {
                    Some(
                        crate::date::minutes_between(&block.start_time, &block.end_time)
                            .max(15.0)
                            .round() as u32,
                    )
                },
                planned_for: Some(occurrence_date.clone()),
                planned_order: Some(self.next_stack_order(occurrence_date)),
                is_habit: block.block_type == BlockType::Habit,
                now: Some(self.clock.now()),
                ..Default::default()
            }),
        };
        let scope = if has_recurrence(block) {
            RecurrenceScope::Occurrence
        } else {
            RecurrenceScope::Series
        };
        let mutation = apply_block_delete(block, occurrence_date, scope);
        self.apply_mutation_memory(&mutation);
        upsert(&mut self.tasks, task.clone());
        let description = format!("Unpinned “{}” from the Stack", block.title);
        self.commit(before, &description);
        task
    }

    pub fn add_block_as_subtask(
        &mut self,
        block: &Block,
        occurrence_date: &DateKey,
        target_task_id: TaskId,
    ) -> Option<Subtask> {
        if self.task(target_task_id).is_none() {
            return None;
        }
        let existing: Vec<Subtask> = self
            .subtasks
            .iter()
            .filter(|subtask| subtask.task_id == target_task_id)
            .cloned()
            .collect();
        let subtask = create_subtask(CreateSubtaskInput {
            task_id: target_task_id,
            title: block.title.clone(),
            order: next_order(existing.iter().map(|item| item.order)),
        });
        let scope = if has_recurrence(block) {
            RecurrenceScope::Occurrence
        } else {
            RecurrenceScope::Series
        };
        let mutation = apply_block_delete(block, occurrence_date, scope);
        let before = self.snapshot();
        self.apply_mutation_memory(&mutation);
        self.subtasks.push(subtask.clone());
        let description = format!("Added “{}” as a subtask", block.title);
        self.commit(before, &description);
        Some(subtask)
    }

    // ---- task operations ----

    pub fn save_task(&mut self, task: Task, description: &str) -> Task {
        let before = self.snapshot();
        upsert(&mut self.tasks, task.clone());
        self.commit(before, description);
        task
    }

    pub fn create_task_for_goal(&mut self, goal_id: GoalId, title: &str) -> Task {
        let order = next_order(
            self.tasks
                .iter()
                .filter(|task| task.goal_id == Some(goal_id))
                .map(|task| task.order),
        );
        let task = create_task(CreateTaskInput {
            title: title.to_string(),
            goal_id: Some(goal_id),
            order: Some(order),
            now: Some(self.clock.now()),
            ..Default::default()
        });
        let before = self.snapshot();
        self.tasks.push(task.clone());
        self.commit(before, "Created task");
        task
    }

    fn replace_tasks(&mut self, updated: Vec<Task>, description: &str) {
        let before = self.snapshot();
        self.tasks = updated;
        self.commit(before, description);
    }

    pub fn complete_tasks_bulk(&mut self, ids: &std::collections::HashSet<TaskId>) {
        let updated = complete_tasks(&self.tasks, ids, &self.clock.now());
        self.replace_tasks(updated, "Completed tasks");
    }

    pub fn reopen_tasks_bulk(&mut self, ids: &std::collections::HashSet<TaskId>) {
        let updated = reopen_tasks(&self.tasks, ids, &self.clock.now());
        self.replace_tasks(updated, "Reopened tasks");
    }

    pub fn move_tasks_bulk(&mut self, ids: &std::collections::HashSet<TaskId>, goal_id: GoalId) {
        let updated = move_tasks_to_goal(&self.tasks, ids, goal_id, &self.milestones);
        self.replace_tasks(updated, "Moved tasks");
    }

    pub fn add_tasks_to_stack_bulk(&mut self, ids: &std::collections::HashSet<TaskId>, date_key: &DateKey) {
        let updated = add_tasks_to_stack(&self.tasks, ids, date_key);
        self.replace_tasks(updated, "Added tasks to the Stack");
    }

    pub fn remove_tasks_from_stack_bulk(&mut self, ids: &std::collections::HashSet<TaskId>) {
        let updated = remove_tasks_from_stack(&self.tasks, ids);
        self.replace_tasks(updated, "Removed tasks from the Stack");
    }

    pub fn delete_tasks_bulk(&mut self, ids: &std::collections::HashSet<TaskId>) {
        let before = self.snapshot();
        let result = delete_tasks_cascade(&self.tasks, &self.subtasks, ids, &self.blocks);
        self.tasks = result.tasks;
        self.subtasks = result.subtasks;
        self.blocks = result.blocks;
        self.commit(before, "Deleted tasks");
    }

    pub fn remove_task_from_stack(&mut self, task_id: TaskId) {
        let Some(task) = self.task(task_id).cloned() else {
            return;
        };
        self.save_task(
            Task {
                planned_for: None,
                planned_order: None,
                ..task
            },
            "Removed task from the Stack",
        );
    }

    pub fn reorder_stack_task(&mut self, task_id: TaskId, direction: MoveDirection, date_key: &DateKey) {
        let archived: std::collections::HashSet<GoalId> =
            self.goals.iter().filter(|goal| goal.archived).map(|goal| goal.id).collect();
        let visible: Vec<Task> = self
            .tasks
            .iter()
            .filter(|task| task.goal_id.is_none_or(|goal_id| !archived.contains(&goal_id)))
            .cloned()
            .collect();
        let updated = reorder_stack(&visible, task_id, direction, date_key);
        let before = self.snapshot();
        for task in updated {
            upsert(&mut self.tasks, task);
        }
        self.commit(before, "Reordered Stack");
    }

    pub fn save_subtask(&mut self, subtask: Subtask, description: &str) -> Subtask {
        let before = self.snapshot();
        upsert(&mut self.subtasks, subtask.clone());
        self.commit(before, description);
        subtask
    }

    pub fn add_subtask(&mut self, task_id: TaskId, title: &str) -> Subtask {
        let existing: Vec<Subtask> = self
            .subtasks
            .iter()
            .filter(|subtask| subtask.task_id == task_id)
            .cloned()
            .collect();
        let subtask = create_subtask(CreateSubtaskInput {
            task_id,
            title: title.to_string(),
            order: next_order(existing.iter().map(|item| item.order)),
        });
        self.save_subtask(subtask, "Added subtask")
    }

    pub fn delete_subtask(&mut self, subtask_id: SubtaskId) {
        let before = self.snapshot();
        remove_by_id(&mut self.subtasks, &subtask_id.to_string());
        self.commit(before, "Deleted subtask");
    }

    pub fn move_subtask(&mut self, task_id: TaskId, subtask_id: SubtaskId, direction: MoveDirection) {
        let list: Vec<Subtask> = sort_subtasks(
            &self
                .subtasks
                .iter()
                .filter(|subtask| subtask.task_id == task_id)
                .cloned()
                .collect::<Vec<_>>(),
        );
        let updated = move_ordered(&list, &subtask_id.to_string(), direction);
        let before = self.snapshot();
        for subtask in updated {
            upsert(&mut self.subtasks, subtask);
        }
        self.commit(before, "Reordered subtasks");
    }

    // ---- goal operations ----

    pub fn save_goal(&mut self, goal: Goal, description: &str) -> Goal {
        let before = self.snapshot();
        upsert(&mut self.goals, goal.clone());
        self.commit(before, description);
        goal
    }

    pub fn create_goal_from_draft(
        &mut self,
        name: &str,
        kind: GoalKind,
        color: &str,
        icon: &str,
    ) -> Goal {
        let order = next_order(
            self.goals
                .iter()
                .filter(|goal| goal.kind == kind)
                .map(|goal| goal.order),
        );
        let goal = create_goal(CreateGoalInput {
            name: name.to_string(),
            kind,
            color: color.to_string(),
            icon: icon.to_string(),
            order: Some(order),
            now: Some(self.clock.now()),
        });
        let description = if kind == GoalKind::Season {
            format!("Added season goal “{name}”")
        } else {
            format!("Added support area “{name}”")
        };
        self.save_goal(goal, &description)
    }

    pub fn duplicate_goal_action(&mut self, goal: &Goal, include_milestones: bool, include_tasks: bool) -> Goal {
        let order = next_order(
            self.goals
                .iter()
                .filter(|item| item.kind == goal.kind)
                .map(|item| item.order),
        );
        let result = duplicate_goal(DuplicateGoalInput {
            goal: goal.clone(),
            milestones: self.milestones.clone(),
            tasks: self.tasks.clone(),
            subtasks: self.subtasks.clone(),
            include_milestones,
            include_tasks,
            order,
            now: self.clock.now(),
        });
        let before = self.snapshot();
        upsert(&mut self.goals, result.goal.clone());
        for milestone in result.milestones {
            upsert(&mut self.milestones, milestone);
        }
        for task in result.tasks {
            upsert(&mut self.tasks, task);
        }
        for subtask in result.subtasks {
            upsert(&mut self.subtasks, subtask);
        }
        let description = format!("Duplicated “{}”", goal.name);
        self.commit(before, &description);
        result.goal
    }

    pub fn set_goal_archived(&mut self, goal_id: GoalId, archived: bool) {
        let Some(goal) = self.goal(goal_id).cloned() else {
            return;
        };
        let description = if archived {
            format!("Archived “{}”", goal.name)
        } else {
            format!("Restored “{}”", goal.name)
        };
        self.save_goal(Goal { archived, ..goal }, &description);
    }

    pub fn set_goal_completed(&mut self, goal_id: GoalId, completed: bool) {
        let Some(goal) = self.goal(goal_id).cloned() else {
            return;
        };
        let description = if completed {
            format!("Completed “{}”", goal.name)
        } else {
            format!("Reopened “{}”", goal.name)
        };
        let completed_at = if completed { Some(self.clock.now()) } else { None };
        self.save_goal(Goal { completed_at, ..goal }, &description);
    }

    pub fn delete_goal_action(&mut self, goal_id: GoalId) {
        let Some(goal) = self.goal(goal_id).cloned() else {
            return;
        };
        let result = delete_goal(DeleteGoalInput {
            goal: goal.clone(),
            goals: self.goals.clone(),
            tasks: self.tasks.clone(),
            milestones: self.milestones.clone(),
            blocks: self.blocks.clone(),
            now: self.clock.now(),
        });
        let before = self.snapshot();
        self.goals = result.goals;
        self.milestones = result.milestones;
        self.tasks = result.tasks;
        self.blocks = result.blocks;
        let description = format!("Deleted “{}”", goal.name);
        self.commit(before, &description);
    }

    pub fn move_goal(&mut self, goal_id: GoalId, direction: MoveDirection) {
        let Some(goal) = self.goal(goal_id).cloned() else {
            return;
        };
        if goal.kind == GoalKind::Inbox {
            return;
        }
        let group: Vec<Goal> = sort_goals(
            &self
                .goals
                .iter()
                .filter(|item| item.kind == goal.kind && !item.archived && item.kind != GoalKind::Inbox)
                .cloned()
                .collect::<Vec<_>>(),
        );
        let updated = move_ordered(&group, &goal_id.to_string(), direction);
        let before = self.snapshot();
        for goal in updated {
            upsert(&mut self.goals, goal);
        }
        self.commit(before, "Reordered goals");
    }

    // ---- milestone operations ----

    pub fn add_milestone(&mut self, goal_id: GoalId, title: &str) -> Milestone {
        let existing: Vec<Milestone> = self
            .milestones
            .iter()
            .filter(|milestone| milestone.goal_id == goal_id)
            .cloned()
            .collect();
        let milestone = create_milestone(CreateMilestoneInput {
            goal_id,
            title: title.to_string(),
            due_date: None,
            completed_at: None,
            order: next_order(existing.iter().map(|item| item.order)),
            now: Some(self.clock.now()),
        });
        let before = self.snapshot();
        self.milestones.push(milestone.clone());
        self.commit(before, "Added milestone");
        milestone
    }

    pub fn toggle_milestone(&mut self, milestone_id: MilestoneId) {
        let Some(milestone) = self.milestone(milestone_id).cloned() else {
            return;
        };
        let completed_at = if milestone.completed_at.is_some() {
            None
        } else {
            Some(self.clock.now())
        };
        let before = self.snapshot();
        upsert(
            &mut self.milestones,
            Milestone {
                completed_at,
                ..milestone
            },
        );
        self.commit(before, "Toggled milestone");
    }

    pub fn update_milestone(&mut self, milestone: Milestone) {
        let before = self.snapshot();
        upsert(&mut self.milestones, milestone);
        self.commit(before, "Updated milestone");
    }

    pub fn move_milestone(&mut self, milestone_id: MilestoneId, direction: MoveDirection) {
        let Some(milestone) = self.milestone(milestone_id).cloned() else {
            return;
        };
        let list = milestones_for_goal(&self.milestones, milestone.goal_id);
        let updated = move_ordered(&list, &milestone_id.to_string(), direction);
        let before = self.snapshot();
        for item in updated {
            upsert(&mut self.milestones, item);
        }
        self.commit(before, "Reordered milestones");
    }

    pub fn delete_milestone(&mut self, milestone_id: MilestoneId) {
        let before = self.snapshot();
        remove_by_id(&mut self.milestones, &milestone_id.to_string());
        for task in self.tasks.iter_mut() {
            if task.milestone_id == Some(milestone_id) {
                task.milestone_id = None;
            }
        }
        self.commit(before, "Deleted milestone");
    }

    // ---- journal and brain dump ----

    pub fn save_journal_entry(&mut self, entry: JournalEntry) -> bool {
        let previous = self.journal_entries.clone();
        upsert(&mut self.journal_entries, entry.clone());
        if let Err(error) = entry
            .validate()
            .and_then(|_| self.store.journal_entries.save(&entry))
        {
            self.journal_entries = previous;
            self.set_error(error);
            return false;
        }
        true
    }

    pub fn delete_journal_entry(&mut self, id: crate::ids::JournalEntryId) -> bool {
        let previous = self.journal_entries.clone();
        remove_by_id(&mut self.journal_entries, &id.to_string());
        if let Err(error) = self.store.journal_entries.delete(&id.to_string()) {
            self.journal_entries = previous;
            self.set_error(error);
            return false;
        }
        true
    }

    pub fn import_journal(
        &mut self,
        result: &crate::journal_import::JournalImportResult,
    ) -> Option<crate::journal_import::ImportJournalResult> {
        match crate::journal_import::import_journal_entries(&self.store, result) {
            Ok(imported) => {
                self.journal_entries.extend(imported.entries.clone());
                Some(imported)
            }
            Err(error) => {
                if let Ok(entries) = self.store.journal_entries.list() {
                    self.journal_entries = entries;
                }
                self.set_error(error);
                None
            }
        }
    }

    pub fn apply_braindump(
        &mut self,
        drafts: &[crate::braindump::BraindumpDraft],
    ) -> Option<Vec<Task>> {
        match crate::braindump::apply_braindump(&self.store, drafts, self.now()) {
            Ok(created) => {
                self.tasks.extend(created.clone());
                Some(created)
            }
            Err(error) => {
                if let Ok(tasks) = self.store.tasks.list() {
                    self.tasks = tasks;
                }
                self.set_error(error);
                None
            }
        }
    }

    // ---- settings ----

    pub fn save_calendar_settings(&mut self, settings: CalendarSettings) {
        let previous = self.calendar_settings.clone();
        self.calendar_settings = settings.clone();
        if let Err(error) = self.store.settings.save(&settings) {
            self.calendar_settings = previous;
            self.set_error(error);
        }
    }

    pub fn save_app_settings(&mut self, settings: AppSettings) {
        let previous = self.app_settings.clone();
        self.app_settings = settings.clone();
        if let Err(error) = self.store.app_settings.save(&settings) {
            self.app_settings = previous;
            self.set_error(error);
        }
    }

    // ---- season operations ----

    pub fn save_season_plan(&mut self, plan: SeasonPlan) {
        let previous = self.season_plans.clone();
        let was_dirty = self.plans_dirty;
        self.season_plans = vec![plan];
        if let Err(error) = self.persist_plans() {
            self.season_plans = previous;
            self.plans_dirty = was_dirty;
            self.set_error(error);
        } else {
            self.plans_dirty = false;
        }
    }

    pub fn delete_season_plan(&mut self, plan_id: SeasonPlanId) {
        let previous = self.season_plans.clone();
        let was_dirty = self.plans_dirty;
        self.season_plans.retain(|plan| plan.id != plan_id);
        if let Err(error) = self.persist_plans() {
            self.season_plans = previous;
            self.plans_dirty = was_dirty;
            self.set_error(error);
        } else {
            self.plans_dirty = false;
        }
    }

    pub fn ensure_season_plan(&mut self) -> SeasonPlan {
        if let Some(plan) = self.season_plans.first().cloned() {
            if self.plans_dirty {
                if let Err(error) = self.persist_plans() {
                    self.set_error(error);
                } else {
                    self.plans_dirty = false;
                }
            }
            return plan;
        }
        let plan = create_season_plan(CreateSeasonPlanInput {
            now: Some(self.clock.now()),
            ..Default::default()
        });
        self.season_plans = vec![plan.clone()];
        if let Err(error) = self.persist_plans() {
            self.plans_dirty = true;
            self.set_error(error);
        } else {
            self.plans_dirty = false;
        }
        plan
    }

    pub fn replace_season_plan(
        &mut self,
        step: SeasonPlanStep,
        selected_goal_ids: Vec<GoalId>,
        keep_coach_memory: bool,
    ) -> SeasonPlan {
        let before = self.snapshot();
        let plan = create_season_plan(CreateSeasonPlanInput {
            now: Some(self.clock.now()),
            step: Some(step),
            selected_goal_ids: Some(selected_goal_ids),
            keep_coach_memory: Some(keep_coach_memory),
            ..Default::default()
        });
        self.season_plans = vec![plan.clone()];
        self.commit(before, "Planned the next season");
        plan
    }

    pub fn sign_season_plan(&mut self, plan: &SeasonPlan) -> ApplySeasonPlanResult {
        let now = self.clock.now();
        let start_date = if plan.start_date < self.today {
            self.today.clone()
        } else {
            plan.start_date.clone()
        };
        let result = apply_season_plan(ApplySeasonPlanInput {
            plan: SeasonPlan {
                start_date,
                ..plan.clone()
            },
            seasons: self.seasons.clone(),
            goals: self.goals.clone(),
            now,
        });
        let before = self.snapshot();
        self.seasons = result.seasons.clone();
        self.goals = result.goals.clone();
        self.commit(before, "Started a new season");
        result
    }

    pub fn wrap_season(&mut self, season_id: crate::ids::SeasonId) {
        let Some(season) = self.seasons.iter().find(|season| season.id == season_id).cloned() else {
            return;
        };
        let before = self.snapshot();
        let now = self.clock.now();
        upsert(
            &mut self.seasons,
            Season {
                status: SeasonStatus::Completed,
                wrapped_at: season.wrapped_at.or(Some(now)),
                ..season
            },
        );
        self.commit(before, "Wrapped season");
    }

    pub fn wrap_season_and_start_plan(
        &mut self,
        season_id: crate::ids::SeasonId,
        step: SeasonPlanStep,
        selected_goal_ids: Vec<GoalId>,
        keep_coach_memory: bool,
    ) -> Option<SeasonPlan> {
        let season = self.seasons.iter().find(|season| season.id == season_id).cloned()?;
        let before = self.snapshot();
        let now = self.clock.now();
        upsert(
            &mut self.seasons,
            Season {
                status: SeasonStatus::Completed,
                wrapped_at: season.wrapped_at.clone().or(Some(now.clone())),
                ..season
            },
        );
        let plan = create_season_plan(CreateSeasonPlanInput {
            now: Some(now),
            step: Some(step),
            selected_goal_ids: Some(selected_goal_ids),
            keep_coach_memory: Some(keep_coach_memory),
            ..Default::default()
        });
        self.season_plans = vec![plan.clone()];
        if self.commit(before, "Wrapped season and started planning the next") {
            Some(plan)
        } else {
            None
        }
    }

    pub fn season_recap(&self, season: &Season) -> SeasonRecap {
        season_recap(SeasonRecapInput {
            season,
            goals: &self.goals,
            tasks: &self.tasks,
            milestones: &self.milestones,
            blocks: &self.blocks,
            focus_sessions: &self.focus_sessions,
        })
    }

    pub fn restart_season(
        &mut self,
        active_season: Option<&Season>,
        handoff: &[GoalHandoffEntry],
        keep_coach_memory: bool,
    ) -> SeasonPlan {
        let now = self.clock.now();
        let updated_goals = apply_goal_handoff(&self.goals, handoff, &now);
        let before = self.snapshot();
        self.goals = updated_goals;
        if let Some(active) = active_season {
            upsert(
                &mut self.seasons,
                Season {
                    status: SeasonStatus::Completed,
                    wrapped_at: active.wrapped_at.clone().or_else(|| Some(now.clone())),
                    ..active.clone()
                },
            );
        }
        let kept_ids: Vec<GoalId> = handoff
            .iter()
            .filter(|entry| entry.action != GoalHandoffAction::Archive)
            .map(|entry| entry.goal_id)
            .collect();
        let plan = create_season_plan(CreateSeasonPlanInput {
            now: Some(now),
            step: Some(SeasonPlanStep::Duration),
            selected_goal_ids: Some(kept_ids),
            keep_coach_memory: Some(keep_coach_memory),
            ..Default::default()
        });
        self.season_plans = vec![plan.clone()];
        self.commit(before, "Restarted season");
        plan
    }

    pub fn goal_tasks(&self, goal_id: GoalId) -> Vec<Task> {
        goal_tasks(&self.tasks, goal_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::Ritual;
    use crate::seed::seed_sample_data;
    use crate::storage::MemoryStorageAdapter;
    use crate::store::create_local_store;

    fn today() -> DateKey {
        DateKey::new("2026-12-23").unwrap()
    }

    fn workspace() -> Workspace {
        let store = create_local_store(MemoryStorageAdapter::new());
        let now = Timestamp::now();
        seed_sample_data(&store, &today(), &now).unwrap();
        Workspace::open(store, today()).unwrap()
    }

    #[test]
    fn opens_seeded_store_and_computes_focus_score() {
        let ws = workspace();
        assert!(!ws.goals.is_empty());
        assert!(!ws.tasks.is_empty());
        assert!(!ws.blocks.is_empty());
        let score = ws.focus_score(&today());
        assert!(score.score <= 100);
        assert_eq!(score.date_key, today());
    }

    #[test]
    fn creates_edits_and_undoes_blocks_through_the_store() {
        let mut ws = workspace();
        let block = crate::block_editing::create_block(CreateBlockInput {
            title: "Write spec".into(),
            date_key: today(),
            start_minutes: 9.0 * 60.0,
            end_minutes: 10.0 * 60.0,
            ..Default::default()
        });
        let created = ws.create_block(block.clone());
        assert!(ws.block(created.id).is_some());
        assert!(ws.store.blocks.get(&created.id.to_string()).unwrap().is_some());

        ws.edit_block(
            &created,
            &today(),
            &BlockChanges::title("Write RFC"),
            RecurrenceScope::Series,
            "Edited block",
        );
        assert_eq!(ws.block(created.id).unwrap().title, "Write RFC");
        assert!(ws.undo.can_undo());
        assert_eq!(ws.undo_label(), Some("Edited block"));

        let undone = ws.undo().unwrap();
        assert_eq!(undone.description, "Edited block");
        assert_eq!(ws.block(created.id).unwrap().title, "Write spec");
        assert_eq!(
            ws.store.blocks.get(&created.id.to_string()).unwrap().unwrap().title,
            "Write spec"
        );
        assert!(ws.undo.can_redo());
        ws.redo();
        assert_eq!(ws.block(created.id).unwrap().title, "Write RFC");
    }

    #[test]
    fn deletes_blocks_and_creates_rituals() {
        let mut ws = workspace();
        let ritual = ws.create_ritual(Ritual::DailySync, &today(), 9.0 * 60.0);
        assert_eq!(ritual.title, "Daily sync");
        assert!(ws.block(ritual.id).is_some());
        ws.delete_block(&ritual, &today(), RecurrenceScope::Series, "Deleted block.");
        assert!(ws.block(ritual.id).is_none());
        assert!(ws.store.blocks.get(&ritual.id.to_string()).unwrap().is_none());
        ws.undo();
        assert!(ws.block(ritual.id).is_some());
    }

    #[test]
    fn pins_and_unpins_tasks_between_stack_and_calendar() {
        let mut ws = workspace();
        let goal_id = ws.goals[0].id;
        let task = ws.create_task_for_goal(goal_id, "Pin me");
        let block = ws.pin_task(&task, &today(), None);
        assert_eq!(block.task_id, Some(task.id));
        assert!(ws.block(block.id).is_some());
        let unpinned = ws.unpin_block(&block, &today());
        assert_eq!(unpinned.planned_for, Some(today()));
        assert!(ws.block(block.id).is_none());
        assert!(ws.task(task.id).unwrap().planned_for.is_some());
        ws.undo();
        assert!(ws.block(block.id).is_some());
    }

    #[test]
    fn adds_a_block_as_a_subtask_and_removes_the_block() {
        let mut ws = workspace();
        let goal_id = ws.goals[0].id;
        let task = ws.create_task_for_goal(goal_id, "Parent");
        let block = ws.create_block(crate::block_editing::create_block(CreateBlockInput {
            title: "Child step".into(),
            date_key: today(),
            start_minutes: 11.0 * 60.0,
            end_minutes: 12.0 * 60.0,
            ..Default::default()
        }));
        let subtask = ws.add_block_as_subtask(&block, &today(), task.id).unwrap();
        assert_eq!(subtask.title, "Child step");
        assert!(ws.block(block.id).is_none());
        assert!(ws.subtasks.iter().any(|item| item.id == subtask.id));
    }

    #[test]
    fn toggles_task_completion_and_updates_linked_blocks() {
        let mut ws = workspace();
        let goal_id = ws.goals[0].id;
        let task = ws.create_task_for_goal(goal_id, "Finish me");
        let block = ws.pin_task(&task, &today(), None);
        let updated = ws.toggle_task_complete(&task, true, &today());
        assert!(updated.completed_at.is_some());
        assert!(ws.block(block.id).unwrap().is_completed);
        ws.undo();
        assert!(ws.task(task.id).unwrap().completed_at.is_none());
        assert!(!ws.block(block.id).unwrap().is_completed);
    }

    #[test]
    fn bulk_task_actions_and_stack_reordering_work() {
        let mut ws = workspace();
        let goal_id = ws.goals[0].id;
        let a = ws.create_task_for_goal(goal_id, "A");
        let b = ws.create_task_for_goal(goal_id, "B");
        let ids: std::collections::HashSet<TaskId> = [a.id, b.id].into_iter().collect();
        ws.add_tasks_to_stack_bulk(&ids, &today());
        assert!(ws.task(a.id).unwrap().planned_for.is_some());
        ws.reorder_stack_task(b.id, MoveDirection::Up, &today());
        let stack = crate::tasks::stack_tasks(&ws.tasks, &today());
        let pos_a = stack.iter().position(|task| task.id == a.id);
        let pos_b = stack.iter().position(|task| task.id == b.id);
        assert!(pos_b < pos_a);
        ws.remove_tasks_from_stack_bulk(&ids);
        assert!(ws.task(a.id).unwrap().planned_for.is_none());
        ws.complete_tasks_bulk(&ids);
        assert!(ws.task(a.id).unwrap().completed_at.is_some());
        ws.reopen_tasks_bulk(&ids);
        assert!(ws.task(a.id).unwrap().completed_at.is_none());
        ws.delete_tasks_bulk(&ids);
        assert!(ws.task(a.id).is_none());
        assert!(ws.task(b.id).is_none());
    }

    #[test]
    fn goal_and_milestone_actions_persist() {
        let mut ws = workspace();
        let goal = ws.create_goal_from_draft("Ship GTD-404", GoalKind::Season, "blue", "target");
        assert_eq!(goal.kind, GoalKind::Season);
        let milestone = ws.add_milestone(goal.id, "Calendar done");
        assert_eq!(milestone.goal_id, goal.id);
        ws.toggle_milestone(milestone.id);
        assert!(ws.milestone(milestone.id).unwrap().completed_at.is_some());
        ws.update_milestone(Milestone {
            title: "Calendar + tasks done".into(),
            due_date: Some(today()),
            ..ws.milestone(milestone.id).unwrap().clone()
        });
        assert_eq!(ws.milestone(milestone.id).unwrap().title, "Calendar + tasks done");
        let copy = ws.duplicate_goal_action(&goal, true, true);
        assert_eq!(copy.name, "Ship GTD-404 copy");
        assert!(ws.milestones.iter().any(|item| item.goal_id == copy.id));
        ws.set_goal_archived(copy.id, true);
        assert!(ws.goal(copy.id).unwrap().archived);
        ws.set_goal_completed(goal.id, true);
        assert!(ws.goal(goal.id).unwrap().completed_at.is_some());
        let inbox_before = ws.goals.iter().filter(|item| item.kind == GoalKind::Inbox).count();
        ws.delete_goal_action(goal.id);
        assert!(ws.goal(goal.id).is_none());
        assert!(ws.goals.iter().any(|item| item.kind == GoalKind::Inbox));
        assert!(inbox_before <= 1);
        assert!(ws.store.goals.get(&goal.id.to_string()).unwrap().is_none());
    }

    #[test]
    fn subtasks_can_be_added_reordered_and_deleted() {
        let mut ws = workspace();
        let goal_id = ws.goals[0].id;
        let task = ws.create_task_for_goal(goal_id, "Parent");
        let first = ws.add_subtask(task.id, "One");
        let second = ws.add_subtask(task.id, "Two");
        ws.move_subtask(task.id, second.id, MoveDirection::Up);
        let sorted = sort_subtasks(
            &ws.subtasks
                .iter()
                .filter(|item| item.task_id == task.id)
                .cloned()
                .collect::<Vec<_>>(),
        );
        assert_eq!(sorted[0].id, second.id);
        ws.delete_subtask(first.id);
        assert!(ws.subtasks.iter().all(|item| item.id != first.id));
    }

    #[test]
    fn signs_wraps_and_restarts_seasons() {
        let mut ws = workspace();
        let plan = ws.ensure_season_plan();
        let plan = SeasonPlan {
            duration_weeks: 4,
            selected_goal_ids: ws
                .goals
                .iter()
                .filter(|goal| goal.kind == GoalKind::Season)
                .map(|goal| goal.id)
                .collect(),
            draft_goals: vec![crate::domain::SeasonPlanDraftGoal {
                key: "draft-1".into(),
                name: "New focus".into(),
                kind: crate::domain::SeasonPlanDraftGoalKind::Season,
                color: "teal".into(),
                icon: "target".into(),
            }],
            manifesto_text: "I will ship the calendar.".into(),
            signer_name: "Jerrison Li".into(),
            ..plan
        };
        let result = ws.sign_season_plan(&plan);
        assert_eq!(result.season.number, 2);
        assert!(ws.seasons.iter().any(|season| season.id == result.season.id));
        assert_eq!(ws.seasons.iter().filter(|season| season.status == SeasonStatus::Active).count(), 1);
        assert!(ws.goals.iter().any(|goal| goal.name == "New focus"));

        let active = ws.seasons.iter().find(|season| season.id == result.season.id).unwrap().clone();
        let recap = ws.season_recap(&active);
        assert_eq!(recap.season.id, active.id);
        ws.wrap_season(active.id);
        assert_eq!(
            ws.seasons.iter().find(|season| season.id == active.id).unwrap().status,
            SeasonStatus::Completed
        );

        let handoff: Vec<GoalHandoffEntry> = ws
            .goals
            .iter()
            .filter(|goal| goal.kind == GoalKind::Season && !goal.archived)
            .map(|goal| GoalHandoffEntry {
                goal_id: goal.id,
                completed: false,
                action: GoalHandoffAction::Keep,
            })
            .collect();
        let next_plan = ws.restart_season(Some(&active), &handoff, true);
        assert_eq!(next_plan.step, SeasonPlanStep::Duration);
        assert_eq!(ws.season_plans.len(), 1);
        assert!(ws.store.season_plans.list().unwrap().len() == 1);
    }

    #[test]
    fn persists_calendar_settings() {
        let mut ws = workspace();
        let mut settings = ws.calendar_settings.clone();
        settings.hour_height = 96;
        settings.show_all_finished_tasks = true;
        ws.save_calendar_settings(settings.clone());
        let stored = ws.store.settings.list().unwrap();
        assert_eq!(stored[0].hour_height, 96);
        assert!(stored[0].show_all_finished_tasks);
    }

    struct FailingAdapter {
        inner: std::sync::Arc<MemoryStorageAdapter>,
        fail: std::sync::Arc<std::sync::atomic::AtomicBool>,
        replace_all_calls: std::sync::Arc<std::sync::atomic::AtomicUsize>,
        task_puts: std::sync::Arc<std::sync::atomic::AtomicUsize>,
        fail_task_put_at: std::sync::Arc<std::sync::atomic::AtomicUsize>,
    }

    impl crate::storage::StorageAdapter for FailingAdapter {
        fn get(&self, collection: CollectionName, id: &str) -> Result<Option<Value>> {
            self.inner.get(collection, id)
        }

        fn put(&self, collection: CollectionName, id: &str, value: &Value) -> Result<()> {
            if collection == CollectionName::Tasks {
                let call = self.task_puts.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                let fail_at = self.fail_task_put_at.load(std::sync::atomic::Ordering::SeqCst);
                if fail_at > 0 && call == fail_at {
                    self.fail_task_put_at.store(0, std::sync::atomic::Ordering::SeqCst);
                    return Err(crate::error::CoreError::Io("disk full".into()));
                }
            }
            if self.fail.load(std::sync::atomic::Ordering::SeqCst) {
                return Err(crate::error::CoreError::Io("disk full".into()));
            }
            self.inner.put(collection, id, value)
        }

        fn delete(&self, collection: CollectionName, id: &str) -> Result<()> {
            if self.fail.load(std::sync::atomic::Ordering::SeqCst) {
                return Err(crate::error::CoreError::Io("disk full".into()));
            }
            self.inner.delete(collection, id)
        }

        fn list(&self, collection: CollectionName) -> Result<Vec<Value>> {
            self.inner.list(collection)
        }

        fn clear(&self, collection: CollectionName) -> Result<()> {
            if self.fail.load(std::sync::atomic::Ordering::SeqCst) {
                return Err(crate::error::CoreError::Io("disk full".into()));
            }
            self.inner.clear(collection)
        }

        fn replace_all(&self, collections: &BTreeMap<CollectionName, Vec<Value>>) -> Result<()> {
            self.replace_all_calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            if self.fail.load(std::sync::atomic::Ordering::SeqCst) {
                return Err(crate::error::CoreError::Io("disk full".into()));
            }
            self.inner.replace_all(collections)
        }
    }

    fn failing_workspace() -> (
        Workspace,
        std::sync::Arc<std::sync::atomic::AtomicBool>,
        std::sync::Arc<std::sync::atomic::AtomicUsize>,
    ) {
        let fail = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let calls = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let adapter = FailingAdapter {
            inner: std::sync::Arc::new(MemoryStorageAdapter::new()),
            fail: fail.clone(),
            replace_all_calls: calls.clone(),
            task_puts: std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0)),
            fail_task_put_at: std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0)),
        };
        let store = create_local_store(adapter);
        let now = Timestamp::now();
        seed_sample_data(&store, &today(), &now).unwrap();
        let ws = Workspace::open(store, today()).unwrap();
        (ws, fail, calls)
    }

    #[test]
    fn failed_commit_rolls_back_memory_and_disk_atomically() {
        let (mut ws, fail, calls) = failing_workspace();
        let block = ws.blocks.iter().find(|block| !block.is_all_day).cloned().unwrap();
        let occurrence = date_key_of_timestamp(&block.start_time);
        let original_title = block.title.clone();
        let edits_before = ws.undo.undo_size();
        let calls_before = calls.load(std::sync::atomic::Ordering::SeqCst);

        let changes = BlockChanges {
            title: Some("Should not persist".into()),
            ..Default::default()
        };
        let mutation = apply_block_edit(&block, &occurrence, &changes, RecurrenceScope::Occurrence);
        fail.store(true, std::sync::atomic::Ordering::SeqCst);
        ws.apply_block_mutation(&mutation, "Renamed block");
        fail.store(false, std::sync::atomic::Ordering::SeqCst);

        assert_eq!(ws.undo.undo_size(), edits_before, "failed commit must not push undo");
        assert_eq!(ws.block(block.id).unwrap().title, original_title, "memory rolled back");
        let stored = ws.store.blocks.list().unwrap();
        assert!(stored.iter().all(|item| item.title != "Should not persist"));
        assert_eq!(
            calls.load(std::sync::atomic::Ordering::SeqCst),
            calls_before + 1,
            "a commit must use one atomic replace_all write"
        );
        assert_eq!(ws.take_error().as_deref(), Some("disk full"));
        assert!(ws.last_error().is_none());
    }

    #[test]
    fn failed_undo_and_redo_restore_history_and_surface_the_error() {
        let (mut ws, fail, _calls) = failing_workspace();
        let block = ws.blocks.iter().find(|block| !block.is_all_day).cloned().unwrap();
        let occurrence = date_key_of_timestamp(&block.start_time);
        let original_title = block.title.clone();
        let changes = BlockChanges {
            title: Some("Renamed".into()),
            ..Default::default()
        };
        let mutation = apply_block_edit(&block, &occurrence, &changes, RecurrenceScope::Series);
        ws.apply_block_mutation(&mutation, "Renamed block");
        assert_eq!(ws.block(block.id).unwrap().title, "Renamed");
        assert_eq!(ws.undo.undo_size(), 1);

        fail.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(ws.undo().is_none());
        assert_eq!(ws.block(block.id).unwrap().title, "Renamed", "memory kept on failed undo");
        assert_eq!(ws.undo.undo_size(), 1, "undo entry returned to the undo stack");
        assert_eq!(ws.undo.redo_size(), 0);
        assert_eq!(ws.take_error().as_deref(), Some("disk full"));

        fail.store(false, std::sync::atomic::Ordering::SeqCst);
        let entry = ws.undo().unwrap();
        assert_eq!(entry.description, "Renamed block");
        assert_eq!(ws.block(block.id).unwrap().title, original_title);

        fail.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(ws.redo().is_none());
        assert_eq!(ws.block(block.id).unwrap().title, original_title, "memory kept on failed redo");
        assert_eq!(ws.undo.redo_size(), 1, "redo entry returned to the redo stack");
        assert_eq!(ws.take_error().as_deref(), Some("disk full"));

        fail.store(false, std::sync::atomic::Ordering::SeqCst);
        ws.redo().unwrap();
        assert_eq!(ws.block(block.id).unwrap().title, "Renamed");
    }

    #[test]
    fn failed_season_plan_and_settings_writes_roll_back() {
        let (mut ws, fail, _calls) = failing_workspace();
        let first = ws.ensure_season_plan();
        let stored_ids: Vec<_> = ws.store.season_plans.list().unwrap().into_iter().map(|p| p.id).collect();
        assert_eq!(stored_ids, vec![first.id]);

        fail.store(true, std::sync::atomic::Ordering::SeqCst);
        let replacement = SeasonPlan {
            id: SeasonPlanId::new(),
            step: SeasonPlanStep::Duration,
            ..first.clone()
        };
        ws.save_season_plan(replacement.clone());
        assert_eq!(ws.season_plans.len(), 1);
        assert_eq!(ws.season_plans[0].id, first.id, "failed save keeps the old plan");
        assert_eq!(ws.store.season_plans.list().unwrap()[0].id, first.id);
        assert!(ws.take_error().is_some());

        ws.delete_season_plan(first.id);
        assert_eq!(ws.season_plans[0].id, first.id, "failed delete keeps the plan");
        assert_eq!(ws.store.season_plans.list().unwrap().len(), 1);
        assert!(ws.take_error().is_some());

        let replaced = ws.replace_season_plan(SeasonPlanStep::Duration, Vec::new(), true);
        assert_eq!(ws.season_plans[0].id, first.id, "failed replace restores the old plan");
        assert_eq!(ws.store.season_plans.list().unwrap()[0].id, first.id);
        assert!(ws.take_error().is_some());
        let _ = replaced;

        let mut settings = ws.calendar_settings.clone();
        settings.hour_height = 96;
        let previous_height = ws.calendar_settings.hour_height;
        ws.save_calendar_settings(settings);
        assert_eq!(ws.calendar_settings.hour_height, previous_height);
        assert!(ws.take_error().is_some());
        fail.store(false, std::sync::atomic::Ordering::SeqCst);
    }

    #[test]
    fn invalid_edits_fail_validation_before_persisting() {
        let mut ws = workspace();
        let before_tasks = ws.tasks.clone();
        let task = ws.tasks[0].clone();
        ws.save_task(
            Task {
                title: String::new(),
                ..task
            },
            "Edited task",
        );
        assert_eq!(ws.tasks, before_tasks, "invalid task edit rolls back memory");
        assert!(ws.take_error().unwrap().contains("task.title"));
        let stored = ws.store.tasks.list().unwrap();
        assert!(stored.iter().all(|item| !item.title.is_empty()));
        assert_eq!(stored, before_tasks);

        let plan = ws.ensure_season_plan();
        let before_plans = ws.season_plans.clone();
        ws.save_season_plan(SeasonPlan {
            duration_weeks: 0,
            ..plan
        });
        assert_eq!(ws.season_plans, before_plans, "invalid plan rolls back memory");
        assert!(ws.take_error().unwrap().contains("durationWeeks"));
        assert_eq!(ws.store.season_plans.list().unwrap(), before_plans);

        let reopened = Workspace::open(ws.store, today()).unwrap();
        assert_eq!(reopened.tasks, before_tasks);
        assert_eq!(reopened.season_plans, before_plans);
    }

    #[test]
    fn failed_initial_season_plan_persists_on_retry() {
        let (mut ws, fail, _calls) = failing_workspace();
        fail.store(true, std::sync::atomic::Ordering::SeqCst);
        let first = ws.ensure_season_plan();
        assert_eq!(ws.season_plans.len(), 1);
        assert!(ws.store.season_plans.list().unwrap().is_empty());
        assert!(ws.take_error().is_some());

        let second = ws.ensure_season_plan();
        assert_eq!(second.id, first.id);
        assert!(ws.store.season_plans.list().unwrap().is_empty(), "still failing");
        assert!(ws.take_error().is_some());

        fail.store(false, std::sync::atomic::Ordering::SeqCst);
        let third = ws.ensure_season_plan();
        assert_eq!(third.id, first.id);
        assert_eq!(ws.store.season_plans.list().unwrap()[0].id, first.id);
        assert!(ws.last_error().is_none());
        assert!(ws.ensure_season_plan().id == first.id);
    }

    #[test]
    fn wrap_and_start_plan_is_atomic_and_retries() {
        let (mut ws, fail, _calls) = failing_workspace();
        let active = ws
            .seasons
            .iter()
            .find(|season| season.status == SeasonStatus::Active)
            .cloned()
            .unwrap();
        let before_seasons = ws.seasons.clone();
        let before_plans = ws.season_plans.clone();
        let goal_ids: Vec<GoalId> = ws
            .goals
            .iter()
            .filter(|goal| goal.kind == GoalKind::Season)
            .map(|goal| goal.id)
            .collect();

        fail.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(ws
            .wrap_season_and_start_plan(active.id, SeasonPlanStep::Duration, goal_ids.clone(), true)
            .is_none());
        assert_eq!(ws.seasons, before_seasons);
        assert_eq!(ws.season_plans, before_plans);
        assert_eq!(ws.store.seasons.list().unwrap(), before_seasons);
        assert_eq!(ws.store.season_plans.list().unwrap(), before_plans);
        assert!(ws.take_error().is_some());

        fail.store(false, std::sync::atomic::Ordering::SeqCst);
        let plan = ws
            .wrap_season_and_start_plan(active.id, SeasonPlanStep::Duration, goal_ids, true)
            .unwrap();
        assert_eq!(plan.step, SeasonPlanStep::Duration);
        assert_eq!(
            ws.seasons.iter().find(|season| season.id == active.id).unwrap().status,
            SeasonStatus::Completed
        );
        assert_eq!(
            ws.store
                .seasons
                .list()
                .unwrap()
                .iter()
                .find(|season| season.id == active.id)
                .unwrap()
                .status,
            SeasonStatus::Completed
        );
        assert_eq!(ws.store.season_plans.list().unwrap(), ws.season_plans);
        assert!(ws.last_error().is_none());
    }

    #[test]
    fn gtd_407_partial_braindump_failure_rolls_back_and_retries_without_duplicates() {
        let fail = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let calls = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let fail_task_put_at = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let task_puts = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let adapter = FailingAdapter {
            inner: std::sync::Arc::new(MemoryStorageAdapter::new()),
            fail,
            replace_all_calls: calls,
            task_puts: task_puts.clone(),
            fail_task_put_at: fail_task_put_at.clone(),
        };
        let store = create_local_store(adapter);
        seed_sample_data(&store, &today(), &Timestamp::now()).unwrap();
        let mut ws = Workspace::open(store, today()).unwrap();
        let before = ws.tasks.len();
        task_puts.store(0, std::sync::atomic::Ordering::SeqCst);
        fail_task_put_at.store(2, std::sync::atomic::Ordering::SeqCst);
        let parsed = crate::braindump::parse_braindump(
            "Partial braindump one\nPartial braindump two",
            crate::braindump::ParseBraindumpInput {
                goals: &ws.goals,
                today_key: today(),
                auto_assign_goals: false,
            },
        );
        assert!(ws.apply_braindump(&parsed.drafts).is_none());
        assert_eq!(ws.store.tasks.list().unwrap().len(), before, "the first write is rolled back");
        assert_eq!(ws.tasks, ws.store.tasks.list().unwrap(), "the cache matches persisted tasks");

        let created = ws.apply_braindump(&parsed.drafts).expect("retry succeeds");
        assert_eq!(created.len(), 2);
        let stored = ws.store.tasks.list().unwrap();
        assert_eq!(stored.len(), before + 2);
        for title in ["Partial braindump one", "Partial braindump two"] {
            assert_eq!(stored.iter().filter(|task| task.title == title).count(), 1);
        }
    }

    #[test]
    fn gtd_407_journal_writes_and_braindump_tasks_persist_through_workspace() {
        let mut ws = workspace();
        let entry = crate::journal::create_journal_entry(crate::journal::CreateJournalEntryInput {
            body: "Workspace note".to_string(),
            date: Some(today()),
            ..crate::journal::CreateJournalEntryInput::new("")
        })
        .unwrap();
        assert!(ws.save_journal_entry(entry.clone()));
        assert!(ws.store.journal_entries.list().unwrap().contains(&entry));
        let parsed = crate::braindump::parse_braindump(
            "Workspace task for 20 min tomorrow",
            crate::braindump::ParseBraindumpInput {
                goals: &ws.goals,
                today_key: today(),
                auto_assign_goals: true,
            },
        );
        let created = ws.apply_braindump(&parsed.drafts).unwrap();
        assert_eq!(created.len(), 1);
        assert!(ws.store.tasks.list().unwrap().iter().any(|task| task.title == "Workspace task"));
        assert!(ws.delete_journal_entry(entry.id));
        assert!(!ws.store.journal_entries.list().unwrap().contains(&entry));
    }

    #[test]
    fn undo_restores_replaced_season_plans() {
        let mut ws = workspace();
        let first = ws.ensure_season_plan();
        let replaced = ws.replace_season_plan(SeasonPlanStep::Duration, Vec::new(), true);
        assert_ne!(replaced.id, first.id);
        assert_eq!(ws.season_plans[0].id, replaced.id);
        assert!(ws.undo().is_some());
        assert_eq!(ws.season_plans.len(), 1);
        assert_eq!(ws.season_plans[0].id, first.id);
        assert_eq!(ws.store.season_plans.list().unwrap()[0].id, first.id);
    }
}
