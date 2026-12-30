//! Goal dialogs and the shared goal action menu.

use eframe::egui::*;
use sf_core::{Goal, GoalKind, MoveDirection};

use crate::app::SfApp;
use crate::icons::{goal_icon, icon, I};
use crate::state::{GoalDialogMode, GoalDialogState};
use crate::theme::{resolve_goal_colors, Theme, GOAL_COLOR_IDS, W};
use crate::widgets::*;
use crate::icons::GOAL_ICON_IDS;

pub fn goal_noun(kind: GoalKind) -> &'static str {
    if kind == GoalKind::Support {
        "support area"
    } else {
        "goal"
    }
}

impl SfApp {
    pub fn open_goal_menu(&mut self, ui: &mut Ui, t: &Theme, goal: &Goal, can_up: bool, can_down: bool) {
        if goal.kind == GoalKind::Inbox {
            return;
        }
        let noun = goal_noun(goal.kind);
        let id = goal.id;
        let trigger_label = format!("Goal actions: {}", goal.name);
        let (trigger_rect, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
        let trigger = icon_btn(
            ui,
            trigger_rect,
            ("goal-menu", id),
            I::Dots,
            16.0,
            t,
            &trigger_label,
        );
        popup(ui, &trigger, "goal-menu", |ui| {
            ui.set_min_width(210.0);
            if menu_item(ui, t, I::Edit, &format!("Edit {noun}"), "", false, false) {
                self.ui.goal_dialog = Some(GoalDialogState::edit(goal));
                ui.close_menu();
            }
            if menu_item(ui, t, I::Copy, &format!("Duplicate {noun}"), "", false, false) {
                self.ui.duplicate_goal_target = Some(goal.clone());
                self.ui.duplicate_include_milestones = true;
                self.ui.duplicate_include_tasks = true;
                ui.close_menu();
            }
            if menu_item_full(ui, t, Some(I::Up), "Move up", "", false, false, can_up) {
                self.ws.move_goal(id, MoveDirection::Up);
                ui.close_menu();
            }
            if menu_item_full(ui, t, Some(I::Down), "Move down", "", false, false, can_down) {
                self.ws.move_goal(id, MoveDirection::Down);
                ui.close_menu();
            }
            if goal.completed_at.is_some() {
                if menu_item(ui, t, I::Refresh, &format!("Reopen {noun}"), "", false, false) {
                    self.ws.set_goal_completed(id, false);
                    self.ui.toast(format!("Reopened “{}”", goal.name));
                    ui.close_menu();
                }
            } else if menu_item(ui, t, I::Circled, &format!("Complete {noun}"), "", false, false) {
                self.ws.set_goal_completed(id, true);
                self.ui.toast(format!("Completed “{}”", goal.name));
                ui.close_menu();
            }
            if menu_item(ui, t, I::Archive, &format!("Archive {noun}"), "", false, false) {
                self.ws.set_goal_archived(id, true);
                self.ui.toast(format!("Archived “{}”", goal.name));
                ui.close_menu();
            }
            if menu_item(ui, t, I::Trash, &format!("Delete {noun}"), "", true, false) {
                self.ui.delete_goal_target = Some(goal.clone());
                ui.close_menu();
            }
        });
    }

    pub fn render_goal_dialogs(&mut self, ctx: &Context, t: &Theme) {
        self.render_goal_dialog(ctx, t);
        self.render_duplicate_goal_dialog(ctx, t);
        self.render_delete_goal_dialog(ctx, t);
    }

    fn render_goal_dialog(&mut self, ctx: &Context, t: &Theme) {
        let Some(mut dialog) = self.ui.goal_dialog.clone() else {
            return;
        };
        let noun = goal_noun(dialog.kind);
        let title = match &dialog.mode {
            GoalDialogMode::Edit(_) => format!("Edit {noun}"),
            GoalDialogMode::Create(_) => format!("New {noun}"),
        };
        let mut close = false;
        let mut submit = false;
        let modal = Modal::new(Id::new("goal-dialog")).frame(modal_frame(t)).show(ctx, |ui| {
            ui.set_width(420.0);
            ui.label(rt(title.clone(), 18.0, W::S, t.fg));
            ui.add_space(6.0);
            ui.label(rt("Name", 11.0, W::R, t.muted));
            let resp = text_input(ui, t, "goal-name", "Goal name", &mut dialog.name, "Goal name", 380.0, 36.0);
            if dialog.focus_name {
                resp.request_focus();
                dialog.focus_name = false;
            }
            if resp.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)) {
                submit = true;
            }
            ui.add_space(4.0);
            ui.label(rt("Kind", 11.0, W::R, t.muted));
            ui.horizontal(|ui| {
                if button(
                    ui,
                    t,
                    None,
                    "Season goal",
                    if dialog.kind == GoalKind::Season { Look::Primary } else { Look::Outline },
                    vec2(120.0, 30.0),
                    true,
                )
                .clicked()
                {
                    dialog.kind = GoalKind::Season;
                }
                if button(
                    ui,
                    t,
                    None,
                    "Support area",
                    if dialog.kind == GoalKind::Support { Look::Primary } else { Look::Outline },
                    vec2(120.0, 30.0),
                    true,
                )
                .clicked()
                {
                    dialog.kind = GoalKind::Support;
                }
            });
            ui.add_space(4.0);
            ui.label(rt("Color", 11.0, W::R, t.muted));
            ui.horizontal_wrapped(|ui| {
                for color_id in GOAL_COLOR_IDS {
                    let colors = resolve_goal_colors(Some(color_id), false);
                    let (rect, _) = ui.allocate_exact_size(vec2(28.0, 28.0), Sense::hover());
                    let r = ui.interact(
                        rect,
                        ui.id().with(("goal-color", color_id)),
                        Sense::click(),
                    );
                    let selected = dialog.color == color_id;
                    ui.painter().circle_filled(rect.center(), if selected { 12.0 } else { 11.0 }, colors.line_color);
                    if selected {
                        ui.painter().circle_stroke(rect.center(), 13.0, Stroke::new(2.0, t.fg));
                    }
                    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, format!("Color {color_id}")));
                    if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                        dialog.color = color_id.to_string();
                    }
                }
            });
            ui.add_space(4.0);
            ui.label(rt("Icon", 11.0, W::R, t.muted));
            let mut clicked_icon: Option<String> = None;
            ui.horizontal_wrapped(|ui| {
                for icon_id in GOAL_ICON_IDS {
                    let (rect, _) = ui.allocate_exact_size(vec2(32.0, 32.0), Sense::hover());
                    let r = ui.interact(rect, ui.id().with(("goal-icon", icon_id)), Sense::click());
                    let selected = dialog.icon == icon_id;
                    ui.painter().rect(
                        rect,
                        8,
                        if selected { t.selected } else if r.hovered() { t.hover } else { t.card },
                        Stroke::new(1.0, if selected { t.fg } else { t.border }),
                        StrokeKind::Inside,
                    );
                    icon(
                        ui.painter(),
                        goal_icon(icon_id),
                        rect.center(),
                        16.0,
                        if selected { t.fg } else { t.muted },
                    );
                    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, format!("Icon {icon_id}")));
                    if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                        clicked_icon = Some(icon_id.to_string());
                    }
                }
            });
            if let Some(icon_id) = clicked_icon {
                dialog.icon = icon_id;
            }
            ui.add_space(8.0);
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let can_save = !dialog.name.trim().is_empty();
                if button(ui, t, None, "Save", Look::Primary, vec2(72.0, 32.0), can_save).clicked() && can_save {
                    submit = true;
                }
                if button(ui, t, None, "Cancel", Look::Outline, vec2(80.0, 32.0), true).clicked() {
                    close = true;
                }
            });
        });
        if modal.should_close() {
            close = true;
        }
        if submit {
            let name = dialog.name.trim().to_string();
            if !name.is_empty() {
                match &dialog.mode {
                    GoalDialogMode::Edit(original) => {
                        let updated = Goal {
                            name: name.clone(),
                            kind: dialog.kind,
                            color: dialog.color.clone(),
                            icon: dialog.icon.clone(),
                            ..original.clone()
                        };
                        self.ws.save_goal(updated, &format!("Updated “{name}”"));
                        self.ui.toast(format!("Updated “{name}”"));
                    }
                    GoalDialogMode::Create(_) => {
                        self.ws.create_goal_from_draft(
                            &name,
                            dialog.kind,
                            &dialog.color,
                            &dialog.icon,
                        );
                        let label = if dialog.kind == GoalKind::Season {
                            "season goal"
                        } else {
                            "support area"
                        };
                        self.ui.toast(format!("Added {label} “{name}”"));
                    }
                }
                close = true;
            }
        }
        if close {
            self.ui.goal_dialog = None;
        } else {
            self.ui.goal_dialog = Some(dialog);
        }
    }

    fn render_duplicate_goal_dialog(&mut self, ctx: &Context, t: &Theme) {
        let Some(goal) = self.ui.duplicate_goal_target.clone() else {
            return;
        };
        let noun = goal_noun(goal.kind);
        let mut close = false;
        let mut duplicate = false;
        let mut include_milestones = self.ui.duplicate_include_milestones;
        let mut include_tasks = self.ui.duplicate_include_tasks;
        let modal = Modal::new(Id::new("duplicate-goal")).frame(modal_frame(t)).show(ctx, |ui| {
            ui.set_width(400.0);
            ui.label(rt(format!("Duplicate {noun}?"), 18.0, W::S, t.fg));
            ui.label(rt(
                format!(
                    "Creates “{} copy”. Completed tasks and dates don't carry over.",
                    goal.name
                ),
                12.0,
                W::R,
                t.muted,
            ));
            ui.add_space(6.0);
            if toggle_row(ui, t, "Include milestones", include_milestones) {
                include_milestones = !include_milestones;
            }
            if toggle_row(ui, t, "Include tasks", include_tasks) {
                include_tasks = !include_tasks;
            }
            ui.add_space(8.0);
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if button(ui, t, None, "Duplicate", Look::Primary, vec2(90.0, 32.0), true).clicked() {
                    duplicate = true;
                }
                if button(ui, t, None, "Cancel", Look::Outline, vec2(80.0, 32.0), true).clicked() {
                    close = true;
                }
            });
        });
        if modal.should_close() {
            close = true;
        }
        self.ui.duplicate_include_milestones = include_milestones;
        self.ui.duplicate_include_tasks = include_tasks;
        if duplicate {
            self.ws
                .duplicate_goal_action(&goal, include_milestones, include_tasks);
            self.ui.toast(format!("Duplicated “{}”", goal.name));
            close = true;
        }
        if close {
            self.ui.duplicate_goal_target = None;
        }
    }

    fn render_delete_goal_dialog(&mut self, ctx: &Context, t: &Theme) {
        let Some(goal) = self.ui.delete_goal_target.clone() else {
            return;
        };
        let noun = goal_noun(goal.kind);
        let task_count = self
            .ws
            .tasks
            .iter()
            .filter(|task| task.goal_id == Some(goal.id))
            .count();
        let milestone_count = self
            .ws
            .milestones
            .iter()
            .filter(|milestone| milestone.goal_id == goal.id)
            .count();
        let has_children = task_count > 0 || milestone_count > 0;
        let mut close = false;
        let mut delete = false;
        let mut archive = false;
        let modal = Modal::new(Id::new("delete-goal")).frame(modal_frame(t)).show(ctx, |ui| {
            ui.set_width(420.0);
            ui.label(rt(format!("Delete {noun}?"), 18.0, W::S, t.fg));
            if has_children {
                ui.label(rt(
                    format!(
                        "“{}” has {} {} and {} {}. Its tasks move to Inbox and its milestones are deleted.",
                        goal.name,
                        task_count,
                        if task_count == 1 { "task" } else { "tasks" },
                        milestone_count,
                        if milestone_count == 1 { "milestone" } else { "milestones" },
                    ),
                    12.0,
                    W::R,
                    t.muted,
                ));
            } else {
                ui.label(rt(
                    format!("Delete “{}”? This cannot be undone.", goal.name),
                    12.0,
                    W::R,
                    t.muted,
                ));
            }
            ui.add_space(8.0);
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if button(
                    ui,
                    t,
                    None,
                    if has_children { "Delete anyway" } else { "Delete" },
                    Look::Danger,
                    vec2(if has_children { 110.0 } else { 76.0 }, 32.0),
                    true,
                )
                .clicked()
                {
                    delete = true;
                }
                if !goal.archived
                    && button(ui, t, None, "Archive", Look::Outline, vec2(80.0, 32.0), true).clicked()
                {
                    archive = true;
                }
                if button(ui, t, None, "Cancel", Look::Outline, vec2(80.0, 32.0), true).clicked() {
                    close = true;
                }
            });
        });
        if modal.should_close() {
            close = true;
        }
        if delete {
            self.ws.delete_goal_action(goal.id);
            if self.ui.selected_goal_id == Some(goal.id) {
                self.ui.selected_goal_id = None;
            }
            self.ui.toast(format!("Deleted “{}”", goal.name));
            close = true;
        } else if archive {
            self.ws.set_goal_archived(goal.id, true);
            self.ui.toast(format!("Archived “{}”", goal.name));
            close = true;
        }
        if close {
            self.ui.delete_goal_target = None;
        }
    }
}
