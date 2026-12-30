//! UI-only state: view, selection, dialogs, drag state and edit buffers.

use eframe::egui::{Pos2, Rect};
use sf_core::{
    Block, BlockChanges, BlockId, BlockMoveTarget, DateKey, Goal, GoalHandoffAction, GoalId,
    GoalKind, MilestoneId, Season, SeasonPlanFollowup, SeasonPlanId, SubtaskId, Task, TaskId,
};
use std::collections::{HashMap, HashSet};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::widgets::CalendarViewKind;

pub fn now_secs() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs_f64())
        .unwrap_or(0.0)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Route {
    Calendar,
    Tasks,
    Season,
    Toolkit,
    Journal,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SeasonFlow {
    Plan,
    Wrap,
    Restart,
}

#[derive(Clone, Debug)]
pub struct Toast {
    pub text: String,
    pub until: f64,
}

#[derive(Clone, Debug)]
pub enum GoalDialogMode {
    Create(GoalKind),
    Edit(Goal),
}

#[derive(Clone, Debug)]
pub struct GoalDialogState {
    pub mode: GoalDialogMode,
    pub name: String,
    pub kind: GoalKind,
    pub color: String,
    pub icon: String,
    pub focus_name: bool,
}

impl GoalDialogState {
    pub fn create(kind: GoalKind) -> Self {
        Self {
            mode: GoalDialogMode::Create(kind),
            name: String::new(),
            kind,
            color: "blue".to_string(),
            icon: if kind == GoalKind::Season { "target" } else { "flag" }.to_string(),
            focus_name: true,
        }
    }

    pub fn edit(goal: &Goal) -> Self {
        Self {
            mode: GoalDialogMode::Edit(goal.clone()),
            name: goal.name.clone(),
            kind: goal.kind,
            color: goal.color.clone(),
            icon: goal.icon.clone(),
            focus_name: true,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ScopeMode {
    Edit,
    Delete,
    Move,
    AllDay,
}

impl ScopeMode {
    pub fn title(self) -> &'static str {
        match self {
            ScopeMode::Edit => "Edit repeating block",
            ScopeMode::Delete => "Delete repeating block",
            ScopeMode::Move => "Move repeating block",
            ScopeMode::AllDay => "Change repeating block",
        }
    }

    pub fn verb(self) -> &'static str {
        match self {
            ScopeMode::Edit => "Apply this change to",
            ScopeMode::Delete => "Delete",
            ScopeMode::Move => "Move",
            ScopeMode::AllDay => "Change",
        }
    }
}

#[derive(Clone, Debug)]
pub enum PendingScope {
    Edit(BlockChanges),
    Delete,
    Move { target: BlockMoveTarget, contained: bool },
    AllDayMove { target_date: DateKey },
    ConvertAllDay { to_all_day: bool },
    FromAllDay {
        target_date: DateKey,
        start_minutes: f64,
        duration_minutes: f64,
    },
}

#[derive(Clone, Debug)]
pub struct ScopePrompt {
    pub mode: ScopeMode,
    pub block: Block,
    pub occurrence_date: DateKey,
    pub pending: PendingScope,
}

#[derive(Clone, Debug)]
pub enum ContextTarget {
    Slot {
        date_key: DateKey,
        minutes: f64,
        all_day: bool,
    },
    Block {
        block_id: BlockId,
        occurrence_date: DateKey,
    },
    Deadline {
        task_id: TaskId,
        date_key: DateKey,
    },
    Stack {
        task_id: TaskId,
    },
}

#[derive(Clone, Debug)]
pub struct ContextMenuState {
    pub pos: Pos2,
    pub target: ContextTarget,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TimedDragMode {
    Move,
    ResizeStart,
    ResizeEnd,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DragModifier {
    None,
    Duplicate,
    Subtask,
}

#[derive(Clone, Debug)]
pub struct ActiveTimedDrag {
    pub block_id: BlockId,
    pub occurrence_date: DateKey,
    pub mode: TimedDragMode,
    pub original_start: f32,
    pub original_end: f32,
    pub original_day_index: usize,
    pub day_index: usize,
    pub start: f32,
    pub end: f32,
    pub pointer_start: Pos2,
    pub started: bool,
    pub column_width: f32,
    pub modifier: DragModifier,
    pub subtask_target_task_id: Option<TaskId>,
    pub all_day_target_date: Option<DateKey>,
}

#[derive(Clone, Debug)]
pub struct ActiveAllDayDrag {
    pub block_id: BlockId,
    pub occurrence_date: DateKey,
    pub pointer_start: Pos2,
    pub started: bool,
    pub modifier: DragModifier,
    pub subtask_target_task_id: Option<TaskId>,
}

#[derive(Clone, Debug)]
pub enum ActiveDrag {
    Timed(ActiveTimedDrag),
    AllDay(ActiveAllDayDrag),
}

#[derive(Clone, Debug)]
pub struct DragPreview {
    pub block_id: BlockId,
    pub occurrence_date: DateKey,
    pub day_index: usize,
    pub start: f32,
    pub end: f32,
    pub modifier: DragModifier,
}

#[derive(Clone, Debug, Default)]
pub struct PlanUi {
    pub loaded_id: Option<SeasonPlanId>,
    pub ramble: String,
    pub manifesto: String,
    pub signer: String,
    pub followups: Vec<SeasonPlanFollowup>,
    pub new_goal: String,
    pub custom_duration: bool,
    pub custom_weeks: String,
    pub signed: Option<(Season, usize)>,
}

#[derive(Clone, Debug, Default)]
pub struct WrapUi {
    pub index: usize,
}

#[derive(Clone, Debug, Default)]
pub struct RestartUi {
    pub completed: HashSet<GoalId>,
    pub actions: HashMap<GoalId, GoalHandoffAction>,
    pub keep_memory: bool,
}

pub struct UiState {
    pub view: CalendarViewKind,
    pub current_date: DateKey,
    pub route: Route,
    pub rail_collapsed: bool,
    pub rail_width: f32,
    pub right_panel_visible: bool,
    pub selected_block_id: Option<BlockId>,
    pub selected_occurrence_date: Option<DateKey>,
    pub selected_goal_id: Option<GoalId>,
    pub selected_task_id: Option<TaskId>,
    pub selected_task_ids: HashSet<TaskId>,
    pub all_day_collapsed: bool,
    pub stack_row_collapsed: bool,
    pub block_clipboard: Option<Block>,
    pub hovered_slot: Option<(DateKey, f64)>,
    pub hovered_block: Option<(BlockId, DateKey)>,
    pub hovered_stack_task_id: Option<TaskId>,
    pub tasks_show_completed: bool,
    pub show_archived_goals: bool,
    pub show_completed_goals: bool,
    pub season_flow: Option<SeasonFlow>,
    pub shortcuts_help_open: bool,
    pub dark: bool,
    pub toast: Option<Toast>,
    pub goal_dialog: Option<GoalDialogState>,
    pub duplicate_goal_target: Option<Goal>,
    pub duplicate_include_milestones: bool,
    pub duplicate_include_tasks: bool,
    pub delete_goal_target: Option<Goal>,
    pub scope_prompt: Option<ScopePrompt>,
    pub menu: Option<ContextMenuState>,
    pub drag: Option<ActiveDrag>,
    pub drag_preview: Option<DragPreview>,
    pub all_day_drop_target: Option<DateKey>,
    pub adding_goal_kind: Option<GoalKind>,
    pub new_goal_name: String,
    pub new_goal_focus: bool,
    pub rail_season_collapsed: bool,
    pub rail_support_collapsed: bool,
    pub adding_task_goal: Option<GoalId>,
    pub new_task_title: String,
    pub new_task_focus: bool,
    pub task_title: String,
    pub task_notes: String,
    pub task_synced: Option<Task>,
    pub new_subtask_title: String,
    pub custom_recurrence_open: bool,
    pub task_estimate: String,
    pub task_deadline: String,
    pub task_interval: String,
    pub task_count: String,
    pub plan_ui: PlanUi,
    pub wrap_ui: WrapUi,
    pub restart_ui: RestartUi,
    pub block_title: String,
    pub block_notes: String,
    pub block_synced: Option<(BlockId, DateKey, String, String)>,
    pub block_start: String,
    pub block_end: String,
    pub block_start_dirty: bool,
    pub block_end_dirty: bool,
    pub block_time_synced: Option<(BlockId, DateKey, f64, f64)>,
    pub new_milestone_by_goal: HashMap<GoalId, String>,
    pub milestone_titles: HashMap<MilestoneId, String>,
    pub milestone_dues: HashMap<MilestoneId, String>,
    pub subtask_titles: HashMap<SubtaskId, String>,
    pub hit_all_day: HashMap<DateKey, Rect>,
    pub hit_all_day_blocks: Vec<(BlockId, DateKey, Rect)>,
    pub hit_stack: Vec<(TaskId, Rect)>,
    pub hit_blocks: Vec<(BlockId, DateKey, Rect)>,
    pub hit_columns: HashMap<DateKey, Rect>,
    pub grid_clip: Option<Rect>,
    pub hour_height: f32,
    pub text_focus: bool,
}

impl UiState {
    pub fn new(today: DateKey) -> Self {
        Self {
            view: CalendarViewKind::Week,
            current_date: today,
            route: Route::Calendar,
            rail_collapsed: false,
            rail_width: 224.0,
            right_panel_visible: true,
            selected_block_id: None,
            selected_occurrence_date: None,
            selected_goal_id: None,
            selected_task_id: None,
            selected_task_ids: HashSet::new(),
            all_day_collapsed: false,
            stack_row_collapsed: false,
            block_clipboard: None,
            hovered_slot: None,
            hovered_block: None,
            hovered_stack_task_id: None,
            tasks_show_completed: false,
            show_archived_goals: false,
            show_completed_goals: false,
            season_flow: None,
            shortcuts_help_open: false,
            dark: true,
            toast: None,
            goal_dialog: None,
            duplicate_goal_target: None,
            duplicate_include_milestones: true,
            duplicate_include_tasks: true,
            delete_goal_target: None,
            scope_prompt: None,
            menu: None,
            drag: None,
            drag_preview: None,
            all_day_drop_target: None,
            adding_goal_kind: None,
            new_goal_name: String::new(),
            new_goal_focus: false,
            rail_season_collapsed: false,
            rail_support_collapsed: false,
            adding_task_goal: None,
            new_task_title: String::new(),
            new_task_focus: false,
            task_title: String::new(),
            task_notes: String::new(),
            task_synced: None,
            new_subtask_title: String::new(),
            custom_recurrence_open: false,
            task_estimate: String::new(),
            task_deadline: String::new(),
            task_interval: String::new(),
            task_count: String::new(),
            plan_ui: PlanUi::default(),
            wrap_ui: WrapUi::default(),
            restart_ui: RestartUi {
                keep_memory: true,
                ..Default::default()
            },
            block_title: String::new(),
            block_notes: String::new(),
            block_synced: None,
            block_start: String::new(),
            block_end: String::new(),
            block_start_dirty: false,
            block_end_dirty: false,
            block_time_synced: None,
            new_milestone_by_goal: HashMap::new(),
            milestone_titles: HashMap::new(),
            milestone_dues: HashMap::new(),
            subtask_titles: HashMap::new(),
            hit_all_day: HashMap::new(),
            hit_all_day_blocks: Vec::new(),
            hit_stack: Vec::new(),
            hit_blocks: Vec::new(),
            hit_columns: HashMap::new(),
            grid_clip: None,
            hour_height: 72.0,
            text_focus: false,
        }
    }

    pub fn toast(&mut self, text: impl Into<String>) {
        self.toast = Some(Toast {
            text: text.into(),
            until: now_secs() + 2.6,
        });
    }

    pub fn clear_selection(&mut self) {
        if self.selected_block_id.is_some() || self.selected_occurrence_date.is_some() {
            self.block_synced = None;
            self.block_time_synced = None;
        }
        self.selected_block_id = None;
        self.selected_occurrence_date = None;
    }

    pub fn select_block(&mut self, block_id: BlockId, occurrence_date: DateKey) {
        if self.selected_block_id != Some(block_id)
            || self.selected_occurrence_date.as_ref() != Some(&occurrence_date)
        {
            self.block_synced = None;
            self.block_time_synced = None;
        }
        self.selected_block_id = Some(block_id);
        self.selected_occurrence_date = Some(occurrence_date);
    }

    pub fn selected_block<'a>(&self, blocks: &'a [Block]) -> Option<&'a Block> {
        let id = self.selected_block_id?;
        blocks.iter().find(|block| block.id == id)
    }

    pub fn is_modal_open(&self) -> bool {
        self.goal_dialog.is_some()
            || self.duplicate_goal_target.is_some()
            || self.delete_goal_target.is_some()
            || self.scope_prompt.is_some()
            || self.shortcuts_help_open
            || self.season_flow.is_some()
    }

    pub fn milestone_title(&mut self, id: MilestoneId, current: &str) -> &mut String {
        self.milestone_titles
            .entry(id)
            .or_insert_with(|| current.to_string())
    }

    pub fn subtask_title(&mut self, id: SubtaskId, current: &str) -> &mut String {
        self.subtask_titles
            .entry(id)
            .or_insert_with(|| current.to_string())
    }

    pub fn reset_task_detail_sync(&mut self) {
        self.task_synced = None;
        self.custom_recurrence_open = false;
        self.task_title.clear();
        self.task_notes.clear();
        self.task_estimate.clear();
        self.task_deadline.clear();
        self.task_interval.clear();
        self.task_count.clear();
        self.new_subtask_title.clear();
        self.subtask_titles.clear();
    }

    pub fn close_task_detail(&mut self) {
        self.selected_task_id = None;
        self.reset_task_detail_sync();
    }

    pub fn task_detail_sync(&mut self, task: &Task) {
        let same_task = self.task_synced.as_ref().is_some_and(|synced| synced.id == task.id);
        let changed = self.task_synced.as_ref() != Some(task);
        if !changed && same_task {
            return;
        }
        self.task_synced = Some(task.clone());
        if !same_task {
            self.new_subtask_title.clear();
            self.custom_recurrence_open = false;
        }
        self.task_title = task.title.clone();
        self.task_notes = task.notes.clone();
        self.task_estimate = task
            .estimated_minutes
            .map(|minutes| minutes.to_string())
            .unwrap_or_default();
        self.task_deadline = task
            .deadline
            .as_ref()
            .map(|date| date.as_str().to_string())
            .unwrap_or_default();
        let parsed = sf_core::parse_recurrence(task.recurrence.as_deref());
        self.task_interval = parsed.as_ref().map(|rule| rule.interval.to_string()).unwrap_or_else(|| "1".to_string());
        self.task_count = sf_core::recurrence_count(task.recurrence.as_deref())
            .map(|count| count.to_string())
            .unwrap_or_default();
    }

    pub fn milestone_due(&mut self, id: MilestoneId, current: Option<&DateKey>) -> &mut String {
        self.milestone_dues
            .entry(id)
            .or_insert_with(|| current.map(|date| date.as_str().to_string()).unwrap_or_default())
    }

    pub fn block_detail_sync(&mut self, block: &Block, occurrence_date: &DateKey, start: f64, end: f64) {
        let key = (
            block.id,
            occurrence_date.clone(),
            block.title.clone(),
            block.notes.clone(),
        );
        if self.block_synced.as_ref() != Some(&key) {
            self.block_synced = Some(key);
            self.block_title = block.title.clone();
            self.block_notes = block.notes.clone();
        }
        let time_key = (block.id, occurrence_date.clone(), start, end);
        if self.block_time_synced.as_ref() != Some(&time_key) {
            self.block_time_synced = Some(time_key);
            self.block_start = minutes_to_input(start);
            self.block_end = minutes_to_input(end);
            self.block_start_dirty = false;
            self.block_end_dirty = false;
        }
    }
}

pub fn minutes_to_input(minutes: f64) -> String {
    let clamped = minutes.round().clamp(0.0, 1439.0) as i64;
    let hours = clamped / 60;
    let mins = clamped % 60;
    format!("{hours:02}:{mins:02}")
}

pub fn input_to_minutes(value: &str) -> Option<f64> {
    let mut parts = value.split(':');
    let hours: f64 = parts.next()?.trim().parse().ok()?;
    let mins: f64 = parts.next()?.trim().parse().ok()?;
    if !hours.is_finite() || !mins.is_finite() {
        return None;
    }
    Some(hours * 60.0 + mins)
}

pub fn minutes_to_time_input(minutes: u32) -> String {
    let hours = (minutes / 60) % 24;
    let mins = minutes % 60;
    format!("{hours:02}:{mins:02}")
}

pub fn time_input_to_minutes(value: &str) -> Option<u32> {
    let mut parts = value.split(':');
    let hours: u32 = parts.next()?.trim().parse().ok()?;
    let mins: u32 = parts.next()?.trim().parse().ok()?;
    Some((hours * 60 + mins).min(1440))
}
