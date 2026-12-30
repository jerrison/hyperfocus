//! The calendar's time grid, all-day row, stack row and drag interactions.

use eframe::egui::*;
use sf_core::{
    add_days, date_key_of_timestamp, is_task_block, is_task_completed_on, weekday_of, Block,
    BlockMoveTarget, BlockOccurrence, BlockType, DateKey, GoalId, JournalEntry, Milestone, Task,
    TaskId,
};
use std::collections::{HashMap, HashSet};

use crate::app::SfApp;
use crate::icons::{icon, I};
use crate::state::{
    ActiveAllDayDrag, ActiveDrag, ActiveTimedDrag, ContextMenuState, ContextTarget, DragModifier,
    DragPreview, PendingScope, ScopeMode, TimedDragMode,
};
use crate::theme::{resolve_goal_colors, Theme, W};
use crate::widgets::*;

#[derive(Clone, Debug)]
pub struct DayBlockItem {
    pub occurrence: BlockOccurrence,
    pub start_hours: f32,
    pub end_hours: f32,
    pub slot: SlotLayout,
}

#[derive(Clone, Debug)]
pub enum AllDayKind {
    Block { block: Block, occurrence_date: DateKey },
    Deadline { task: Task },
    Milestone { milestone: Milestone },
    Journal { entry: JournalEntry },
}

#[derive(Clone, Debug)]
pub struct AllDayItem {
    pub id: String,
    pub title: String,
    pub goal_id: Option<GoalId>,
    pub kind: AllDayKind,
}

pub fn compute_day_blocks(
    filtered: &[BlockOccurrence],
    dates: &[DateKey],
) -> HashMap<DateKey, Vec<DayBlockItem>> {
    let mut map: HashMap<DateKey, Vec<DayBlockItem>> = HashMap::new();
    for date_key in dates {
        let day_occurrences: Vec<&BlockOccurrence> = filtered
            .iter()
            .filter(|occurrence| &occurrence.date_key == date_key && !occurrence.block.is_all_day)
            .collect();
        let layout_inputs: Vec<(String, f32, f32, bool)> = day_occurrences
            .iter()
            .map(|occurrence| {
                (
                    format!("{}:{}", occurrence.block.id, occurrence.date_key),
                    ((occurrence.start_minutes / 60.0).max(0.0)) as f32,
                    ((occurrence.end_minutes / 60.0).min(24.0)) as f32,
                    occurrence.block.block_type == BlockType::Protected,
                )
            })
            .filter(|(_, start, end, _)| end > start)
            .collect();
        let slots = layout_day_blocks(&layout_inputs);
        let mut items = Vec::new();
        for occurrence in day_occurrences {
            let key = format!("{}:{}", occurrence.block.id, occurrence.date_key);
            let Some(slot) = slots.get(&key).copied() else {
                continue;
            };
            items.push(DayBlockItem {
                start_hours: ((occurrence.start_minutes / 60.0).max(0.0)) as f32,
                end_hours: ((occurrence.end_minutes / 60.0).min(24.0)) as f32,
                slot,
                occurrence: occurrence.clone(),
            });
        }
        items.sort_by_key(|item| item.slot.z_index);
        map.insert(date_key.clone(), items);
    }
    map
}

pub fn compute_all_day(
    app: &SfApp,
    dates: &[DateKey],
    filtered: &[BlockOccurrence],
    archived_goal_ids: &HashSet<GoalId>,
) -> HashMap<DateKey, Vec<AllDayItem>> {
    let mut map: HashMap<DateKey, Vec<AllDayItem>> = HashMap::new();
    let today = &app.ws.today;
    let settings = &app.ws.calendar_settings;
    let selected_goal = app.ui.selected_goal_id;
    for date_key in dates {
        let mut items: Vec<AllDayItem> = Vec::new();
        for occurrence in filtered {
            if !occurrence.block.is_all_day {
                continue;
            }
            let days = ((occurrence.end_minutes / 1440.0).ceil() as i64).max(1);
            if date_key >= &occurrence.date_key && date_key <= &add_days(&occurrence.date_key, days - 1) {
                items.push(AllDayItem {
                    id: format!("{}:{}", occurrence.block.id, occurrence.date_key),
                    title: occurrence.block.title.clone(),
                    goal_id: occurrence.block.goal_id,
                    kind: AllDayKind::Block {
                        block: occurrence.block.clone(),
                        occurrence_date: occurrence.date_key.clone(),
                    },
                });
            }
        }
        for task in &app.ws.tasks {
            if task.deadline.as_ref() != Some(date_key) {
                continue;
            }
            if task.goal_id.is_some_and(|goal_id| archived_goal_ids.contains(&goal_id)) {
                continue;
            }
            if selected_goal.is_some_and(|goal_id| task.goal_id != Some(goal_id)) {
                continue;
            }
            let completed_on_date = if task.is_habit {
                is_task_completed_on(task, date_key)
            } else {
                task.completed_at.is_some()
            };
            let habit_completed_today = task.is_habit && is_task_completed_on(task, today);
            let finished = if task.is_habit {
                completed_on_date || habit_completed_today
            } else {
                task.completed_at.is_some()
            };
            let completed_today = if task.is_habit {
                date_key == today && completed_on_date
            } else {
                task.completed_at
                    .as_ref()
                    .is_some_and(|completed_at| &date_key_of_timestamp(completed_at) == today)
            };
            if finished
                && !settings.show_all_finished_tasks
                && !(completed_today && settings.show_tasks_finished_today)
            {
                continue;
            }
            items.push(AllDayItem {
                id: format!("deadline:{}", task.id),
                title: task.title.clone(),
                goal_id: task.goal_id,
                kind: AllDayKind::Deadline { task: task.clone() },
            });
        }
        for milestone in &app.ws.milestones {
            if milestone.due_date.as_ref() != Some(date_key)
                || milestone.completed_at.is_some()
                || archived_goal_ids.contains(&milestone.goal_id)
                || selected_goal.is_some_and(|goal_id| milestone.goal_id != goal_id)
            {
                continue;
            }
            items.push(AllDayItem {
                id: format!("milestone:{}", milestone.id),
                title: milestone.title.clone(),
                goal_id: Some(milestone.goal_id),
                kind: AllDayKind::Milestone {
                    milestone: milestone.clone(),
                },
            });
        }
        for entry in &app.ws.journal_entries {
            if !entry.show_on_calendar || &entry.date != date_key {
                continue;
            }
            let first_line = entry
                .body
                .lines()
                .find(|line| !line.trim().is_empty())
                .map(|line| line.trim().to_string())
                .unwrap_or_else(|| "Journal entry".to_string());
            let title = entry
                .title
                .as_deref()
                .map(str::trim)
                .filter(|title| !title.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| first_line.chars().take(60).collect());
            items.push(AllDayItem {
                id: format!("journal:{}", entry.id),
                title,
                goal_id: None,
                kind: AllDayKind::Journal {
                    entry: entry.clone(),
                },
            });
        }
        if !items.is_empty() {
            map.insert(date_key.clone(), items);
        }
    }
    map
}

pub fn compute_stack(
    app: &SfApp,
    dates: &[DateKey],
    archived_goal_ids: &HashSet<GoalId>,
) -> HashMap<DateKey, Vec<Task>> {
    let mut map: HashMap<DateKey, Vec<Task>> = HashMap::new();
    let today = &app.ws.today;
    let settings = &app.ws.calendar_settings;
    let selected_goal = app.ui.selected_goal_id;
    for date_key in dates {
        let scheduled_task_ids: HashSet<TaskId> = if settings.show_scheduled_tasks {
            sf_core::expand_blocks(&app.ws.blocks, date_key, &add_days(date_key, 60))
                .into_iter()
                .filter(|occurrence| !occurrence.block.is_all_day && occurrence.block.task_id.is_some())
                .filter_map(|occurrence| occurrence.block.task_id)
                .collect()
        } else {
            HashSet::new()
        };
        let mut items: Vec<Task> = app
            .ws
            .tasks
            .iter()
            .filter(|task| {
                if task.planned_for.as_ref() != Some(date_key) {
                    return false;
                }
                let completed_today = task.completed_at.is_some()
                    && if task.is_habit {
                        date_key == today && is_task_completed_on(task, today)
                    } else {
                        task.completed_at
                            .as_ref()
                            .is_some_and(|completed_at| &date_key_of_timestamp(completed_at) == today)
                    };
                let visible_completion = task.completed_at.is_none()
                    || (task.is_habit && !is_task_completed_on(task, today))
                    || settings.show_all_finished_tasks
                    || (completed_today && settings.show_tasks_finished_today);
                visible_completion
                    && !scheduled_task_ids.contains(&task.id)
                    && task.goal_id.is_none_or(|goal_id| !archived_goal_ids.contains(&goal_id))
                    && selected_goal.is_none_or(|goal_id| task.goal_id == Some(goal_id))
            })
            .cloned()
            .collect();
        items.sort_by_key(|task| task.planned_order.unwrap_or(0));
        if !items.is_empty() {
            map.insert(date_key.clone(), items);
        }
    }
    map
}

pub fn render_all_day_row(
    app: &mut SfApp,
    ui: &mut Ui,
    t: &Theme,
    dates: &[DateKey],
    view: CalendarViewKind,
    items_by_date: &HashMap<DateKey, Vec<AllDayItem>>,
) {
    let today = app.ws.today.clone();
    let collapsed = app.ui.all_day_collapsed;
    let row_height = if collapsed { 24.0 } else { ALL_DAY_ROW_HEIGHT };
    let width = ui.available_width();
    let (rect, _) = ui.allocate_exact_size(vec2(width, row_height), Sense::hover());
    ui.painter().rect_filled(rect, 0, t.card);
    let line_y = rect.bottom();
    ui.painter().line_segment(
        [pos2(rect.left(), line_y), pos2(rect.right(), line_y)],
        Stroke::new(1.0, t.border_soft),
    );
    let gutter = Rect::from_min_size(rect.min, vec2(TIME_COLUMN_WIDTH, row_height));
    let toggle_rect = Rect::from_center_size(gutter.center() - vec2(10.0, 0.0), vec2(20.0, 20.0));
    let label = if collapsed {
        "Expand all-day row"
    } else {
        "Collapse all-day row"
    };
    if icon_btn(
        ui,
        toggle_rect,
        "all-day-toggle",
        if collapsed { I::Down } else { I::Up },
        12.0,
        t,
        label,
    )
    .clicked()
    {
        app.ui.all_day_collapsed = !app.ui.all_day_collapsed;
    }
    let cols_left = rect.left() + TIME_COLUMN_WIDTH;
    let col_width = ((rect.width() - TIME_COLUMN_WIDTH) / dates.len() as f32).max(1.0);
    let mut pending_action: Option<AllDayAction> = None;
    for (index, date_key) in dates.iter().enumerate() {
        let cell = Rect::from_min_size(
            pos2(cols_left + index as f32 * col_width, rect.top()),
            vec2(col_width, row_height),
        );
        app.ui.hit_all_day.insert(date_key.clone(), cell);
        if view == CalendarViewKind::Week && date_key == &today {
            ui.painter().rect_filled(cell, 0, t.today);
        }
        if view == CalendarViewKind::Week && index + 1 < dates.len() {
            ui.painter().line_segment(
                [pos2(cell.right(), cell.top()), pos2(cell.right(), cell.bottom())],
                Stroke::new(1.0, t.border_soft),
            );
        }
        if app.ui.all_day_drop_target.as_ref() == Some(date_key) {
            ui.painter().rect_stroke(
                cell.shrink(1.0),
                4,
                Stroke::new(2.0, t.focus),
                StrokeKind::Inside,
            );
        }
        let cell_resp = ui.interact(
            cell,
            ui.id().with(("allday-cell", date_key)),
            Sense::click(),
        );
        if cell_resp.secondary_clicked() {
            if let Some(pos) = cell_resp.interact_pointer_pos() {
                app.ui.menu = Some(ContextMenuState {
                    pos,
                    target: ContextTarget::Slot {
                        date_key: date_key.clone(),
                        minutes: 0.0,
                        all_day: true,
                    },
                });
            }
        }
        let items = items_by_date.get(date_key).cloned().unwrap_or_default();
        let max_visible = if view == CalendarViewKind::Day { 4 } else { 2 };
        let visible_count = if collapsed { 0 } else { items.len().min(max_visible) };
        let mut x = cell.left() + 4.0;
        for item in items.iter().take(visible_count) {
            let chip_height = row_height - 4.0;
            let g = ui.painter().layout_no_wrap(
                item.title.clone(),
                font(11.0, W::M),
                t.fg,
            );
            let chip_width = (g.size().x + 28.0).min(cell.right() - x - 4.0).max(24.0);
            if chip_width < 24.0 || x + 24.0 > cell.right() {
                break;
            }
            let chip = Rect::from_min_size(pos2(x, cell.top() + 2.0), vec2(chip_width, chip_height));
            let colors = resolve_goal_colors(
                item.goal_id
                    .and_then(|goal_id| app.ws.goal(goal_id))
                    .map(|goal| goal.color.as_str()),
                t.dark,
            );
            match &item.kind {
                AllDayKind::Block { block, occurrence_date } => {
                    ui.painter().rect(
                        chip,
                        6,
                        colors.event_color,
                        Stroke::new(1.0, colors.line_color),
                        StrokeKind::Inside,
                    );
                    icon(ui.painter(), I::Cal, pos2(chip.left() + 8.0, chip.center().y), 9.0, colors.line_color);
                    put_cut(
                        ui.painter(),
                        pos2(chip.left() + 16.0, chip.center().y),
                        &item.title,
                        11.0,
                        W::M,
                        colors.text_color,
                        chip_width - 20.0,
                    );
                    let resp = ui.interact(
                        chip,
                        ui.id().with(("allday-block", item.id.clone())),
                        Sense::click_and_drag(),
                    );
                    app.ui.hit_all_day_blocks.push((block.id, occurrence_date.clone(), chip));
                    resp.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &item.title));
                    if resp.hovered() {
                        app.ui.hovered_block = Some((block.id, occurrence_date.clone()));
                    }
                    if resp.clicked() {
                        pending_action = Some(AllDayAction::SelectBlock(block.id, occurrence_date.clone()));
                    } else if resp.secondary_clicked() {
                        if let Some(pos) = resp.interact_pointer_pos() {
                            pending_action = Some(AllDayAction::Menu(ContextMenuState {
                                pos,
                                target: ContextTarget::Block {
                                    block_id: block.id,
                                    occurrence_date: occurrence_date.clone(),
                                },
                            }));
                        }
                    } else if resp.drag_started() {
                        let pointer = ui
                            .ctx()
                            .input(|i| i.pointer.interact_pos())
                            .unwrap_or(chip.center());
                        app.ui.drag = Some(ActiveDrag::AllDay(ActiveAllDayDrag {
                            block_id: block.id,
                            occurrence_date: occurrence_date.clone(),
                            pointer_start: pointer,
                            started: false,
                            modifier: DragModifier::None,
                            subtask_target_task_id: None,
                        }));
                    }
                }
                AllDayKind::Deadline { task } => {
                    let completed = if task.is_habit {
                        is_task_completed_on(task, date_key)
                    } else {
                        task.completed_at.is_some()
                    };
                    ui.painter().rect(
                        chip,
                        6,
                        t.card,
                        Stroke::new(1.0, t.border),
                        StrokeKind::Inside,
                    );
                    icon(ui.painter(), I::Flag, pos2(chip.left() + 8.0, chip.center().y), 9.0, colors.line_color);
                    let text_col = if completed { t.muted } else { t.muted };
                    put_cut(
                        ui.painter(),
                        pos2(chip.left() + 16.0, chip.center().y),
                        &item.title,
                        11.0,
                        W::R,
                        text_col,
                        chip_width - 20.0,
                    );
                    if completed {
                        ui.painter().line_segment(
                            [
                                pos2(chip.left() + 16.0, chip.center().y),
                                pos2(chip.right() - 4.0, chip.center().y),
                            ],
                            Stroke::new(1.0, t.muted),
                        );
                    }
                    let resp = ui.interact(
                        chip,
                        ui.id().with(("allday-deadline", item.id.clone())),
                        Sense::click(),
                    );
                    resp.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &item.title));
                    if resp.clicked() {
                        pending_action = Some(AllDayAction::ToggleTask(task.id, date_key.clone()));
                    } else if resp.secondary_clicked() {
                        if let Some(pos) = resp.interact_pointer_pos() {
                            pending_action = Some(AllDayAction::Menu(ContextMenuState {
                                pos,
                                target: ContextTarget::Deadline {
                                    task_id: task.id,
                                    date_key: date_key.clone(),
                                },
                            }));
                        }
                    }
                }
                AllDayKind::Milestone { milestone } => {
                    ui.painter().rect(
                        chip,
                        6,
                        colors.event_color,
                        Stroke::new(1.0, colors.line_color),
                        StrokeKind::Inside,
                    );
                    icon(ui.painter(), I::Target, pos2(chip.left() + 8.0, chip.center().y), 9.0, colors.line_color);
                    put_cut(
                        ui.painter(),
                        pos2(chip.left() + 16.0, chip.center().y),
                        &item.title,
                        11.0,
                        W::M,
                        colors.text_color,
                        chip_width - 20.0,
                    );
                    let resp = ui.interact(
                        chip,
                        ui.id().with(("allday-milestone", item.id.clone())),
                        Sense::click(),
                    );
                    resp.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &item.title));
                    if resp.clicked() {
                        pending_action = Some(AllDayAction::ToggleMilestone(milestone.id));
                    }
                }
                AllDayKind::Journal { entry } => {
                    ui.painter().rect(
                        chip,
                        6,
                        t.surface2,
                        Stroke::new(1.0, t.border),
                        StrokeKind::Inside,
                    );
                    icon(ui.painter(), I::Book, pos2(chip.left() + 8.0, chip.center().y), 9.0, t.muted);
                    put_cut(
                        ui.painter(),
                        pos2(chip.left() + 16.0, chip.center().y),
                        &item.title,
                        11.0,
                        W::M,
                        t.fg,
                        chip_width - 20.0,
                    );
                    let resp = ui.interact(
                        chip,
                        ui.id().with(("allday-journal", item.id.clone())),
                        Sense::click(),
                    );
                    resp.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &item.title));
                    if resp.clicked() {
                        pending_action = Some(AllDayAction::OpenJournal(entry.id.to_string()));
                    }
                }
            }
            x += chip_width + 4.0;
        }
        if !collapsed && items.len() > max_visible {
            let more = format!("+{}", items.len() - max_visible);
            put(
                ui.painter(),
                pos2((x + 2.0).min(cell.right() - 4.0), cell.center().y),
                Align2::LEFT_CENTER,
                &more,
                11.0,
                W::R,
                t.muted,
            );
        } else if collapsed && !items.is_empty() {
            put(
                ui.painter(),
                pos2(cell.left() + 6.0, cell.center().y),
                Align2::LEFT_CENTER,
                &items.len().to_string(),
                11.0,
                W::R,
                t.muted,
            );
        }
    }
    match pending_action {
        Some(AllDayAction::SelectBlock(id, date)) => app.ui.select_block(id, date),
        Some(AllDayAction::ToggleTask(task_id, date)) => {
            if let Some(task) = app.ws.task(task_id).cloned() {
                app.calendar_toggle_task_complete(&task, &date);
            }
        }
        Some(AllDayAction::ToggleMilestone(id)) => app.ws.toggle_milestone(id),
        Some(AllDayAction::OpenJournal(id)) => {
            let preview = app
                .ws
                .journal_entries
                .iter()
                .find(|entry| entry.id.to_string() == id)
                .map(|entry| entry.body.lines().next().unwrap_or("").to_string())
                .unwrap_or_default();
            app.ui.route = crate::state::Route::Journal;
            app.ui.toast(format!("Journal entry {preview} lands in a later Rust slice."));
        }
        Some(AllDayAction::Menu(menu)) => app.ui.menu = Some(menu),
        None => {}
    }
}

enum AllDayAction {
    SelectBlock(sf_core::BlockId, DateKey),
    ToggleTask(TaskId, DateKey),
    ToggleMilestone(sf_core::MilestoneId),
    OpenJournal(String),
    Menu(ContextMenuState),
}

pub fn render_stack_row(
    app: &mut SfApp,
    ui: &mut Ui,
    t: &Theme,
    dates: &[DateKey],
    view: CalendarViewKind,
    tasks_by_date: &HashMap<DateKey, Vec<Task>>,
) {
    let has_tasks = dates
        .iter()
        .any(|date_key| tasks_by_date.get(date_key).is_some_and(|tasks| !tasks.is_empty()));
    if !has_tasks {
        return;
    }
    let today = app.ws.today.clone();
    let collapsed = app.ui.stack_row_collapsed;
    let row_height = 32.0;
    let width = ui.available_width();
    let (rect, _) = ui.allocate_exact_size(vec2(width, row_height), Sense::hover());
    ui.painter().rect_filled(rect, 0, t.card);
    ui.painter().line_segment(
        [pos2(rect.left(), rect.bottom()), pos2(rect.right(), rect.bottom())],
        Stroke::new(1.0, t.border_soft),
    );
    let gutter = Rect::from_min_size(rect.min, vec2(TIME_COLUMN_WIDTH, row_height));
    let toggle_rect = Rect::from_center_size(gutter.center() - vec2(10.0, 0.0), vec2(20.0, 20.0));
    let label = if collapsed {
        "Expand Stack row"
    } else {
        "Collapse Stack row"
    };
    if icon_btn(
        ui,
        toggle_rect,
        "stack-row-toggle",
        if collapsed { I::Down } else { I::Up },
        12.0,
        t,
        label,
    )
    .clicked()
    {
        app.ui.stack_row_collapsed = !app.ui.stack_row_collapsed;
    }
    let cols_left = rect.left() + TIME_COLUMN_WIDTH;
    let col_width = ((rect.width() - TIME_COLUMN_WIDTH) / dates.len() as f32).max(1.0);
    let mut actions: Vec<StackAction> = Vec::new();
    for (index, date_key) in dates.iter().enumerate() {
        let cell = Rect::from_min_size(
            pos2(cols_left + index as f32 * col_width, rect.top()),
            vec2(col_width, row_height),
        );
        if view == CalendarViewKind::Week && date_key == &today {
            ui.painter().rect_filled(cell, 0, t.today);
        }
        if view == CalendarViewKind::Week && index + 1 < dates.len() {
            ui.painter().line_segment(
                [pos2(cell.right(), cell.top()), pos2(cell.right(), cell.bottom())],
                Stroke::new(1.0, t.border_soft),
            );
        }
        let tasks = tasks_by_date.get(date_key).cloned().unwrap_or_default();
        let max_visible = if view == CalendarViewKind::Day { 6 } else { 2 };
        let visible_count = if collapsed { 0 } else { tasks.len().min(max_visible) };
        let mut x = cell.left() + 4.0;
        for task in tasks.iter().take(visible_count) {
            let completed = if task.is_habit {
                is_task_completed_on(task, date_key)
            } else {
                task.completed_at.is_some()
            };
            let colors = resolve_goal_colors(
                task.goal_id
                    .and_then(|goal_id| app.ws.goal(goal_id))
                    .map(|goal| goal.color.as_str()),
                t.dark,
            );
            let estimate = format_estimate(task.estimated_minutes);
            let g = ui.painter().layout_no_wrap(task.title.clone(), font(11.0, W::M), t.fg);
            let est_width = estimate
                .as_ref()
                .map(|text| {
                    ui.painter()
                        .layout_no_wrap(text.clone(), font(10.0, W::R), t.muted)
                        .size()
                        .x
                        + 4.0
                })
                .unwrap_or(0.0);
            let chip_width = (g.size().x + 28.0 + est_width)
                .min(cell.right() - x - 4.0)
                .max(24.0);
            if chip_width < 24.0 || x + 24.0 > cell.right() {
                break;
            }
            let chip = Rect::from_min_size(pos2(x, cell.top() + 4.0), vec2(chip_width, 24.0));
            ui.painter().rect(
                chip,
                6,
                t.card,
                Stroke::new(1.0, t.border),
                StrokeKind::Inside,
            );
            ui.painter().circle_filled(
                pos2(chip.left() + 8.0, chip.center().y),
                3.0,
                colors.line_color,
            );
            put_cut(
                ui.painter(),
                pos2(chip.left() + 15.0, chip.center().y),
                &task.title,
                11.0,
                W::M,
                if completed { t.muted } else { t.fg },
                chip_width - 22.0 - est_width,
            );
            if let Some(estimate) = estimate {
                put(
                    ui.painter(),
                    pos2(chip.right() - 5.0, chip.center().y),
                    Align2::RIGHT_CENTER,
                    &estimate,
                    10.0,
                    W::R,
                    t.muted,
                );
            }
            let resp = ui.interact(
                chip,
                ui.id().with(("stack-chip", task.id)),
                Sense::click(),
            );
            resp.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, format!("{} — Stack", task.title)));
            if resp.hovered() {
                app.ui.hovered_stack_task_id = Some(task.id);
            }
            app.ui.hit_stack.push((task.id, chip));
            if resp.clicked() {
                actions.push(StackAction::Select(task.id));
            } else if resp.secondary_clicked() {
                if let Some(pos) = resp.interact_pointer_pos() {
                    actions.push(StackAction::Menu(ContextMenuState {
                        pos,
                        target: ContextTarget::Stack { task_id: task.id },
                    }));
                }
            }
            x += chip_width + 4.0;
        }
        if !collapsed && tasks.len() > max_visible {
            put(
                ui.painter(),
                pos2((x + 2.0).min(cell.right() - 4.0), cell.center().y),
                Align2::LEFT_CENTER,
                &format!("+{}", tasks.len() - max_visible),
                11.0,
                W::R,
                t.muted,
            );
        } else if collapsed && !tasks.is_empty() {
            put(
                ui.painter(),
                pos2(cell.left() + 6.0, cell.center().y),
                Align2::LEFT_CENTER,
                &tasks.len().to_string(),
                11.0,
                W::R,
                t.muted,
            );
        }
    }
    for action in actions {
        match action {
            StackAction::Select(task_id) => {
                app.ui.selected_task_id = Some(task_id);
                app.ui.route = crate::state::Route::Tasks;
            }
            StackAction::Menu(menu) => app.ui.menu = Some(menu),
        }
    }
}

enum StackAction {
    Select(TaskId),
    Menu(ContextMenuState),
}

fn sleep_segments(wake_up_minutes: u32, wind_down_minutes: u32) -> Vec<(f32, f32)> {
    let wake = wake_up_minutes as f32 / 60.0;
    let wind_down = wind_down_minutes as f32 / 60.0;
    if wind_down < wake {
        return vec![(wind_down, wake)];
    }
    let mut segments = Vec::new();
    if wake > 0.0 {
        segments.push((0.0, wake));
    }
    if wind_down < 24.0 {
        segments.push((wind_down, 24.0));
    }
    segments
}

pub fn render_time_grid(
    app: &mut SfApp,
    ui: &mut Ui,
    t: &Theme,
    dates: &[DateKey],
    view: CalendarViewKind,
    blocks_by_date: &HashMap<DateKey, Vec<DayBlockItem>>,
) {
    let today = app.ws.today.clone();
    let hour_height = app.ws.calendar_settings.hour_height as f32;
    let clock24 = app.ws.calendar_settings.time_format == sf_core::TimeFormat::TwentyFourHour;
    let total_height = 24.0 * hour_height;
    let header_height = 48.0;

    if view != CalendarViewKind::Day {
        let width = ui.available_width();
        let (rect, _) = ui.allocate_exact_size(vec2(width, header_height), Sense::hover());
        ui.painter().rect_filled(rect, 0, t.card);
        ui.painter().line_segment(
            [pos2(rect.left(), rect.bottom()), pos2(rect.right(), rect.bottom())],
            Stroke::new(1.0, t.border),
        );
        let cols_left = rect.left() + TIME_COLUMN_WIDTH;
        let col_width = ((rect.width() - TIME_COLUMN_WIDTH) / dates.len() as f32).max(1.0);
        for (index, date_key) in dates.iter().enumerate() {
            let center_x = cols_left + (index as f32 + 0.5) * col_width;
            let weekday = weekday_of(date_key);
            let short = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][weekday as usize];
            put(
                ui.painter(),
                pos2(center_x - 14.0, rect.center().y),
                Align2::RIGHT_CENTER,
                short,
                12.0,
                W::R,
                t.muted,
            );
            let is_today = date_key == &today;
            let circle = Rect::from_center_size(pos2(center_x + 4.0, rect.center().y), vec2(24.0, 24.0));
            if is_today {
                ui.painter().circle_filled(circle.center(), 12.0, t.red);
            }
            put(
                ui.painter(),
                circle.center(),
                Align2::CENTER_CENTER,
                &day_number(date_key).to_string(),
                12.0,
                if is_today { W::S } else { W::M },
                if is_today { Color32::WHITE } else { t.fg },
            );
        }
    }

    let scroll_height = (ui.available_height() - 40.0).max(120.0);
    let scroll_id = Id::new("time-grid-scroll");
    let initial_scroll = ui
        .data(|d| d.get_temp::<bool>(scroll_id.with("init")))
        .unwrap_or(false);
    let mut scroll_area = ScrollArea::vertical()
        .id_salt("time-grid-scroll")
        .auto_shrink([false, false])
        .max_height(scroll_height);
    if !initial_scroll {
        scroll_area = scroll_area.vertical_scroll_offset(8.0 * hour_height);
        ui.data_mut(|d| d.insert_temp(scroll_id.with("init"), true));
    }
    scroll_area.show(ui, |ui| {
        let width = ui.available_width();
        let (canvas, _) = ui.allocate_exact_size(vec2(width, total_height), Sense::hover());
        let origin = canvas.min;
        app.ui.grid_clip = Some(ui.clip_rect());
        app.ui.hovered_slot = None;
        let painter = ui.painter().clone();
        let grid_left = origin.x + TIME_COLUMN_WIDTH;
        let grid_width = (width - TIME_COLUMN_WIDTH).max(1.0);
        let col_width = (grid_width / dates.len() as f32).max(1.0);

        painter.rect_filled(
            Rect::from_min_size(origin, vec2(TIME_COLUMN_WIDTH, total_height)),
            0,
            t.card,
        );
        for hour in 0..24 {
            if hour > 0 {
                let y = origin.y + hour as f32 * hour_height;
                put(
                    &painter,
                    pos2(origin.x + TIME_COLUMN_WIDTH - 8.0, y - 8.0),
                    Align2::RIGHT_CENTER,
                    &format_hour_label(hour, clock24),
                    11.0,
                    W::R,
                    t.muted,
                );
            }
        }
        for hour in 1..24 {
            let y = origin.y + hour as f32 * hour_height;
            painter.line_segment(
                [pos2(grid_left, y), pos2(origin.x + width, y)],
                Stroke::new(1.0, t.border_soft),
            );
        }
        let bottom_y = origin.y + total_height - 1.0;
        painter.line_segment(
            [pos2(grid_left, bottom_y), pos2(origin.x + width, bottom_y)],
            Stroke::new(1.0, t.border_soft),
        );
        let settings = &app.ws.calendar_settings;
        for (start, end) in sleep_segments(settings.sleep_wake_up_minutes, settings.sleep_wind_down_minutes) {
            let rect = Rect::from_min_max(
                pos2(grid_left, origin.y + start * hour_height),
                pos2(origin.x + width, origin.y + end * hour_height),
            );
            painter.rect_filled(rect, 0, t.sleep);
        }
        for (index, date_key) in dates.iter().enumerate() {
            let x = grid_left + index as f32 * col_width;
            let column = Rect::from_min_size(pos2(x, origin.y), vec2(col_width, total_height));
            app.ui.hit_columns.insert(date_key.clone(), column);
            if view != CalendarViewKind::Day && date_key == &today {
                painter.rect_filled(column, 0, t.today);
            }
            if view != CalendarViewKind::Day && index + 1 < dates.len() {
                painter.line_segment(
                    [pos2(column.right(), column.top()), pos2(column.right(), column.bottom())],
                    Stroke::new(1.0, t.border_soft),
                );
            }
        }

        if !dates.contains(&today) {
            // no now line
        } else {
            let now = app.ws.now().to_datetime().with_timezone(&chrono::Local);
            use chrono::Timelike;
            let seconds_until_next_minute = 60u64.saturating_sub(now.second() as u64).max(1);
            ui.ctx()
                .request_repaint_after(std::time::Duration::from_secs(seconds_until_next_minute));
            let now_minutes = (now.hour() * 60 + now.minute()) as f32;
            let now_top = origin.y + (now_minutes / 60.0) * hour_height;
            let line_left = origin.x + TIME_COLUMN_WIDTH;
            painter.line_segment(
                [pos2(line_left, now_top), pos2(origin.x + width, now_top)],
                Stroke::new(2.0, t.red),
            );
            painter.circle_filled(pos2(line_left, now_top), 4.0, t.red);
            let badge = Rect::from_center_size(
                pos2(origin.x + TIME_COLUMN_WIDTH - 26.0, now_top),
                vec2(44.0, 16.0),
            );
            painter.rect_filled(badge, 8, t.red);
            put(
                &painter,
                badge.center(),
                Align2::CENTER_CENTER,
                &format_time(now_minutes as f64, clock24),
                10.0,
                W::S,
                Color32::WHITE,
            );
        }

        // Column interactions
        let mut slot_menu: Option<ContextMenuState> = None;
        let mut create_at: Option<(DateKey, f64)> = None;
        let mut clear_selection = false;
        let pointer_pos = ui.ctx().input(|i| i.pointer.hover_pos());
        let visible_clip = ui.clip_rect();
        for (index, date_key) in dates.iter().enumerate() {
            let x = grid_left + index as f32 * col_width;
            let column = Rect::from_min_size(pos2(x, origin.y), vec2(col_width, total_height));
            let resp = ui.interact(column, ui.id().with(("day-col", date_key)), Sense::click());
            if let Some(pointer) = pointer_pos {
                if column.intersect(visible_clip).contains(pointer) {
                    let raw = ((pointer.y - column.top()) / hour_height) * 60.0;
                    let snapped = (raw / 15.0).round() * 15.0;
                    let clamped = snapped.clamp(0.0, 1440.0);
                    app.ui.hovered_slot = Some((date_key.clone(), clamped as f64));
                }
            }
            if resp.clicked() {
                clear_selection = true;
                ui.memory_mut(|m| m.stop_text_input());
            }
            if resp.double_clicked() {
                if let Some(pointer) = resp.interact_pointer_pos() {
                    let hours = clamp((pointer.y - column.top()) / hour_height, 0.0, 24.0);
                    let mut start_hours = (hours / SNAP_HOURS).floor() * SNAP_HOURS;
                    if start_hours > 24.0 - MIN_DURATION_HOURS {
                        start_hours = 24.0 - MIN_DURATION_HOURS;
                    }
                    create_at = Some((date_key.clone(), (start_hours * 60.0).round() as f64));
                }
            }
            if resp.secondary_clicked() {
                if let Some(pointer) = resp.interact_pointer_pos() {
                    let raw = ((pointer.y - column.top()) / hour_height) * 60.0;
                    let snapped = (raw / 15.0).round() * 15.0;
                    let clamped = snapped.clamp(0.0, 1440.0);
                    slot_menu = Some(ContextMenuState {
                        pos: pointer,
                        target: ContextTarget::Slot {
                            date_key: date_key.clone(),
                            minutes: clamped as f64,
                            all_day: false,
                        },
                    });
                }
            }
        }

        // Blocks
        let mut start_drag: Option<ActiveTimedDrag> = None;
        let mut block_menu: Option<ContextMenuState> = None;
        let mut select_block: Option<(sf_core::BlockId, DateKey)> = None;
        let mut toggle_complete: Option<(Block, DateKey)> = None;
        let mut hovered_block: Option<(sf_core::BlockId, DateKey)> = None;
        for (day_index, date_key) in dates.iter().enumerate() {
            let items = blocks_by_date.get(date_key).cloned().unwrap_or_default();
            for item in items {
                let occurrence = item.occurrence.clone();
                let block = occurrence.block.clone();
                let is_protected = block.block_type == BlockType::Protected;
                let mut start_hours = item.start_hours;
                let mut end_hours = item.end_hours;
                let mut render_day_index = day_index;
                let dragging = app.ui.drag_preview.as_ref().is_some_and(|preview| {
                    preview.block_id == block.id && preview.occurrence_date == occurrence.date_key
                });
                if let Some(preview) = app.ui.drag_preview.as_ref() {
                    if dragging {
                        start_hours = preview.start;
                        end_hours = preview.end;
                        render_day_index = preview.day_index;
                    }
                }
                let col_x = grid_left + render_day_index as f32 * col_width;
                let duration = (end_hours - start_hours).max(0.25);
                let raw_height = duration * hour_height;
                let colors = resolve_goal_colors(
                    block
                        .goal_id
                        .and_then(|goal_id| app.ws.goal(goal_id))
                        .map(|goal| goal.color.as_str()),
                    t.dark,
                );
                let selected = app.ui.selected_block_id == Some(block.id)
                    && app.ui.selected_occurrence_date.as_ref().map_or(true, |date| date == &occurrence.date_key);
                let (rect, compact) = if is_protected {
                    let rect = Rect::from_min_size(
                        pos2(col_x, origin.y + start_hours * hour_height),
                        vec2(col_width, raw_height),
                    );
                    (rect, raw_height < 28.0)
                } else {
                    let height = (raw_height - 4.0).max(12.0);
                    let left = col_x + (item.slot.left / 100.0) * col_width + 2.0;
                    let width = ((item.slot.width / 100.0) * col_width - 4.0).max(8.0);
                    let rect = Rect::from_min_size(
                        pos2(left, origin.y + start_hours * hour_height + 2.0),
                        vec2(width, height),
                    );
                    (rect, height < 28.0)
                };
                let label = format!(
                    "{}, {}",
                    block.title,
                    format_time_range(start_hours as f64 * 60.0, end_hours as f64 * 60.0, clock24)
                );
                if is_protected {
                    let fill = crate::theme::alpha(colors.line_color, 0.08);
                    painter.rect(
                        rect,
                        6,
                        fill,
                        Stroke::new(1.0, colors.line_color),
                        StrokeKind::Inside,
                    );
                } else {
                    painter.rect(
                        rect,
                        6,
                        if selected { colors.event_selected_color } else { colors.event_color },
                        Stroke::new(
                            1.0,
                            if selected { colors.event_selected_color } else { colors.line_color },
                        ),
                        StrokeKind::Inside,
                    );
                }
                let text_color = if selected && !is_protected {
                    Color32::WHITE
                } else {
                    colors.text_color
                };
                if compact {
                    let g = cut(&painter, &block.title, font(10.0, W::M), text_color, rect.width() - 12.0, 1);
                    painter.galley(pos2(rect.left() + 6.0, rect.center().y - g.size().y / 2.0), g, text_color);
                } else if raw_height >= 55.0 {
                    let g = cut(
                        &painter,
                        &block.title,
                        font(12.0, W::M),
                        text_color,
                        rect.width() - 20.0,
                        2,
                    );
                    painter.galley(pos2(rect.left() + 8.0, rect.top() + 7.0), g.clone(), text_color);
                    put_cut(
                        &painter,
                        pos2(rect.left() + 8.0, rect.top() + 10.0 + g.size().y),
                        &format_time_range(
                            start_hours as f64 * 60.0,
                            end_hours as f64 * 60.0,
                            clock24,
                        ),
                        10.0,
                        W::R,
                        crate::theme::alpha(text_color, 0.7),
                        rect.width() - 16.0,
                    );
                } else {
                    let g = cut(
                        &painter,
                        &block.title,
                        font(12.0, W::M),
                        text_color,
                        rect.width() - 16.0,
                        1,
                    );
                    painter.galley(pos2(rect.left() + 8.0, rect.center().y - g.size().y / 2.0), g, text_color);
                }
                if block.is_completed && !is_protected {
                    painter.line_segment(
                        [
                            pos2(rect.left() + 8.0, rect.top() + 14.0),
                            pos2((rect.right() - 8.0).max(rect.left() + 8.0), rect.top() + 14.0),
                        ],
                        Stroke::new(1.0, text_color),
                    );
                }
                let body = ui.interact(
                    rect,
                    ui.id().with(("block-body", block.id, occurrence.date_key.clone())),
                    Sense::click_and_drag(),
                );
                body.widget_info(|| {
                    WidgetInfo {
                        selected: Some(selected),
                        ..WidgetInfo::labeled(WidgetType::Button, true, &label)
                    }
                });
                if body.hovered() {
                    hovered_block = Some((block.id, occurrence.date_key.clone()));
                }
                if body.clicked() {
                    select_block = Some((block.id, occurrence.date_key.clone()));
                    ui.memory_mut(|m| m.stop_text_input());
                }
                if body.secondary_clicked() {
                    if let Some(pos) = body.interact_pointer_pos() {
                        block_menu = Some(ContextMenuState {
                            pos,
                            target: ContextTarget::Block {
                                block_id: block.id,
                                occurrence_date: occurrence.date_key.clone(),
                            },
                        });
                    }
                }
                if body.drag_started() {
                    let pointer = ui.ctx().input(|i| i.pointer.interact_pos()).unwrap_or(rect.center());
                    start_drag = Some(ActiveTimedDrag {
                        block_id: block.id,
                        occurrence_date: occurrence.date_key.clone(),
                        mode: TimedDragMode::Move,
                        original_start: start_hours,
                        original_end: end_hours,
                        original_day_index: render_day_index,
                        day_index: render_day_index,
                        start: start_hours,
                        end: end_hours,
                        pointer_start: pointer,
                        started: true,
                        column_width: col_width,
                        modifier: DragModifier::None,
                        subtask_target_task_id: None,
                        all_day_target_date: None,
                    });
                }
                let is_task = is_task_block(&block);
                let show_complete = is_task && !compact && raw_height >= 28.0;
                if show_complete {
                    let complete_rect = Rect::from_min_size(
                        pos2(rect.right() - 22.0, rect.bottom() - 22.0),
                        vec2(20.0, 20.0),
                    );
                    let circle = Rect::from_center_size(complete_rect.center(), vec2(14.0, 14.0));
                    painter.circle_stroke(circle.center(), 7.0, Stroke::new(1.0, text_color));
                    if block.is_completed {
                        painter.circle_filled(circle.center(), 7.0, text_color);
                        icon(&painter, I::Check, circle.center(), 9.0, colors.event_color);
                    }
                    let complete_resp = ui.interact(
                        complete_rect,
                        ui.id().with(("block-complete", block.id, occurrence.date_key.clone())),
                        Sense::click(),
                    );
                    complete_resp.widget_info(|| {
                        WidgetInfo::labeled(
                            WidgetType::Button,
                            true,
                            if block.is_completed {
                                format!("Reopen {}", block.title)
                            } else {
                                format!("Complete {}", block.title)
                            },
                        )
                    });
                    let complete_resp = complete_resp.on_hover_cursor(CursorIcon::PointingHand);
                    if complete_resp.clicked() {
                        toggle_complete = Some((block.clone(), occurrence.date_key.clone()));
                    }
                    if complete_resp.secondary_clicked() {
                        if let Some(pos) = complete_resp.interact_pointer_pos() {
                            block_menu = Some(ContextMenuState {
                                pos,
                                target: ContextTarget::Block {
                                    block_id: block.id,
                                    occurrence_date: occurrence.date_key.clone(),
                                },
                            });
                        }
                    }
                }

                // Resize handles
                if !is_protected && !compact {
                    let handle_height = 6.0;
                    let top_rect = Rect::from_min_size(rect.min, vec2(rect.width(), handle_height));
                    let bottom_rect =
                        Rect::from_min_size(pos2(rect.left(), rect.bottom() - handle_height), vec2(rect.width(), handle_height));
                    for (mode, handle_rect) in [(TimedDragMode::ResizeStart, top_rect), (TimedDragMode::ResizeEnd, bottom_rect)] {
                        let handle = ui.interact(
                            handle_rect,
                            ui.id().with(("block-handle", block.id, occurrence.date_key.clone(), mode == TimedDragMode::ResizeStart)),
                            Sense::click_and_drag(),
                        );
                        if handle.secondary_clicked() {
                            if let Some(pos) = handle.interact_pointer_pos() {
                                block_menu = Some(ContextMenuState {
                                    pos,
                                    target: ContextTarget::Block {
                                        block_id: block.id,
                                        occurrence_date: occurrence.date_key.clone(),
                                    },
                                });
                            }
                        }
                        if handle.drag_started() {
                            let pointer = ui.ctx().input(|i| i.pointer.interact_pos()).unwrap_or(rect.center());
                            start_drag = Some(ActiveTimedDrag {
                                block_id: block.id,
                                occurrence_date: occurrence.date_key.clone(),
                                mode,
                                original_start: start_hours,
                                original_end: end_hours,
                                original_day_index: render_day_index,
                                day_index: render_day_index,
                                start: start_hours,
                                end: end_hours,
                                pointer_start: pointer,
                                started: true,
                                column_width: col_width,
                                modifier: DragModifier::None,
                                subtask_target_task_id: None,
                                all_day_target_date: None,
                            });
                        }
                    }
                }

                app.ui
                    .hit_blocks
                    .push((block.id, occurrence.date_key.clone(), rect.intersect(visible_clip)));
            }
        }
        if pointer_pos.is_none() {
            app.ui.hovered_slot = None;
        }
        if hovered_block.is_some() {
            app.ui.hovered_block = hovered_block;
        }
        if clear_selection {
            app.ui.clear_selection();
        }
        if let Some(menu) = slot_menu {
            app.ui.menu = Some(menu);
        }
        if let Some(menu) = block_menu {
            app.ui.menu = Some(menu);
        }
        if let Some((date_key, minutes)) = create_at {
            app.calendar_create_block_at(&date_key, minutes, false);
        }
        if let Some((block_id, date_key)) = select_block {
            app.ui.select_block(block_id, date_key);
        }
        if let Some((block, date_key)) = toggle_complete {
            app.calendar_toggle_block_complete(&block, &date_key);
        }
        if let Some(drag) = start_drag {
            app.ui.drag = Some(ActiveDrag::Timed(drag));
        }
    });
}

pub fn process_drag(app: &mut SfApp, dates: &[DateKey]) {
    let Some(drag) = app.ui.drag.clone() else {
        return;
    };
    match drag {
        ActiveDrag::Timed(state) => process_timed_drag(app, dates, state),
        ActiveDrag::AllDay(state) => process_all_day_drag(app, dates, state),
    }
}

fn pointer_position(ctx: &Context) -> Option<Pos2> {
    ctx.input(|i| i.pointer.interact_pos())
}

fn process_timed_drag(app: &mut SfApp, dates: &[DateKey], mut state: ActiveTimedDrag) {
    let Some(pointer) = pointer_position(app.last_ctx()) else {
        return;
    };
    let modifiers = app.last_ctx().input(|i| i.modifiers);
    let down = app.last_ctx().input(|i| i.pointer.primary_down());
    let dx = pointer.x - state.pointer_start.x;
    let dy = pointer.y - state.pointer_start.y;
    if !state.started && (dx * dx + dy * dy).sqrt() >= DRAG_THRESHOLD_PX {
        state.started = true;
    }
    if !state.started {
        app.ui.drag = Some(ActiveDrag::Timed(state));
        return;
    }
    let hour_height = app.ws.calendar_settings.hour_height as f32;
    state.modifier = if modifiers.alt {
        DragModifier::Duplicate
    } else if modifiers.command {
        DragModifier::Subtask
    } else {
        DragModifier::None
    };
    state.all_day_target_date = None;
    state.subtask_target_task_id = None;
    if state.modifier == DragModifier::Subtask {
        if let Some((task_id, _)) = app.ui.hit_stack.iter().find(|(_, rect)| rect.contains(pointer)) {
            state.subtask_target_task_id = Some(*task_id);
        } else if let Some((block_id, _, _)) = app
            .ui
            .hit_blocks
            .iter()
            .find(|(block_id, _, rect)| rect.contains(pointer) && *block_id != state.block_id)
        {
            state.subtask_target_task_id = app
                .ws
                .block(*block_id)
                .and_then(|block| block.task_id);
        }
    }
    if state.mode == TimedDragMode::Move && state.modifier != DragModifier::Subtask {
        if let Some((date_key, _)) = app.ui.hit_all_day.iter().find(|(_, rect)| rect.contains(pointer)) {
            state.all_day_target_date = Some(date_key.clone());
        }
    }
    if state.all_day_target_date.is_none() {
        let delta_hours = snap_hours(dy / hour_height);
        match state.mode {
            TimedDragMode::Move => {
                let duration = state.original_end - state.original_start;
                let next_start = clamp(state.original_start + delta_hours, 0.0, 24.0 - duration);
                let next_day = clamp(
                    state.original_day_index as f32
                        + (dx / state.column_width.max(1.0)).round(),
                    0.0,
                    dates.len().saturating_sub(1) as f32,
                ) as usize;
                state.start = next_start;
                state.end = next_start + duration;
                state.day_index = next_day;
            }
            TimedDragMode::ResizeStart => {
                state.start = clamp(
                    state.original_start + delta_hours,
                    0.0,
                    state.original_end - MIN_DURATION_HOURS,
                );
                state.end = state.original_end;
            }
            TimedDragMode::ResizeEnd => {
                state.start = state.original_start;
                state.end = clamp(
                    state.original_end + delta_hours,
                    state.original_start + MIN_DURATION_HOURS,
                    24.0,
                );
            }
        }
    }
    app.ui.all_day_drop_target = state.all_day_target_date.clone();
    app.ui.drag_preview = Some(DragPreview {
        block_id: state.block_id,
        occurrence_date: state.occurrence_date.clone(),
        day_index: state.day_index,
        start: state.start,
        end: state.end,
        modifier: state.modifier,
    });
    if down {
        app.ui.drag = Some(ActiveDrag::Timed(state));
        return;
    }
    // released
    app.ui.drag = None;
    app.ui.drag_preview = None;
    app.ui.all_day_drop_target = None;
    if !state.started {
        return;
    }
    let Some(block) = app.ws.block(state.block_id).cloned() else {
        return;
    };
    let options = DragCommit {
        duplicate: state.modifier == DragModifier::Duplicate,
        subtask_target_task_id: if state.modifier == DragModifier::Subtask {
            state.subtask_target_task_id
        } else {
            None
        },
    };
    if let Some(target_date) = state.all_day_target_date.clone() {
        app.calendar_commit_all_day(&block, &state.occurrence_date, &target_date, options);
        return;
    }
    if let Some(target_task) = options.subtask_target_task_id {
        app.ws.add_block_as_subtask(&block, &state.occurrence_date, target_task);
        return;
    }
    let target_date = dates.get(state.day_index).cloned().unwrap_or_else(|| state.occurrence_date.clone());
    let target = BlockMoveTarget {
        date_key: target_date.clone(),
        start_minutes: (state.start * 60.0).round() as f64,
        end_minutes: (state.end * 60.0).round() as f64,
    };
    if options.duplicate {
        let copy = app.ws.duplicate_block_at(&block, &target);
        app.ui.select_block(copy.id, target_date);
        return;
    }
    if state.start == state.original_start
        && state.end == state.original_end
        && target_date == state.occurrence_date
    {
        return;
    }
    let contained = block.block_type == BlockType::Protected
        && app.ws.calendar_settings.protected_time_moves_blocks;
    app.request_scope_or_run(
        ScopeMode::Move,
        &block,
        &state.occurrence_date,
        PendingScope::Move { target, contained },
    );
}

#[derive(Clone, Copy, Debug, Default)]
pub struct DragCommit {
    pub duplicate: bool,
    pub subtask_target_task_id: Option<TaskId>,
}

fn process_all_day_drag(app: &mut SfApp, _dates: &[DateKey], mut state: ActiveAllDayDrag) {
    let Some(pointer) = pointer_position(app.last_ctx()) else {
        return;
    };
    let modifiers = app.last_ctx().input(|i| i.modifiers);
    let down = app.last_ctx().input(|i| i.pointer.primary_down());
    let dx = pointer.x - state.pointer_start.x;
    let dy = pointer.y - state.pointer_start.y;
    if !state.started && (dx * dx + dy * dy).sqrt() >= DRAG_THRESHOLD_PX {
        state.started = true;
    }
    if !state.started {
        app.ui.drag = Some(ActiveDrag::AllDay(state));
        return;
    }
    state.modifier = if modifiers.alt {
        DragModifier::Duplicate
    } else if modifiers.command {
        DragModifier::Subtask
    } else {
        DragModifier::None
    };
    state.subtask_target_task_id = None;
    if state.modifier == DragModifier::Subtask {
        if let Some((task_id, _)) = app.ui.hit_stack.iter().find(|(_, rect)| rect.contains(pointer)) {
            state.subtask_target_task_id = Some(*task_id);
        } else if let Some((block_id, _, _)) = app
            .ui
            .hit_blocks
            .iter()
            .find(|(block_id, _, rect)| rect.contains(pointer) && *block_id != state.block_id)
        {
            state.subtask_target_task_id = app.ws.block(*block_id).and_then(|block| block.task_id);
        }
    }
    app.ui.all_day_drop_target = app
        .ui
        .hit_all_day
        .iter()
        .find(|(_, rect)| rect.contains(pointer))
        .map(|(date, _)| date.clone());
    if down {
        app.ui.drag = Some(ActiveDrag::AllDay(state));
        return;
    }
    app.ui.drag = None;
    app.ui.all_day_drop_target = None;
    if !state.started {
        return;
    }
    let Some(block) = app.ws.block(state.block_id).cloned() else {
        return;
    };
    let options = DragCommit {
        duplicate: state.modifier == DragModifier::Duplicate,
        subtask_target_task_id: if state.modifier == DragModifier::Subtask {
            state.subtask_target_task_id
        } else {
            None
        },
    };
    if let Some(target_task) = options.subtask_target_task_id {
        app.calendar_commit_all_day(&block, &state.occurrence_date, &state.occurrence_date, options);
        let _ = target_task;
        return;
    }
    let timed_target = if app.ui.grid_clip.is_some_and(|clip| clip.contains(pointer)) {
        app.ui
            .hit_columns
            .iter()
            .find(|(_, rect)| rect.contains(pointer))
            .map(|(date, rect)| (date.clone(), *rect))
    } else {
        None
    };
    if let Some((target_date, column)) = timed_target {
        let hour_height = app.ws.calendar_settings.hour_height as f32;
        let raw = ((pointer.y - column.top()) / hour_height) * 60.0;
        let minutes = (raw / 15.0).floor() * 15.0;
        let minutes = clamp(minutes, 0.0, 1380.0);
        app.calendar_commit_from_all_day(&block, &state.occurrence_date, &target_date, minutes as f64, 60.0, options);
        return;
    }
    if let Some(target_date) = app
        .ui
        .hit_all_day
        .iter()
        .find(|(_, rect)| rect.contains(pointer))
        .map(|(date, _)| date.clone())
    {
        if target_date != state.occurrence_date || options.duplicate {
            app.calendar_commit_all_day(&block, &state.occurrence_date, &target_date, options);
        }
    }
}

