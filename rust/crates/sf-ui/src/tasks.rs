//! Tasks page: Stack, goal groups with milestones and task rows, bulk actions,
//! and the task detail panel.

use eframe::egui::*;
use sf_core::{
    can_complete_task, describe_recurrence, goal_progress, goal_tasks, is_task_completed_on,
    milestones_for_goal, parse_recurrence, recurrence_count, sort_goals, sort_subtasks, stack_tasks,
    DateKey, Goal, GoalId, GoalKind, Milestone, MilestoneId, MoveDirection, RecurrenceFrequency,
    RecurrenceInput, Subtask, Task, TaskId,
};
use std::collections::HashSet;

use crate::app::SfApp;
use crate::icons::{goal_icon, icon, I};
use crate::state::GoalDialogState;
use crate::theme::{resolve_goal_colors, Theme, W};
use crate::widgets::*;

pub fn tasks_page(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let full = ui.available_rect_before_wrap();
    let selected_task = app
        .ui
        .selected_task_id
        .and_then(|id| app.ws.task(id).cloned());
    let right_w = if selected_task.is_some() { 364.0 } else { 0.0 };
    let panel_w = (full.width() - if right_w > 0.0 { right_w + 8.0 } else { 0.0 }).max(260.0);
    let height = full.height().max(200.0);
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 0.0;
        ui.allocate_ui_with_layout(vec2(panel_w, height), Layout::top_down(Align::Min), |ui| {
            Frame::new()
                .fill(t.card)
                .stroke(Stroke::new(1.0, t.border))
                .corner_radius(12)
                .show(ui, |ui| {
                    ui.set_min_size(vec2(panel_w - 2.0, height - 2.0));
                    ui.set_max_width(panel_w - 2.0);
                    render_tasks_main(app, ui, t);
                });
        });
        if let Some(task) = selected_task {
            ui.add_space(8.0);
            ui.allocate_ui_with_layout(vec2(right_w, height), Layout::top_down(Align::Min), |ui| {
                render_task_detail(app, ui, t, &task);
            });
        }
    });
}

fn render_tasks_main(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let width = ui.available_width();
    let (header, _) = ui.allocate_exact_size(vec2(width, 54.0), Sense::hover());
    ui.painter().line_segment(
        [pos2(header.left(), header.bottom()), pos2(header.right(), header.bottom())],
        Stroke::new(1.0, t.border_soft),
    );
    put(
        ui.painter(),
        pos2(header.left() + 16.0, header.center().y),
        Align2::LEFT_CENTER,
        "Tasks",
        20.0,
        W::S,
        t.fg,
    );
    let show_completed = app.ui.tasks_show_completed;
    let pill_rect = Rect::from_min_size(pos2(header.right() - 140.0, header.center().y - 15.0), vec2(124.0, 30.0));
    let pill_resp = ui.interact(pill_rect, ui.id().with("show-completed"), Sense::click());
    ui.painter().rect(
        pill_rect,
        15,
        if show_completed { t.fg } else { t.card },
        Stroke::new(1.0, if show_completed { t.fg } else { t.border }),
        StrokeKind::Inside,
    );
    put(
        ui.painter(),
        pill_rect.center(),
        Align2::CENTER_CENTER,
        "Show completed",
        11.0,
        W::M,
        if show_completed { t.on_primary } else { t.fg },
    );
    pill_resp.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, "Show completed"));
    if pill_resp.on_hover_cursor(CursorIcon::PointingHand).clicked() {
        app.ui.tasks_show_completed = !show_completed;
    }

    if !app.ui.selected_task_ids.is_empty() {
        render_bulk_bar(app, ui, t);
    }

    ScrollArea::vertical()
        .id_salt("tasks-scroll")
        .auto_shrink([false, false])
        .show(ui, |ui| {
            ui.add_space(12.0);
            ui.horizontal(|ui| {
                ui.add_space(14.0);
                ui.vertical(|ui| {
                    ui.set_width((width - 28.0).max(200.0));
                    render_stack_section(app, ui, t);
                    ui.add_space(12.0);
                    render_goal_section(app, ui, t, GoalKind::Season, "Season goals", "New goal");
                    ui.add_space(12.0);
                    render_goal_section(app, ui, t, GoalKind::Support, "Support areas", "New support area");
                    ui.add_space(16.0);
                });
            });
        });
}

fn render_bulk_bar(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let count = app.ui.selected_task_ids.len();
    let mut action: Option<BulkAction> = None;
    let response = Frame::new()
        .fill(t.surface2)
        .inner_margin(Margin::symmetric(16, 8))
        .show(ui, |ui| {
            ui.set_min_width(ui.available_width());
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing = vec2(6.0, 6.0);
                ui.label(rt(format!("{count} selected"), 11.0, W::M, t.fg));
                for (label, w, act) in [
                    ("Complete", 68.0, BulkAction::Complete),
                    ("Reopen", 58.0, BulkAction::Reopen),
                    ("Add to Stack", 88.0, BulkAction::AddToStack),
                    ("Remove from Stack", 116.0, BulkAction::RemoveFromStack),
                ] {
                    if button(ui, t, None, label, Look::Outline, vec2(w, 26.0), true).clicked() {
                        action = Some(act);
                    }
                }
                let mut options: Vec<(String, String)> = vec![("".to_string(), "Move to…".to_string())];
                for goal in sort_goals(
                    &app.ws
                        .goals
                        .iter()
                        .filter(|goal| !goal.archived)
                        .cloned()
                        .collect::<Vec<_>>(),
                ) {
                    options.push((goal.id.to_string(), goal.name));
                }
                if let Some(goal_id) = dropdown(ui, t, "bulk-move", "Move to goal", "Move to…", &options, 110.0) {
                    if !goal_id.is_empty() {
                        if let Some(goal) = app.ws.goals.iter().find(|goal| goal.id.to_string() == goal_id) {
                            action = Some(BulkAction::MoveTo(goal.id));
                        }
                    }
                }
                if button(ui, t, None, "Delete", Look::Danger, vec2(58.0, 26.0), true).clicked() {
                    action = Some(BulkAction::Delete);
                }
                if button(ui, t, None, "Clear selection", Look::Ghost, vec2(110.0, 26.0), true).clicked() {
                    action = Some(BulkAction::Clear);
                }
            });
        });
    let rect = response.response.rect;
    ui.painter().line_segment(
        [pos2(rect.left(), rect.bottom()), pos2(rect.right(), rect.bottom())],
        Stroke::new(1.0, t.border_soft),
    );
    if let Some(action) = action {
        let ids: HashSet<TaskId> = app.ui.selected_task_ids.clone();
        match action {
            BulkAction::Complete => {
                app.ws.complete_tasks_bulk(&ids);
                app.ui.selected_task_ids.clear();
            }
            BulkAction::Reopen => {
                app.ws.reopen_tasks_bulk(&ids);
                app.ui.selected_task_ids.clear();
            }
            BulkAction::AddToStack => {
                let today = app.ws.today.clone();
                app.ws.add_tasks_to_stack_bulk(&ids, &today);
                app.ui.selected_task_ids.clear();
            }
            BulkAction::RemoveFromStack => {
                app.ws.remove_tasks_from_stack_bulk(&ids);
                app.ui.selected_task_ids.clear();
            }
            BulkAction::MoveTo(goal_id) => {
                app.ws.move_tasks_bulk(&ids, goal_id);
                app.ui.selected_task_ids.clear();
            }
            BulkAction::Delete => {
                app.ws.delete_tasks_bulk(&ids);
                if app
                    .ui
                    .selected_task_id
                    .is_some_and(|selected| ids.contains(&selected))
                {
                    app.ui.close_task_detail();
                }
                app.ui.selected_task_ids.clear();
                app.ui.toast(format!(
                    "Deleted {count} {}.",
                    if count == 1 { "task" } else { "tasks" }
                ));
            }
            BulkAction::Clear => {
                app.ui.selected_task_ids.clear();
            }
        }
    }
}

enum BulkAction {
    Complete,
    Reopen,
    AddToStack,
    RemoveFromStack,
    MoveTo(GoalId),
    Delete,
    Clear,
}

fn render_stack_section(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let today = app.ws.today.clone();
    let archived: HashSet<GoalId> = app.ws.goals.iter().filter(|goal| goal.archived).map(|goal| goal.id).collect();
    let items: Vec<Task> = stack_tasks(&app.ws.tasks, &today)
        .into_iter()
        .filter(|task| task.goal_id.is_none_or(|goal_id| !archived.contains(&goal_id)))
        .collect();
    Frame::new()
        .fill(t.surface2)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .inner_margin(12)
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.horizontal(|ui| {
                ui.label(rt("Stack", 13.0, W::S, t.fg));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.label(rt(
                        format!(
                            "Today · {} · {} {}",
                            format_long_date(&today),
                            items.len(),
                            if items.len() == 1 { "task" } else { "tasks" }
                        ),
                        11.0,
                        W::R,
                        t.muted,
                    ));
                });
            });
            if items.is_empty() {
                ui.label(rt(
                    "No tasks in your Stack. Open a task and choose Add to Stack to plan it for today.",
                    11.0,
                    W::R,
                    t.muted,
                ));
                return;
            }
            let mut actions: Vec<StackAction> = Vec::new();
            for (index, task) in items.iter().enumerate() {
                ui.horizontal(|ui| {
                    ui.label(rt(format!("{}", index + 1), 11.0, W::R, t.muted));
                    let goal = task.goal_id.and_then(|goal_id| app.ws.goal(goal_id));
                    let colors = resolve_goal_colors(goal.map(|goal| goal.color.as_str()), t.dark);
                    let (icon_rect, _) = ui.allocate_exact_size(vec2(18.0, 18.0), Sense::hover());
                    icon(
                        ui.painter(),
                        goal_icon(goal.map(|goal| goal.icon.as_str()).unwrap_or("inbox")),
                        icon_rect.center(),
                        14.0,
                        colors.line_color,
                    );
                    let estimate = format_estimate(task.estimated_minutes);
                    let estimate_w = estimate
                        .as_ref()
                        .map(|text| {
                            ui.painter()
                                .layout_no_wrap(text.clone(), font(11.0, W::R), t.muted)
                                .size()
                                .x
                                + 14.0
                        })
                        .unwrap_or(0.0);
                    let controls_w = 24.0 * 4.0 + 18.0 + 4.0 * 8.0 + 8.0;
                    let title_max = (ui.available_width() - estimate_w - controls_w).max(40.0);
                    let title = rt(task.title.clone(), 12.0, W::R, t.fg);
                    let title_clicked = ui
                        .allocate_ui_with_layout(
                            vec2(title_max, 24.0),
                            Layout::left_to_right(Align::Center),
                            |ui| {
                                ui.add(Button::new(title).frame(false).truncate())
                                    .on_hover_cursor(CursorIcon::PointingHand)
                                    .clicked()
                            },
                        )
                        .inner;
                    if title_clicked {
                        actions.push(StackAction::Select(task.id));
                    }
                    if let Some(estimate) = estimate {
                        ui.add_space(6.0);
                        ui.label(rt(estimate, 11.0, W::R, t.muted));
                    }
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if icon_cell(ui, t, I::Close, 13.0, &format!("Remove {} from Stack", task.title)).clicked() {
                            actions.push(StackAction::Remove(task.id));
                        }
                        let down_label = format!("Move stack task down: {}", task.title);
                        let down_enabled = index + 1 < items.len();
                        let (r, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                        if down_enabled
                            && icon_btn(ui, r, ("stack-down", task.id), I::Down, 13.0, t, &down_label).clicked()
                        {
                            actions.push(StackAction::Move(task.id, MoveDirection::Down));
                        }
                        let up_label = format!("Move stack task up: {}", task.title);
                        let (r, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                        if index > 0
                            && icon_btn(ui, r, ("stack-up", task.id), I::Up, 13.0, t, &up_label).clicked()
                        {
                            actions.push(StackAction::Move(task.id, MoveDirection::Up));
                        }
                        let finishable = can_complete_task(task);
                        let done = if task.is_habit {
                            is_task_completed_on(task, &today)
                        } else {
                            task.completed_at.is_some()
                        };
                        if finishable {
                            let label = if done {
                                format!("Reopen stack task {}", task.title)
                            } else {
                                format!("Complete stack task {}", task.title)
                            };
                            let (r, _) = ui.allocate_exact_size(vec2(18.0, 18.0), Sense::hover());
                            if tick(ui, Rect::from_center_size(r.center(), vec2(14.0, 14.0)), ("stack-done", task.id), t, done, &label) {
                                actions.push(StackAction::Toggle(task.id));
                            }
                        }
                        let focus_label = format!("Start focus on {}", task.title);
                        let (r, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                        if icon_btn(ui, r, ("stack-focus", task.id), I::Play, 13.0, t, &focus_label).clicked() {
                            actions.push(StackAction::Focus);
                        }
                    });
                });
            }
            for action in actions {
                match action {
                    StackAction::Select(id) => app.ui.selected_task_id = Some(id),
                    StackAction::Remove(id) => app.ws.remove_task_from_stack(id),
                    StackAction::Move(id, direction) => app.ws.reorder_stack_task(id, direction, &today),
                    StackAction::Toggle(id) => {
                        if let Some(task) = app.ws.task(id).cloned() {
                            toggle_task(app, &task, &today);
                        }
                    }
                    StackAction::Focus => app.ui.toast("Focus sessions land in a later Rust slice."),
                }
            }
        });
}

enum StackAction {
    Select(TaskId),
    Remove(TaskId),
    Move(TaskId, MoveDirection),
    Toggle(TaskId),
    Focus,
}

fn toggle_task(app: &mut SfApp, task: &Task, today: &DateKey) {
    if !can_complete_task(task) {
        return;
    }
    let done = if task.is_habit {
        is_task_completed_on(task, today)
    } else {
        task.completed_at.is_some()
    };
    app.ws.toggle_task_complete(task, !done, today);
}

fn render_goal_section(
    app: &mut SfApp,
    ui: &mut Ui,
    t: &Theme,
    kind: GoalKind,
    heading: &str,
    add_label: &str,
) {
    ui.horizontal(|ui| {
        ui.label(rt(heading, 11.0, W::M, t.muted));
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            let (rect, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
            if icon_btn(ui, rect, ("section-add", heading), I::Plus, 14.0, t, add_label).clicked() {
                let dialog_kind = if kind == GoalKind::Season {
                    GoalKind::Season
                } else {
                    GoalKind::Support
                };
                app.ui.goal_dialog = Some(GoalDialogState::create(dialog_kind));
            }
        });
    });
    let visible_goals: Vec<Goal> = app
        .ws
        .goals
        .iter()
        .filter(|goal| {
            !goal.archived
                && (app.ui.show_completed_goals || goal.completed_at.is_none())
                && match kind {
                    GoalKind::Season => goal.kind == GoalKind::Season,
                    _ => goal.kind == GoalKind::Support || goal.kind == GoalKind::Inbox,
                }
        })
        .cloned()
        .collect();
    let visible_goals = sort_goals(&visible_goals);
    if visible_goals.is_empty() {
        ui.label(rt(
            if kind == GoalKind::Season {
                "No season goals yet. Add one to start planning."
            } else {
                "No support areas yet."
            },
            11.0,
            W::R,
            t.muted,
        ));
        return;
    }
    let movable: Vec<GoalId> = visible_goals
        .iter()
        .filter(|goal| goal.kind != GoalKind::Inbox)
        .map(|goal| goal.id)
        .collect();
    for goal in visible_goals {
        render_goal_card(app, ui, t, &goal, &movable);
    }
}

fn render_goal_card(app: &mut SfApp, ui: &mut Ui, t: &Theme, goal: &Goal, movable: &[GoalId]) {
    let today = app.ws.today.clone();
    let colors = resolve_goal_colors(Some(&goal.color), t.dark);
    let progress = goal_progress(goal.id, &app.ws.tasks, &app.ws.milestones, &today);
    let index = movable.iter().position(|id| *id == goal.id);
    let can_up = index.is_some_and(|index| index > 0);
    let can_down = index.is_some_and(|index| index + 1 < movable.len());
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border_soft))
        .corner_radius(12)
        .inner_margin(10)
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.horizontal(|ui| {
                let (badge, _) = ui.allocate_exact_size(vec2(28.0, 28.0), Sense::hover());
                ui.painter().rect_filled(badge, 8, colors.event_color);
                icon(ui.painter(), goal_icon(&goal.icon), badge.center(), 16.0, colors.text_color);
                ui.vertical(|ui| {
                    ui.label(rt(goal.name.clone(), 13.0, W::S, t.fg));
                    let mut caption = format!(
                        "{} open {}",
                        progress.open_tasks,
                        if progress.open_tasks == 1 { "task" } else { "tasks" }
                    );
                    if goal.kind != GoalKind::Inbox && progress.total_milestones > 0 {
                        caption.push_str(&format!(
                            " · {}/{} milestones",
                            progress.completed_milestones, progress.total_milestones
                        ));
                    }
                    ui.label(rt(caption, 11.0, W::R, t.muted));
                });
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    app.open_goal_menu(ui, t, goal, can_up, can_down);
                });
            });
            if goal.kind != GoalKind::Inbox {
                ui.add_space(4.0);
                render_milestone_list(app, ui, t, goal);
            }
            ui.add_space(4.0);
            let all_tasks = goal_tasks(&app.ws.tasks, goal.id);
            let visible_tasks: Vec<Task> = all_tasks
                .into_iter()
                .filter(|task| task.is_habit || task.completed_at.is_none() || app.ui.tasks_show_completed)
                .collect();
            if visible_tasks.is_empty() {
                ui.label(rt("No tasks yet.", 11.0, W::R, t.muted));
            } else {
                for task in &visible_tasks {
                    render_task_row(app, ui, t, task, goal);
                }
            }
            ui.add_space(4.0);
            if app.ui.adding_task_goal == Some(goal.id) {
                ui.horizontal(|ui| {
                    icon(ui.painter(), I::Plus, ui.cursor().min + vec2(7.0, 10.0), 12.0, t.muted);
                    let label = format!("New task for {}", goal.name);
                    let resp = text_input(
                        ui,
                        t,
                        ("new-task", goal.id),
                        &label,
                        &mut app.ui.new_task_title,
                        "Task name...",
                        (ui.available_width() - 8.0).max(120.0),
                        28.0,
                    );
                    if app.ui.new_task_focus {
                        resp.request_focus();
                        app.ui.new_task_focus = false;
                    }
                    if resp.lost_focus() {
                        if ui.input(|i| i.key_pressed(Key::Escape)) {
                            app.ui.adding_task_goal = None;
                            app.ui.new_task_title.clear();
                        } else {
                            let title = app.ui.new_task_title.trim().to_string();
                            app.ui.new_task_title.clear();
                            app.ui.adding_task_goal = None;
                            if !title.is_empty() {
                                app.ws.create_task_for_goal(goal.id, &title);
                            }
                        }
                    }
                });
            } else if button(ui, t, Some(I::Plus), "Add task", Look::Ghost, vec2(0.0, 26.0), true).clicked() {
                app.ui.adding_task_goal = Some(goal.id);
                app.ui.new_task_title.clear();
                app.ui.new_task_focus = true;
            }
        });
}

pub(crate) fn render_milestone_list(app: &mut SfApp, ui: &mut Ui, t: &Theme, goal: &Goal) {
    let milestones = milestones_for_goal(&app.ws.milestones, goal.id);
    let mut actions: Vec<MilestoneAction> = Vec::new();
    for (index, milestone) in milestones.iter().enumerate() {
        ui.horizontal(|ui| {
            let completed = milestone.completed_at.is_some();
            let (tick_rect, _) = ui.allocate_exact_size(vec2(18.0, 18.0), Sense::hover());
            let milestone_label = if completed {
                format!("Reopen milestone: {}", milestone.title)
            } else {
                format!("Complete milestone: {}", milestone.title)
            };
            if tick(
                ui,
                Rect::from_center_size(tick_rect.center(), vec2(14.0, 14.0)),
                ("milestone-done", milestone.id),
                t,
                completed,
                &milestone_label,
            ) {
                actions.push(MilestoneAction::Toggle(milestone.id));
            }
            let title_label = format!("Milestone title: {}", milestone.title);
            let buffer = app.ui.milestone_title(milestone.id, &milestone.title).clone();
            let mut buffer = buffer;
            let resp = text_input(
                ui,
                t,
                ("milestone-title", milestone.id),
                &title_label,
                &mut buffer,
                "Milestone title",
                (ui.available_width() - 190.0).max(60.0),
                26.0,
            );
            app.ui
                .milestone_titles
                .insert(milestone.id, buffer.clone());
            if resp.lost_focus() {
                if ui.input(|i| i.key_pressed(Key::Escape)) {
                    app.ui.milestone_titles.insert(milestone.id, milestone.title.clone());
                } else {
                    let next = buffer.trim().to_string();
                    if next.is_empty() {
                        app.ui.milestone_titles.insert(milestone.id, milestone.title.clone());
                    } else if next != milestone.title {
                        actions.push(MilestoneAction::Update(Milestone {
                            title: next,
                            ..milestone.clone()
                        }));
                    }
                }
            }
            let due_label = format!("Milestone due date: {}", milestone.title);
            let mut due = app
                .ui
                .milestone_due(milestone.id, milestone.due_date.as_ref())
                .clone();
            let due_resp = text_input(
                ui,
                t,
                ("milestone-due", milestone.id),
                &due_label,
                &mut due,
                "YYYY-MM-DD",
                96.0,
                26.0,
            );
            app.ui.milestone_dues.insert(milestone.id, due.clone());
            if due_resp.lost_focus() {
                let parsed = if due.trim().is_empty() {
                    Some(None)
                } else {
                    DateKey::new(due.trim()).ok().map(Some)
                };
                if let Some(parsed) = parsed {
                    if parsed != milestone.due_date {
                        actions.push(MilestoneAction::Update(Milestone {
                            due_date: parsed,
                            ..milestone.clone()
                        }));
                    }
                } else {
                    app.ui.milestone_dues.insert(
                        milestone.id,
                        milestone
                            .due_date
                            .as_ref()
                            .map(|date| date.as_str().to_string())
                            .unwrap_or_default(),
                    );
                }
            }
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if icon_cell(ui, t, I::Trash, 13.0, &format!("Delete milestone: {}", milestone.title)).clicked() {
                    actions.push(MilestoneAction::Delete(milestone.id));
                }
                let down_label = format!("Move milestone down: {}", milestone.title);
                let (r, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                if index + 1 < milestones.len()
                    && icon_btn(ui, r, ("milestone-down", milestone.id), I::Down, 13.0, t, &down_label).clicked()
                {
                    actions.push(MilestoneAction::Move(milestone.id, MoveDirection::Down));
                }
                let up_label = format!("Move milestone up: {}", milestone.title);
                let (r, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                if index > 0
                    && icon_btn(ui, r, ("milestone-up", milestone.id), I::Up, 13.0, t, &up_label).clicked()
                {
                    actions.push(MilestoneAction::Move(milestone.id, MoveDirection::Up));
                }
            });
        });
    }
    ui.horizontal(|ui| {
        icon(ui.painter(), I::Plus, ui.cursor().min + vec2(6.0, 9.0), 12.0, t.muted);
        let label = format!("Add milestone for {}", goal.name);
        let mut draft = app
            .ui
            .new_milestone_by_goal
            .get(&goal.id)
            .cloned()
            .unwrap_or_default();
        let resp = text_input(
            ui,
            t,
            ("new-milestone", goal.id),
            &label,
            &mut draft,
            "Add milestone...",
            (ui.available_width() - 8.0).max(120.0),
            26.0,
        );
        app.ui.new_milestone_by_goal.insert(goal.id, draft.clone());
        if resp.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)) {
            let title = draft.trim().to_string();
            app.ui.new_milestone_by_goal.insert(goal.id, String::new());
            if !title.is_empty() {
                actions.push(MilestoneAction::Add(goal.id, title));
            }
        } else if (resp.has_focus() || resp.lost_focus()) && ui.input(|i| i.key_pressed(Key::Escape)) {
            app.ui.new_milestone_by_goal.insert(goal.id, String::new());
        }
    });
    for action in actions {
        match action {
            MilestoneAction::Add(goal_id, title) => {
                app.ws.add_milestone(goal_id, &title);
            }
            MilestoneAction::Toggle(id) => app.ws.toggle_milestone(id),
            MilestoneAction::Update(milestone) => app.ws.update_milestone(milestone),
            MilestoneAction::Move(id, direction) => app.ws.move_milestone(id, direction),
            MilestoneAction::Delete(id) => app.ws.delete_milestone(id),
        }
    }
}

enum MilestoneAction {
    Add(GoalId, String),
    Toggle(MilestoneId),
    Update(Milestone),
    Move(MilestoneId, MoveDirection),
    Delete(MilestoneId),
}

fn render_task_row(app: &mut SfApp, ui: &mut Ui, t: &Theme, task: &Task, goal: &Goal) {
    let today = app.ws.today.clone();
    let _ = goal;
    let finishable = can_complete_task(task);
    let completed = if task.is_habit {
        is_task_completed_on(task, &today)
    } else {
        task.completed_at.is_some()
    };
    let selected = app.ui.selected_task_ids.contains(&task.id);
    let (row_rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 30.0), Sense::hover());
    if row_rect.contains(ui.ctx().input(|i| i.pointer.hover_pos()).unwrap_or(Pos2::ZERO)) {
        ui.painter().rect_filled(row_rect, 8, t.hover);
    }
    let mut toggle_clicked = false;
    let mut child = ui.new_child(
        UiBuilder::new()
            .max_rect(row_rect)
            .layout(Layout::left_to_right(Align::Center)),
    );
    child.set_clip_rect(row_rect);
    let sel_rect = Rect::from_min_size(
        pos2(row_rect.left() + 2.0, row_rect.center().y - 9.0),
        vec2(18.0, 18.0),
    );
    let sel = child.interact(
        sel_rect,
        child.id().with(("task-select", task.id)),
        Sense::click(),
    );
    let box_rect = Rect::from_center_size(sel_rect.center(), vec2(13.0, 13.0));
    child.painter().rect(
        box_rect,
        3,
        if selected { t.fg } else { t.card },
        Stroke::new(1.0, if selected { t.fg } else { t.border_strong }),
        StrokeKind::Inside,
    );
    if selected {
        icon(child.painter(), I::Check, box_rect.center(), 10.0, t.on_primary);
    }
    sel.widget_info(|| WidgetInfo::labeled(WidgetType::Checkbox, true, format!("Select {}", task.title)));
    let sel_clicked = sel.on_hover_cursor(CursorIcon::PointingHand).clicked();
    let done_center = pos2(sel_rect.right() + 18.0, row_rect.center().y);
    if finishable {
        let done_label = if completed {
            format!("Reopen task {}", task.title)
        } else {
            format!("Complete task {}", task.title)
        };
        toggle_clicked = tick(
            &mut child,
            Rect::from_center_size(done_center, vec2(14.0, 14.0)),
            ("task-done", task.id),
            t,
            completed,
            &done_label,
        );
    } else {
        icon(child.painter(), I::Repeat, done_center, 13.0, t.muted);
    }
    let title_pos = pos2(done_center.x + 18.0, row_rect.center().y);
    let title_color = if completed { t.muted } else { t.fg };
    let title_galley = child
        .painter()
        .layout_no_wrap(task.title.clone(), font(12.0, W::R), title_color);
    let subtasks: Vec<Subtask> = app
        .ws
        .subtasks
        .iter()
        .filter(|item| item.task_id == task.id)
        .cloned()
        .collect();
    let mut meta_candidates: Vec<(String, f32)> = Vec::new();
    if !subtasks.is_empty() {
        let done = subtasks.iter().filter(|item| item.completed_at.is_some()).count();
        meta_candidates.push((format!("{done}/{}", subtasks.len()), 40.0));
    }
    if let Some(milestone) = task.milestone_id.and_then(|id| app.ws.milestone(id)) {
        meta_candidates.push((milestone.title.clone(), 120.0));
    }
    if let Some(deadline) = &task.deadline {
        meta_candidates.push((format_deadline(deadline, &today), 110.0));
    }
    if let Some(estimate) = format_estimate(task.estimated_minutes) {
        meta_candidates.push((estimate, 50.0));
    }
    if let Some(label) = describe_recurrence(task.recurrence.as_deref()) {
        meta_candidates.push((label, 110.0));
    }
    if task.is_habit {
        meta_candidates.push(("Habit".to_string(), 40.0));
    }
    let notes_width = if task.notes.trim().is_empty() { 0.0 } else { 16.0 };
    let min_title_width = 70.0;
    let meta_budget = (row_rect.width()
        - (title_pos.x - row_rect.left())
        - notes_width
        - min_title_width
        - 12.0)
        .max(0.0);
    let mut accepted_meta: Vec<(String, f32)> = Vec::new();
    let mut meta_used = 0.0;
    for (text, max_width) in meta_candidates {
        let width = child
            .painter()
            .layout_no_wrap(text.clone(), font(11.0, W::R), t.muted)
            .size()
            .x
            .min(max_width)
            + 12.0;
        if meta_used + width <= meta_budget {
            meta_used += width;
            accepted_meta.push((text, max_width));
        }
    }
    let meta_left = row_rect.right() - 4.0 - notes_width - meta_used;
    let title_max_w = (meta_left - 8.0 - title_pos.x).max(40.0);
    let title_w = title_galley.size().x.min(title_max_w);
    let title_resp = child.put(
        Rect::from_min_size(
            pos2(title_pos.x, row_rect.center().y - 10.0),
            vec2(title_w + 4.0, 20.0),
        ),
        Label::new(rt(task.title.clone(), 12.0, W::R, title_color))
            .truncate()
            .sense(Sense::click()),
    );
    let title_clicked = title_resp.on_hover_cursor(CursorIcon::PointingHand).clicked();
    let mut meta_x = row_rect.right() - 4.0 - notes_width;
    if notes_width > 0.0 {
        icon(child.painter(), I::Note, pos2(meta_x + 2.0, row_rect.center().y), 12.0, t.muted);
    }
    for (text, max_width) in &accepted_meta {
        draw_meta(child.painter(), row_rect.center().y, &mut meta_x, text, t.muted, *max_width);
    }
    if title_clicked {
        app.ui.selected_task_id = Some(task.id);
    }
    if sel_clicked {
        if selected {
            app.ui.selected_task_ids.remove(&task.id);
        } else {
            app.ui.selected_task_ids.insert(task.id);
        }
    }
    if toggle_clicked {
        toggle_task(app, &task, &today);
    }
}

fn update_task(app: &mut SfApp, task_id: TaskId, description: &str, edit: impl FnOnce(&mut Task)) {
    if let Some(mut latest) = app.ws.task(task_id).cloned() {
        let before = latest.clone();
        edit(&mut latest);
        if latest != before {
            app.ws.save_task(latest, description);
        }
    }
}

fn latest_task(app: &SfApp, task_id: TaskId) -> Option<Task> {
    app.ws.task(task_id).cloned()
}

fn latest_recurrence_state(
    app: &SfApp,
    task_id: TaskId,
) -> (Option<String>, sf_core::RecurrenceRule) {
    let latest_recurrence = latest_task(app, task_id).and_then(|item| item.recurrence);
    let base = parse_recurrence(latest_recurrence.as_deref()).unwrap_or(sf_core::RecurrenceRule {
        frequency: RecurrenceFrequency::Weekly,
        interval: 1,
        weekdays: Some(vec![1]),
    });
    (latest_recurrence, base)
}

fn render_task_detail(app: &mut SfApp, ui: &mut Ui, t: &Theme, task: &Task) {
    let today = app.ws.today.clone();
    app.ui.task_detail_sync(task);
    ScrollArea::vertical()
        .id_salt("task-detail-scroll")
        .auto_shrink([false, false])
        .show(ui, |ui| {
            Frame::new()
                .fill(t.card)
                .stroke(Stroke::new(1.0, t.border))
                .corner_radius(12)
                .inner_margin(16)
                .show(ui, |ui| {
                    ui.set_width(330.0);
                    ui.horizontal(|ui| {
                        ui.label(rt("Task detail", 11.0, W::M, t.muted));
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            let (rect, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                            if icon_btn(ui, rect, "close-task-detail", I::Close, 14.0, t, "Close task detail").clicked() {
                                app.ui.close_task_detail();
                            }
                        });
                    });
                    let title_resp = text_input(
                        ui,
                        t,
                        "task-title",
                        "Task title",
                        &mut app.ui.task_title,
                        "Task title",
                        330.0,
                        36.0,
                    );
                    if title_resp.lost_focus() {
                        let current_title = latest_task(app, task.id).map(|item| item.title).unwrap_or_else(|| task.title.clone());
                        if ui.input(|i| i.key_pressed(Key::Escape)) {
                            app.ui.task_title = current_title;
                        } else {
                            let next = app.ui.task_title.trim().to_string();
                            if next.is_empty() {
                                app.ui.task_title = current_title;
                            } else {
                                update_task(app, task.id, "Edited task", |item| item.title = next);
                            }
                        }
                    }
                    ui.add_space(4.0);
                    let finishable = can_complete_task(task);
                    let done_today = if task.is_habit {
                        is_task_completed_on(task, &today)
                    } else {
                        task.completed_at.is_some()
                    };
                    if finishable {
                        let label = if task.is_habit {
                            if done_today {
                                "Reopen habit"
                            } else {
                                "Mark habit done today"
                            }
                        } else if done_today {
                            "Reopen task"
                        } else {
                            "Mark as done"
                        };
                        if button(ui, t, Some(I::Check), label, Look::Outline, vec2(330.0, 32.0), true).clicked() {
                            if let Some(latest) = latest_task(app, task.id) {
                                app.ws.toggle_task_complete(&latest, !done_today, &today);
                            }
                        }
                    } else {
                        ui.label(rt(
                            "Repeats — recurring tasks stay open.",
                            11.0,
                            W::R,
                            t.muted,
                        ));
                    }
                    if !done_today && task.completed_at.is_none() {
                        if button(ui, t, Some(I::Play), "Start focus", Look::Outline, vec2(330.0, 32.0), true).clicked() {
                            app.ui.toast("Focus sessions land in a later Rust slice.");
                        }
                    }
                    ui.add_space(4.0);
                    ui.label(rt("Goal", 11.0, W::R, t.muted));
                    let goal_options: Vec<(String, String)> = sort_goals(
                        &app.ws
                            .goals
                            .iter()
                            .filter(|goal| !goal.archived || Some(goal.id) == task.goal_id)
                            .cloned()
                            .collect::<Vec<_>>(),
                    )
                    .into_iter()
                    .map(|goal| (goal.id.to_string(), goal.name))
                    .collect();
                    let current_goal = task
                        .goal_id
                        .and_then(|goal_id| app.ws.goal(goal_id))
                        .map(|goal| goal.name.clone())
                        .unwrap_or_else(|| "No goal".to_string());
                    if let Some(selected) = dropdown(ui, t, "task-goal", "Task goal", &current_goal, &goal_options, 330.0) {
                        if let Some(goal) = app.ws.goals.iter().find(|goal| goal.id.to_string() == selected).cloned() {
                            let goal_id = goal.id;
                            let milestone_id = task.milestone_id.filter(|milestone_id| {
                                app.ws
                                    .milestones
                                    .iter()
                                    .any(|milestone| milestone.id == *milestone_id && milestone.goal_id == goal_id)
                            });
                            update_task(app, task.id, "Edited task", |item| {
                                item.goal_id = Some(goal_id);
                                item.milestone_id = milestone_id;
                            });
                        }
                    }
                    ui.add_space(4.0);
                    ui.horizontal(|ui| {
                        ui.vertical(|ui| {
                            ui.label(rt("Estimate (minutes)", 11.0, W::R, t.muted));
                            let resp = text_input(
                                ui,
                                t,
                                "task-estimate",
                                "Estimate (minutes)",
                                &mut app.ui.task_estimate,
                                "None",
                                158.0,
                                30.0,
                            );
                            if resp.lost_focus() {
                                let current = latest_task(app, task.id).and_then(|item| item.estimated_minutes);
                                if ui.input(|i| i.key_pressed(Key::Escape)) {
                                    app.ui.task_estimate = current.map(|minutes| minutes.to_string()).unwrap_or_default();
                                } else {
                                    let raw = app.ui.task_estimate.trim().to_string();
                                    let value = if raw.is_empty() {
                                        Some(None)
                                    } else {
                                        raw.parse::<u32>().ok().filter(|value| *value > 0).map(Some)
                                    };
                                    if let Some(value) = value {
                                        update_task(app, task.id, "Edited task", |item| item.estimated_minutes = value);
                                    } else {
                                        app.ui.task_estimate = current.map(|minutes| minutes.to_string()).unwrap_or_default();
                                    }
                                }
                            }
                        });
                        ui.vertical(|ui| {
                            ui.label(rt("Deadline", 11.0, W::R, t.muted));
                            let resp = text_input(
                                ui,
                                t,
                                "task-deadline",
                                "Deadline",
                                &mut app.ui.task_deadline,
                                "YYYY-MM-DD",
                                158.0,
                                30.0,
                            );
                            if resp.lost_focus() {
                                let current = latest_task(app, task.id).and_then(|item| item.deadline);
                                if ui.input(|i| i.key_pressed(Key::Escape)) {
                                    app.ui.task_deadline = current
                                        .as_ref()
                                        .map(|date| date.as_str().to_string())
                                        .unwrap_or_default();
                                } else {
                                    let raw = app.ui.task_deadline.trim().to_string();
                                    let parsed = if raw.is_empty() {
                                        Some(None)
                                    } else {
                                        DateKey::new(raw).ok().map(Some)
                                    };
                                    if let Some(parsed) = parsed {
                                        update_task(app, task.id, "Edited task", |item| item.deadline = parsed);
                                    } else {
                                        app.ui.task_deadline = current
                                            .as_ref()
                                            .map(|date| date.as_str().to_string())
                                            .unwrap_or_default();
                                    }
                                }
                            }
                        });
                    });
                    let estimate_caption = task
                        .estimated_minutes
                        .and_then(|minutes| format_estimate(Some(minutes)))
                        .map(|value| format!("Estimated {value}"))
                        .unwrap_or_else(|| "No estimate".to_string());
                    ui.horizontal(|ui| {
                        ui.label(rt(estimate_caption, 11.0, W::R, t.muted));
                        if task.deadline.is_some() {
                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                if button(ui, t, None, "Clear deadline", Look::Ghost, vec2(0.0, 24.0), true).clicked() {
                                    app.ui.task_deadline.clear();
                                    update_task(app, task.id, "Edited task", |item| item.deadline = None);
                                }
                            });
                        }
                    });
                    ui.add_space(4.0);
                    ui.label(rt("Milestone", 11.0, W::R, t.muted));
                    let goal_milestones = task
                        .goal_id
                        .map(|goal_id| milestones_for_goal(&app.ws.milestones, goal_id))
                        .unwrap_or_default();
                    let mut milestone_options: Vec<(String, String)> = vec![("".to_string(), "No milestone".to_string())];
                    for milestone in &goal_milestones {
                        milestone_options.push((milestone.id.to_string(), milestone.title.clone()));
                    }
                    let current_milestone = task
                        .milestone_id
                        .and_then(|id| app.ws.milestone(id))
                        .map(|milestone| milestone.title.clone())
                        .unwrap_or_else(|| "No milestone".to_string());
                    if let Some(selected) = dropdown_enabled(
                        ui,
                        t,
                        "task-milestone",
                        "Milestone",
                        &current_milestone,
                        &milestone_options,
                        330.0,
                        !goal_milestones.is_empty(),
                    ) {
                        let milestone_id = if selected.is_empty() {
                            None
                        } else {
                            goal_milestones
                                .iter()
                                .find(|milestone| milestone.id.to_string() == selected)
                                .map(|milestone| milestone.id)
                        };
                        update_task(app, task.id, "Edited task", |item| item.milestone_id = milestone_id);
                    }
                    ui.add_space(4.0);
                    ui.label(rt("Recurrence", 11.0, W::R, t.muted));
                    let presets: [(&str, &str); 7] = [
                        ("", "None"),
                        ("FREQ=DAILY", "Every day"),
                        ("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "Every weekday"),
                        ("FREQ=WEEKLY", "Every week"),
                        ("FREQ=WEEKLY;INTERVAL=2", "Every 2 weeks"),
                        ("FREQ=WEEKLY;BYDAY=SA,SU", "Weekends"),
                        ("custom", "Custom…"),
                    ];
                    let current_recurrence = task.recurrence.clone().unwrap_or_default();
                    let is_preset = presets
                        .iter()
                        .any(|(value, _)| !value.is_empty() && *value != "custom" && *value == current_recurrence);
                    let recurrence_value = if app.ui.custom_recurrence_open
                        || (!current_recurrence.is_empty() && !is_preset)
                    {
                        "custom".to_string()
                    } else {
                        current_recurrence.clone()
                    };
                    let current_label = presets
                        .iter()
                        .find(|(value, _)| *value == recurrence_value)
                        .map(|(_, label)| *label)
                        .unwrap_or("None");
                    let options: Vec<(String, String)> = presets
                        .iter()
                        .map(|(value, label)| (value.to_string(), label.to_string()))
                        .collect();
                    if let Some(selected) = dropdown(ui, t, "task-recurrence", "Recurrence", current_label, &options, 330.0) {
                        if selected == "custom" {
                            app.ui.custom_recurrence_open = true;
                        } else {
                            app.ui.custom_recurrence_open = false;
                            let next = if selected.is_empty() { None } else { Some(selected) };
                            update_task(app, task.id, "Edited task", |item| item.recurrence = next);
                        }
                    }
                    if recurrence_value == "custom" {
                        let parsed = parse_recurrence(task.recurrence.as_deref()).unwrap_or(sf_core::RecurrenceRule {
                            frequency: RecurrenceFrequency::Weekly,
                            interval: 1,
                            weekdays: Some(vec![1]),
                        });
                        ui.add_space(4.0);
                        Frame::new()
                            .fill(t.surface2)
                            .stroke(Stroke::new(1.0, t.border_soft))
                            .corner_radius(8)
                            .inner_margin(8)
                            .show(ui, |ui| {
                                ui.set_width(314.0);
                                ui.horizontal(|ui| {
                                    ui.vertical(|ui| {
                                        ui.label(rt("Repeat interval", 11.0, W::R, t.muted));
                                        let mut interval = app.ui.task_interval.clone();
                                        let resp = text_input(
                                            ui,
                                            t,
                                            "task-interval",
                                            "Repeat interval",
                                            &mut interval,
                                            "1",
                                            140.0,
                                            28.0,
                                        );
                                        app.ui.task_interval = interval.clone();
                                        if resp.lost_focus() {
                                            let (latest_recurrence, base) =
                                                latest_recurrence_state(app, task.id);
                                            if ui.input(|i| i.key_pressed(Key::Escape)) {
                                                app.ui.task_interval = base.interval.to_string();
                                            } else if let Some(value) = parse_interval_input(&interval) {
                                                if value == base.interval {
                                                    app.ui.task_interval = value.to_string();
                                                } else {
                                                    let rule = build_rule(
                                                        base.frequency,
                                                        value,
                                                        base.weekdays.clone(),
                                                        recurrence_count(latest_recurrence.as_deref()),
                                                    );
                                                    update_task(app, task.id, "Edited task", |item| {
                                                        item.recurrence = Some(rule);
                                                    });
                                                }
                                            } else {
                                                app.ui.task_interval = base.interval.to_string();
                                            }
                                        }
                                    });
                                    ui.vertical(|ui| {
                                        ui.label(rt("Repeat unit", 11.0, W::R, t.muted));
                                        let current_unit = if parsed.frequency == RecurrenceFrequency::Daily {
                                            "Days"
                                        } else {
                                            "Weeks"
                                        };
                                        let options = vec![
                                            ("daily".to_string(), "Days".to_string()),
                                            ("weekly".to_string(), "Weeks".to_string()),
                                        ];
                                        if let Some(selected) = dropdown(ui, t, "repeat-unit", "Repeat unit", current_unit, &options, 140.0) {
                                            let frequency = if selected == "daily" {
                                                RecurrenceFrequency::Daily
                                            } else {
                                                RecurrenceFrequency::Weekly
                                            };
                                            let (latest_recurrence, base) =
                                                latest_recurrence_state(app, task.id);
                                            if frequency != base.frequency {
                                                let weekdays = if frequency == RecurrenceFrequency::Weekly {
                                                    Some(base.weekdays.clone().unwrap_or_else(|| vec![1]))
                                                } else {
                                                    None
                                                };
                                                let rule = build_rule(
                                                    frequency,
                                                    base.interval,
                                                    weekdays,
                                                    recurrence_count(latest_recurrence.as_deref()),
                                                );
                                                update_task(app, task.id, "Edited task", |item| {
                                                    item.recurrence = Some(rule);
                                                });
                                            }
                                        }
                                    });
                                });
                                if parsed.frequency == RecurrenceFrequency::Weekly {
                                    ui.label(rt("Repeat on", 11.0, W::R, t.muted));
                                    ui.horizontal_wrapped(|ui| {
                                        for (day, name) in [
                                            (1, "Monday"),
                                            (2, "Tuesday"),
                                            (3, "Wednesday"),
                                            (4, "Thursday"),
                                            (5, "Friday"),
                                            (6, "Saturday"),
                                            (0, "Sunday"),
                                        ] {
                                            let active = parsed
                                                .weekdays
                                                .as_ref()
                                                .is_some_and(|days| days.contains(&day));
                                            let label = format!("Repeat on {name}");
                                            let r = button(
                                                ui,
                                                t,
                                                None,
                                                &name[..2],
                                                if active { Look::Primary } else { Look::Outline },
                                                vec2(34.0, 26.0),
                                                true,
                                            );
                                            r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &label));
                                            if r.clicked() {
                                                let (latest_recurrence, base) =
                                                    latest_recurrence_state(app, task.id);
                                                let active_now = base
                                                    .weekdays
                                                    .as_ref()
                                                    .is_some_and(|days| days.contains(&day));
                                                let mut days = base.weekdays.clone().unwrap_or_default();
                                                if active_now {
                                                    days.retain(|item| *item != day);
                                                } else {
                                                    days.push(day);
                                                    days.sort_unstable();
                                                }
                                                let weekdays = if days.is_empty() { None } else { Some(days) };
                                                let rule = build_rule(
                                                    RecurrenceFrequency::Weekly,
                                                    base.interval,
                                                    weekdays,
                                                    recurrence_count(latest_recurrence.as_deref()),
                                                );
                                                update_task(app, task.id, "Edited task", |item| {
                                                    item.recurrence = Some(rule);
                                                });
                                            }
                                        }
                                    });
                                }
                                ui.label(rt("Number of occurrences", 11.0, W::R, t.muted));
                                let mut count = app.ui.task_count.clone();
                                let resp = text_input(
                                    ui,
                                    t,
                                    "task-count",
                                    "Number of occurrences",
                                    &mut count,
                                    "Never ends",
                                    140.0,
                                    28.0,
                                );
                                app.ui.task_count = count.clone();
                                if resp.lost_focus() {
                                    let (latest_recurrence, base) =
                                        latest_recurrence_state(app, task.id);
                                    let latest_count = recurrence_count(latest_recurrence.as_deref());
                                    let current_count_text = latest_count
                                        .map(|value| value.to_string())
                                        .unwrap_or_default();
                                    if ui.input(|i| i.key_pressed(Key::Escape)) {
                                        app.ui.task_count = current_count_text;
                                    } else {
                                        let value = if count.trim().is_empty() {
                                            Some(None)
                                        } else {
                                            count
                                                .trim()
                                                .parse::<u32>()
                                                .ok()
                                                .filter(|value| *value >= 1)
                                                .map(Some)
                                        };
                                        match value {
                                            Some(value) if value == latest_count => {
                                                app.ui.task_count = current_count_text;
                                            }
                                            Some(value) => {
                                                let rule = build_rule(
                                                    base.frequency,
                                                    base.interval,
                                                    base.weekdays.clone(),
                                                    value,
                                                );
                                                update_task(app, task.id, "Edited task", |item| {
                                                    item.recurrence = Some(rule);
                                                });
                                            }
                                            None => {
                                                app.ui.task_count = current_count_text;
                                            }
                                        }
                                    }
                                }
                            });
                    }
                    if let Some(label) = describe_recurrence(task.recurrence.as_deref()) {
                        ui.label(rt(label, 11.0, W::R, t.muted));
                    }
                    ui.add_space(4.0);
                    if toggle_row(ui, t, "Habit", task.is_habit) {
                        let next = !task.is_habit;
                        update_task(app, task.id, "Edited task", |item| item.is_habit = next);
                    }
                    if task.is_habit {
                        ui.label(rt(
                            "Habits stay in your list when done today and are left out of the focus score.",
                            11.0,
                            W::R,
                            t.muted,
                        ));
                    }
                    ui.add_space(4.0);
                    let in_stack = task.planned_for.as_ref() == Some(&today);
                    if button(
                        ui,
                        t,
                        None,
                        if in_stack { "Remove from Stack" } else { "Add to Stack" },
                        Look::Outline,
                        vec2(330.0, 32.0),
                        true,
                    )
                    .clicked()
                    {
                        if in_stack {
                            app.ws.remove_task_from_stack(task.id);
                        } else {
                            let ids: HashSet<TaskId> = [task.id].into_iter().collect();
                            app.ws.add_tasks_to_stack_bulk(&ids, &today);
                        }
                    }
                    if let Some(planned) = &task.planned_for {
                        ui.label(rt(
                            format!("In Stack for {}", format_long_date(planned)),
                            11.0,
                            W::R,
                            t.muted,
                        ));
                    }
                    ui.add_space(4.0);
                    ui.label(rt("Notes", 11.0, W::R, t.muted));
                    let notes_resp = text_area(
                        ui,
                        t,
                        "task-notes",
                        "Task notes",
                        &mut app.ui.task_notes,
                        "Add notes…",
                        330.0,
                        84.0,
                    );
                    if notes_resp.lost_focus() {
                        let current_notes = latest_task(app, task.id).map(|item| item.notes).unwrap_or_else(|| task.notes.clone());
                        if ui.input(|i| i.key_pressed(Key::Escape)) {
                            app.ui.task_notes = current_notes;
                        } else {
                            let next = app.ui.task_notes.clone();
                            update_task(app, task.id, "Edited task", |item| item.notes = next);
                        }
                    }
                    ui.add_space(6.0);
                    let subtasks = sort_subtasks(
                        &app.ws
                            .subtasks
                            .iter()
                            .filter(|item| item.task_id == task.id)
                            .cloned()
                            .collect::<Vec<_>>(),
                    );
                    let completed_subtasks = subtasks.iter().filter(|item| item.completed_at.is_some()).count();
                    ui.horizontal(|ui| {
                        ui.label(rt("Subtasks", 11.0, W::M, t.muted));
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            ui.label(rt(format!("{completed_subtasks}/{}", subtasks.len()), 11.0, W::R, t.muted));
                        });
                    });
                    let mut subtask_actions: Vec<SubtaskAction> = Vec::new();
                    for (index, subtask) in subtasks.iter().enumerate() {
                        ui.horizontal(|ui| {
                            let completed = subtask.completed_at.is_some();
                            let (tick_rect, _) = ui.allocate_exact_size(vec2(18.0, 18.0), Sense::hover());
                            let subtask_label = if completed {
                                format!("Reopen subtask: {}", subtask.title)
                            } else {
                                format!("Complete subtask: {}", subtask.title)
                            };
                            if tick(
                                ui,
                                Rect::from_center_size(tick_rect.center(), vec2(14.0, 14.0)),
                                ("subtask-done", subtask.id),
                                t,
                                completed,
                                &subtask_label,
                            ) {
                                subtask_actions.push(SubtaskAction::Toggle(subtask.id));
                            }
                            let label = format!("Subtask title: {}", subtask.title);
                            let mut buffer = app.ui.subtask_title(subtask.id, &subtask.title).clone();
                            let resp = text_input(
                                ui,
                                t,
                                ("subtask-title", subtask.id),
                                &label,
                                &mut buffer,
                                "Subtask",
                                (ui.available_width() - 100.0).max(90.0),
                                26.0,
                            );
                            app.ui.subtask_titles.insert(subtask.id, buffer.clone());
                            if resp.lost_focus() {
                                if ui.input(|i| i.key_pressed(Key::Escape)) {
                                    app.ui.subtask_titles.insert(subtask.id, subtask.title.clone());
                                } else {
                                    let next = buffer.trim().to_string();
                                    if next.is_empty() {
                                        app.ui.subtask_titles.insert(subtask.id, subtask.title.clone());
                                    } else if next != subtask.title {
                                        subtask_actions.push(SubtaskAction::Rename(subtask.clone(), next));
                                    }
                                }
                            }
                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                if icon_cell(ui, t, I::Trash, 12.0, &format!("Delete subtask: {}", subtask.title)).clicked() {
                                    subtask_actions.push(SubtaskAction::Delete(subtask.id));
                                }
                                let down_label = format!("Move subtask down: {}", subtask.title);
                                let (r, _) = ui.allocate_exact_size(vec2(22.0, 22.0), Sense::hover());
                                if index + 1 < subtasks.len()
                                    && icon_btn(ui, r, ("subtask-down", subtask.id), I::Down, 12.0, t, &down_label).clicked()
                                {
                                    subtask_actions.push(SubtaskAction::Move(subtask.id, MoveDirection::Down));
                                }
                                let up_label = format!("Move subtask up: {}", subtask.title);
                                let (r, _) = ui.allocate_exact_size(vec2(22.0, 22.0), Sense::hover());
                                if index > 0
                                    && icon_btn(ui, r, ("subtask-up", subtask.id), I::Up, 12.0, t, &up_label).clicked()
                                {
                                    subtask_actions.push(SubtaskAction::Move(subtask.id, MoveDirection::Up));
                                }
                            });
                        });
                    }
                    for action in subtask_actions {
                        match action {
                            SubtaskAction::Toggle(id) => {
                                if let Some(subtask) = app.ws.subtasks.iter().find(|item| item.id == id).cloned() {
                                    let completed_at = if subtask.completed_at.is_some() {
                                        None
                                    } else {
                                        Some(sf_core::Timestamp::now())
                                    };
                                    app.ws.save_subtask(
                                        Subtask {
                                            completed_at,
                                            ..subtask
                                        },
                                        "Toggled subtask",
                                    );
                                }
                            }
                            SubtaskAction::Rename(subtask, title) => {
                                app.ws.save_subtask(
                                    Subtask { title, ..subtask },
                                    "Renamed subtask",
                                );
                            }
                            SubtaskAction::Move(id, direction) => {
                                app.ws.move_subtask(task.id, id, direction);
                            }
                            SubtaskAction::Delete(id) => app.ws.delete_subtask(id),
                        }
                    }
                    ui.horizontal(|ui| {
                        icon(ui.painter(), I::Plus, ui.cursor().min + vec2(7.0, 10.0), 12.0, t.muted);
                        let resp = text_input(
                            ui,
                            t,
                            "new-subtask",
                            "Add subtask",
                            &mut app.ui.new_subtask_title,
                            "Add subtask...",
                            (ui.available_width() - 8.0).max(100.0),
                            28.0,
                        );
                        if resp.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)) {
                            let title = app.ui.new_subtask_title.trim().to_string();
                            app.ui.new_subtask_title.clear();
                            if !title.is_empty() {
                                app.ws.add_subtask(task.id, &title);
                            }
                        } else if (resp.has_focus() || resp.lost_focus()) && ui.input(|i| i.key_pressed(Key::Escape)) {
                            app.ui.new_subtask_title.clear();
                        }
                    });
                    if button(ui, t, Some(I::Plus), "Add subtask", Look::Outline, vec2(330.0, 28.0), true).clicked() {
                        let title = app.ui.new_subtask_title.trim().to_string();
                        if !title.is_empty() {
                            app.ui.new_subtask_title.clear();
                            app.ws.add_subtask(task.id, &title);
                        }
                    }
                    ui.add_space(8.0);
                    if button(ui, t, Some(I::Trash), "Delete task", Look::Danger, vec2(330.0, 32.0), true).clicked() {
                        let ids: HashSet<TaskId> = [task.id].into_iter().collect();
                        app.ws.delete_tasks_bulk(&ids);
                        app.ui.close_task_detail();
                        app.ui.toast("Deleted task.");
                    }
                });
        });
}

enum SubtaskAction {
    Toggle(sf_core::SubtaskId),
    Rename(Subtask, String),
    Move(sf_core::SubtaskId, MoveDirection),
    Delete(sf_core::SubtaskId),
}

fn draw_meta(painter: &Painter, center_y: f32, meta_x: &mut f32, text: &str, col: Color32, max: f32) {
    let g = painter.layout_no_wrap(text.to_string(), font(11.0, W::R), col);
    let w = g.size().x.min(max);
    *meta_x -= w + 12.0;
    let clipped = cut(painter, text, font(11.0, W::R), col, max, 1);
    let h = clipped.size().y;
    painter.galley(pos2(*meta_x, center_y - h / 2.0), clipped, col);
}

fn parse_interval_input(text: &str) -> Option<u32> {
    let parsed = text.trim().parse::<f64>().ok()?;
    if !parsed.is_finite() || parsed < 1.0 {
        return None;
    }
    Some(parsed.round().min(52.0) as u32)
}

fn build_rule(
    frequency: RecurrenceFrequency,
    interval: u32,
    weekdays: Option<Vec<u8>>,
    count: Option<u32>,
) -> String {
    sf_core::build_recurrence(&RecurrenceInput {
        frequency,
        interval,
        weekdays,
        count,
    })
}
