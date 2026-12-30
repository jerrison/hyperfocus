//! Stateful workspace over the local store: cached collections, write-through
//! persistence, and snapshot-based undo/redo for plan entities.

use crate::collection::Entity;
use crate::block_editing::{
    apply_block_delete, apply_block_edit, apply_block_move, create_ritual_block,
    duplicate_block_to_next_day, find_free_slot, paste_block_at, BlockChanges, BlockMoveTarget,
    BlockMutation, CreateBlockInput, RecurrenceScope,
};
use crate::date::date_key_of_timestamp;
use crate::domain::{
    AppSettings, Block, BlockType, CalendarSettings, DateKey, FocusSession, Goal, GoalKind,
    JournalEntry, Milestone, Season, SeasonPlan, SeasonPlanStep, SeasonStatus, Subtask, Task,
    Timestamp,
};
use crate::error::Result;
use crate::focus_score::{compute_focus_score, FocusScore};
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
    pub calendar_settings: CalendarSettings,
    pub app_settings: AppSettings,
    pub undo: UndoHistory,
    pub today: DateKey,
}

fn plan_snapshot(
    blocks: &[Block],
    tasks: &[Task],
    subtasks: &[Subtask],
    goals: &[Goal],
    milestones: &[Milestone],
    seasons: &[Season],
) -> PlanSnapshot {
    PlanSnapshot {
        blocks: blocks.to_vec(),
        tasks: tasks.to_vec(),
        subtasks: subtasks.to_vec(),
        goals: goals.to_vec(),
        milestones: milestones.to_vec(),
        seasons: seasons.to_vec(),
    }
}

fn upsert<T: Clone + Entity>(items: &mut Vec<T>, item: T) {
    if let Some(existing) = items.iter_mut().find(|existing| existing.entity_id() == item.entity_id()) {
        *existing = item;
    } else {
        items.push(item);
    }
}

fn remove_by_id<T: Entity>(items: &mut Vec<T>, id: &str) {
    items.retain(|item| item.entity_id() != id);
}

fn sync_collection<T, F>(collection: &crate::collection::Collection<T>, before: &[T], after: &[T], id: F) -> Result<()>
where
    T: Entity + Clone + PartialEq + serde::Serialize + serde::de::DeserializeOwned + crate::validation::Validate,
    F: Fn(&T) -> String,
{
    for item in after {
        let key = id(item);
        let previous = before.iter().find(|existing| id(existing) == key);
        if previous != Some(item) {
            collection.save(item)?;
        }
    }
    for item in before {
        let key = id(item);
        if !after.iter().any(|next| id(next) == key) {
            collection.delete(&key)?;
        }
    }
    Ok(())
}

impl Workspace {
    pub fn open(store: LocalStore, today: DateKey) -> Result<Self> {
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
            calendar_settings: crate::domain::default_calendar_settings(),
            app_settings: crate::domain::default_app_settings(),
            undo: UndoHistory::new(),
            today,
        };
        workspace.reload()?;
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
        Ok(())
    }

    pub fn snapshot(&self) -> PlanSnapshot {
        plan_snapshot(
            &self.blocks,
            &self.tasks,
            &self.subtasks,
            &self.goals,
            &self.milestones,
            &self.seasons,
        )
    }

    fn apply_snapshot_memory(&mut self, snapshot: &PlanSnapshot) {
        self.blocks = snapshot.blocks.clone();
        self.tasks = snapshot.tasks.clone();
        self.subtasks = snapshot.subtasks.clone();
        self.goals = snapshot.goals.clone();
        self.milestones = snapshot.milestones.clone();
        self.seasons = snapshot.seasons.clone();
    }

    fn persist_diff(&self, before: &PlanSnapshot) -> Result<()> {
        sync_collection(&self.store.blocks, &before.blocks, &self.blocks, |item| item.id.to_string())?;
        sync_collection(&self.store.tasks, &before.tasks, &self.tasks, |item| item.id.to_string())?;
        sync_collection(&self.store.subtasks, &before.subtasks, &self.subtasks, |item| {
            item.id.to_string()
        })?;
        sync_collection(&self.store.goals, &before.goals, &self.goals, |item| item.id.to_string())?;
        sync_collection(&self.store.milestones, &before.milestones, &self.milestones, |item| {
            item.id.to_string()
        })?;
        sync_collection(&self.store.seasons, &before.seasons, &self.seasons, |item| {
            item.id.to_string()
        })?;
        Ok(())
    }

    fn commit(&mut self, before: PlanSnapshot, description: &str) {
        let _ = self.persist_diff(&before);
        let after = self.snapshot();
        if after != before {
            self.undo.push(description, before, after);
        }
    }

    pub fn undo(&mut self) -> Option<UndoEntry> {
        let entry = self.undo.undo()?;
        let before = self.snapshot();
        self.apply_snapshot_memory(&entry.before);
        let _ = self.persist_diff(&before);
        Some(entry)
    }

    pub fn redo(&mut self) -> Option<UndoEntry> {
        let entry = self.undo.redo()?;
        let before = self.snapshot();
        self.apply_snapshot_memory(&entry.after);
        let _ = self.persist_diff(&before);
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
        let now = Timestamp::now();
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
        let now = Timestamp::now();
        let before = self.snapshot();
        let updated_task = set_task_completion(task, completed, date_key, &now);
        let linked: Vec<Block> = self
            .blocks
            .iter()
            .filter(|block| {
                block.task_id == Some(task.id)
                    && block.recurrence.is_none()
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
            now: Some(Timestamp::now()),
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
                now: Some(Timestamp::now()),
                ..Default::default()
            }),
        };
        let scope = if block.recurrence.is_some() {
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
        let scope = if block.recurrence.is_some() {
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
            now: Some(Timestamp::now()),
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
        let updated = complete_tasks(&self.tasks, ids, &Timestamp::now());
        self.replace_tasks(updated, "Completed tasks");
    }

    pub fn reopen_tasks_bulk(&mut self, ids: &std::collections::HashSet<TaskId>) {
        let updated = reopen_tasks(&self.tasks, ids, &Timestamp::now());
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
            now: Some(Timestamp::now()),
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
            now: Timestamp::now(),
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
        let completed_at = if completed { Some(Timestamp::now()) } else { None };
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
            now: Timestamp::now(),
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
            now: Some(Timestamp::now()),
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
            Some(Timestamp::now())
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

    // ---- settings ----

    pub fn save_calendar_settings(&mut self, settings: CalendarSettings) {
        self.calendar_settings = settings.clone();
        let _ = self.store.settings.save(&settings);
    }

    pub fn save_app_settings(&mut self, settings: AppSettings) {
        self.app_settings = settings.clone();
        let _ = self.store.app_settings.save(&settings);
    }

    // ---- season operations ----

    pub fn save_season_plan(&mut self, plan: SeasonPlan) {
        self.season_plans = vec![plan.clone()];
        let _ = self.store.season_plans.save(&plan);
    }

    pub fn delete_season_plan(&mut self, plan_id: SeasonPlanId) {
        self.season_plans.retain(|plan| plan.id != plan_id);
        let _ = self.store.season_plans.delete(&plan_id.to_string());
    }

    pub fn ensure_season_plan(&mut self) -> SeasonPlan {
        if let Some(plan) = self.season_plans.first() {
            return plan.clone();
        }
        let plan = create_season_plan(CreateSeasonPlanInput {
            now: Some(Timestamp::now()),
            ..Default::default()
        });
        self.save_season_plan(plan.clone());
        plan
    }

    pub fn replace_season_plan(
        &mut self,
        step: SeasonPlanStep,
        selected_goal_ids: Vec<GoalId>,
        keep_coach_memory: bool,
    ) -> SeasonPlan {
        for plan in self.season_plans.clone() {
            let _ = self.store.season_plans.delete(&plan.id.to_string());
        }
        let plan = create_season_plan(CreateSeasonPlanInput {
            now: Some(Timestamp::now()),
            step: Some(step),
            selected_goal_ids: Some(selected_goal_ids),
            keep_coach_memory: Some(keep_coach_memory),
            ..Default::default()
        });
        self.save_season_plan(plan.clone());
        plan
    }

    pub fn sign_season_plan(&mut self, plan: &SeasonPlan) -> ApplySeasonPlanResult {
        let now = Timestamp::now();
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
        let now = Timestamp::now();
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
        let now = Timestamp::now();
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
        self.commit(before, "Restarted season");
        let kept_ids: Vec<GoalId> = handoff
            .iter()
            .filter(|entry| entry.action != GoalHandoffAction::Archive)
            .map(|entry| entry.goal_id)
            .collect();
        self.replace_season_plan(SeasonPlanStep::Duration, kept_ids, keep_coach_memory)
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
}
