//! The eframe application shell: top bar, nav rail, routes, global shortcuts
//! and dialogs.

use eframe::egui::*;
use sf_core::{
    active_season, add_days, today_key, GoalKind, MemoryStorageAdapter, Timestamp, Workspace,
};
use std::collections::HashSet;

use crate::calendar;
use crate::icons::{icon, I};
use crate::season;
use crate::state::{now_secs, Route, SeasonFlow, UiState};
use crate::tasks;
use crate::theme::{apply, install_fonts, Theme, W};
use crate::widgets::*;

pub struct SfApp {
    pub ws: Workspace,
    pub ui: UiState,
    pub fonts_installed: bool,
    pub ctx: Option<Context>,
    pub live_today: bool,
}

impl SfApp {
    pub fn new(ws: Workspace) -> Self {
        let today = ws.today.clone();
        Self {
            ws,
            ui: UiState::new(today),
            fonts_installed: false,
            ctx: None,
            live_today: false,
        }
    }

    pub fn with_live_today(mut self) -> Self {
        self.live_today = true;
        self.ws.clock = std::sync::Arc::new(sf_core::SystemClock);
        self
    }

    pub fn refresh_today(&mut self) {
        if !self.live_today {
            return;
        }
        let today = self.ws.clock.today();
        if today != self.ws.today {
            let previous = self.ws.today.clone();
            self.ws.today = today.clone();
            if self.ui.current_date == previous {
                self.ui.current_date = today;
            }
        }
    }

    pub fn last_ctx(&self) -> &Context {
        self.ctx.as_ref().expect("show() sets the egui context")
    }

    pub fn with_memory() -> Self {
        let today = today_key();
        let store = sf_core::create_local_store(MemoryStorageAdapter::new());
        let _ = sf_core::seed_sample_data(&store, &today, &Timestamp::now());
        let ws = Workspace::open(store, today).expect("workspace opens");
        Self::new(ws)
    }

    pub fn toast(&mut self, text: impl Into<String>) {
        self.ui.toast(text);
    }

    pub fn show(&mut self, ctx: &Context) {
        self.ctx = Some(ctx.clone());
        self.refresh_today();
        if !self.fonts_installed {
            install_fonts(ctx);
            self.fonts_installed = true;
            ctx.request_repaint();
            return;
        }
        let t = Theme::new(self.ui.dark);
        apply(ctx, &t);
        self.ui.hour_height = self.ws.calendar_settings.hour_height as f32;
        self.refresh_hover_from_pointer(ctx);
        self.handle_global_shortcuts(ctx);
        self.ui.hit_all_day.clear();
        self.ui.hit_all_day_blocks.clear();
        self.ui.hit_stack.clear();
        self.ui.hit_blocks.clear();
        self.ui.hit_columns.clear();
        self.ui.grid_clip = None;
        self.ui.hovered_block = None;
        self.ui.hovered_slot = None;
        self.ui.hovered_stack_task_id = None;
        if self.ui.route != Route::Tasks && self.ui.task_synced.is_some() {
            self.ui.reset_task_detail_sync();
        }
        self.render_shell(ctx, &t);
        self.render_shortcuts_help(ctx, &t);
        calendar::render_scope_dialog(self, ctx, &t);
        self.render_goal_dialogs(ctx, &t);
        season::render_season_flows(self, ctx, &t);
        if let Some(error) = self.ws.take_error() {
            self.ui.toast(format!("Couldn't save that change: {error}"));
        }
        self.render_toast(ctx, &t);
        if let Some(toast) = &self.ui.toast {
            let remaining = (toast.until - now_secs()).max(0.05);
            ctx.request_repaint_after(std::time::Duration::from_secs_f64(remaining));
        }
        self.ui.text_focus = ctx.memory(|memory| memory.focused().is_some());
    }

    fn refresh_hover_from_pointer(&mut self, ctx: &Context) {
        self.ui.hovered_block = None;
        self.ui.hovered_slot = None;
        self.ui.hovered_stack_task_id = None;
        let Some(pointer) = ctx.input(|i| i.pointer.hover_pos()) else {
            return;
        };
        if let Some((task_id, _)) = self.ui.hit_stack.iter().find(|(_, rect)| rect.contains(pointer)) {
            self.ui.hovered_stack_task_id = Some(*task_id);
        }
        if let Some((block_id, date, _)) = self
            .ui
            .hit_all_day_blocks
            .iter()
            .find(|(_, _, rect)| rect.contains(pointer))
        {
            self.ui.hovered_block = Some((*block_id, date.clone()));
        } else if self.ui.grid_clip.is_some_and(|clip| clip.contains(pointer)) {
            if let Some((block_id, date, _)) = self
                .ui
                .hit_blocks
                .iter()
                .find(|(_, _, rect)| rect.contains(pointer))
            {
                self.ui.hovered_block = Some((*block_id, date.clone()));
            }
        }
        if self.ui.grid_clip.is_some_and(|clip| clip.contains(pointer)) {
            if let Some((date, column)) = self
                .ui
                .hit_columns
                .iter()
                .find(|(_, rect)| rect.contains(pointer))
            {
                let hour_height = self.ui.hour_height.max(1.0);
                let raw = ((pointer.y - column.top()) / hour_height) * 60.0;
                let snapped = (raw / 15.0).round() * 15.0;
                self.ui.hovered_slot = Some((date.clone(), snapped.clamp(0.0, 1440.0) as f64));
            }
        }
    }

    fn render_shell(&mut self, ctx: &Context, t: &Theme) {
        TopBottomPanel::top("topbar")
            .exact_height(44.0)
            .frame(Frame::new().fill(t.bg))
            .show(ctx, |ui| {
                self.render_top_bar(ui, t);
            });
        CentralPanel::default()
            .frame(Frame::new().fill(t.bg).inner_margin(Margin::same(0)))
            .show(ctx, |ui| {
                let body_size = ui.available_size();
                ui.allocate_ui_with_layout(body_size, Layout::left_to_right(Align::Min), |ui| {
                    ui.set_min_size(body_size);
                    ui.add_space(8.0);
                    self.render_nav_rail(ui, t);
                    ui.add_space(8.0);
                    let available = ui.available_size();
                    ui.allocate_ui_with_layout(available, Layout::top_down(Align::Min), |ui| {
                        ui.set_min_size(available);
                        match self.ui.route {
                            Route::Calendar => calendar::calendar_page(self, ui, t),
                            Route::Tasks => tasks::tasks_page(self, ui, t),
                            Route::Season => season::season_page(self, ui, t),
                            Route::Toolkit => placeholder_page(ui, t, "Toolkit", "Extensions, loops and integrations land in a later Rust slice."),
                            Route::Journal => placeholder_page(ui, t, "Journal", "Journal entries land in a later Rust slice."),
                        }
                    });
                });
            });
    }

    fn render_top_bar(&mut self, ui: &mut Ui, t: &Theme) {
        let rect = ui.max_rect();
        ui.allocate_ui_with_layout(rect.size(), Layout::left_to_right(Align::Center), |ui| {
            ui.add_space(8.0);
            let toggle_label = if self.ui.rail_collapsed {
                "Expand navigation"
            } else {
                "Collapse navigation"
            };
            let (btn_rect, _) = ui.allocate_exact_size(vec2(32.0, 32.0), Sense::hover());
            if icon_btn(
                ui,
                btn_rect,
                "rail-toggle",
                if self.ui.rail_collapsed { I::Expand } else { I::Sidebar },
                18.0,
                t,
                toggle_label,
            )
            .clicked()
            {
                self.ui.rail_collapsed = !self.ui.rail_collapsed;
            }
            let available = ui.available_width();
            ui.allocate_ui_with_layout(vec2(available, 44.0), Layout::left_to_right(Align::Center), |ui| {
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.add_space(8.0);
                    let score = self.ws.focus_score(&self.ui.current_date);
                    let score_trigger = header_icon_button(ui, t, "focus-score", I::Bolt, "Focus score");
                    popup(ui, &score_trigger, "focus-score-pop", |ui| {
                        ui.set_width(260.0);
                        ui.horizontal(|ui| {
                            ui.label(rt("Focus score", 12.0, W::M, t.fg));
                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                ui.label(rt(format!("{}%", score.score), 18.0, W::S, t.fg));
                            });
                        });
                        progress(ui, t, score.fraction, 240.0, 6.0);
                        let remaining = score.detail.total_blocks.saturating_sub(score.detail.completed_blocks);
                        ui.label(rt(
                            format!(
                                "{} of {} planned minutes done",
                                score.detail.completed_minutes, score.detail.total_minutes
                            ),
                            11.0,
                            W::R,
                            t.muted,
                        ));
                        ui.label(rt(
                            format!(
                                "{} {} completed · {} remaining",
                                score.detail.completed_blocks,
                                if score.detail.completed_blocks == 1 { "task" } else { "tasks" },
                                remaining
                            ),
                            11.0,
                            W::R,
                            t.muted,
                        ));
                    });
                    let mobile = header_icon_button(ui, t, "mobile", I::Mobile, "Download mobile app");
                    popup(ui, &mobile, "mobile-pop", |ui| {
                        ui.set_min_width(200.0);
                        ui.label(rt("Download mobile app", 11.0, W::M, t.muted));
                        if menu_item(ui, t, I::Mobile, "iPhone", "", false, false) {
                            self.ui.toast("The iOS companion lands in GTD-276.");
                            ui.close_menu();
                        }
                        if menu_item(ui, t, I::Mobile, "Android", "", false, false) {
                            self.ui.toast("The Android companion lands in GTD-278.");
                            ui.close_menu();
                        }
                    });
                    let help = header_icon_button(ui, t, "help", I::Help, "Help us improve");
                    popup(ui, &help, "help-pop", |ui| {
                        ui.set_min_width(220.0);
                        ui.label(rt("Help us improve", 11.0, W::M, t.muted));
                        if menu_item(ui, t, I::Spark, "Replay walkthrough", "", false, false) {
                            self.ui.toast("Walkthrough lands in a later Rust slice.");
                            ui.close_menu();
                        }
                        if menu_item(ui, t, I::Keys, "Keyboard shortcuts", "", false, false) {
                            self.ui.shortcuts_help_open = true;
                            ui.close_menu();
                        }
                        if menu_item(ui, t, I::Spark, "Request a feature", "", false, false) {
                            self.ui.toast("Thanks — feedback stays local in the clone.");
                            ui.close_menu();
                        }
                        if menu_item(ui, t, I::Flag, "Report a bug", "", false, false) {
                            self.ui.toast("Thanks — feedback stays local in the clone.");
                            ui.close_menu();
                        }
                        if menu_item(ui, t, I::Chat, "Ask a question", "", false, false) {
                            self.ui.toast("Thanks — feedback stays local in the clone.");
                            ui.close_menu();
                        }
                    });
                    let kickoff_label = "Kick off your Season";
                    if button(ui, t, None, kickoff_label, Look::Primary, vec2(0.0, 32.0), true).clicked() {
                        self.ui.route = Route::Season;
                        self.ws.ensure_season_plan();
                        self.ui.season_flow = Some(SeasonFlow::Plan);
                    }
                });
            });
        });
        let seg_rect = Rect::from_center_size(pos2(rect.center().x, rect.center().y), vec2(220.0, 32.0));
        let mut seg_ui = ui.new_child(
            UiBuilder::new()
                .max_rect(seg_rect)
                .layout(Layout::left_to_right(Align::Center)),
        );
        let options = [
            ("Day", self.ui.view == CalendarViewKind::Day),
            ("Week", self.ui.view == CalendarViewKind::Week),
            ("Month", self.ui.view == CalendarViewKind::Month),
        ];
        if let Some(index) = segmented(&mut seg_ui, t, "Calendar view", &options, 32.0) {
            self.ui.view = match index {
                0 => CalendarViewKind::Day,
                1 => CalendarViewKind::Week,
                _ => CalendarViewKind::Month,
            };
            self.ui.route = Route::Calendar;
        }
    }

    fn render_nav_rail(&mut self, ui: &mut Ui, t: &Theme) {
        let height = ui.available_height() - 8.0;
        let width = if self.ui.rail_collapsed { 56.0 } else { self.ui.rail_width };
        let frame = Frame::new()
            .fill(t.card)
            .stroke(Stroke::new(1.0, t.border))
            .corner_radius(12)
            .inner_margin(8);
        let outer = ui.allocate_ui_with_layout(vec2(width, height), Layout::top_down(Align::Min), |ui| {
            frame.show(ui, |ui| {
                ui.set_min_size(vec2(width - 16.0, height - 16.0));
                ui.set_max_width(width - 16.0);
                self.render_nav_contents(ui, t);
            });
        });
        let _ = outer;
    }

    fn render_nav_contents(&mut self, ui: &mut Ui, t: &Theme) {
        let collapsed = self.ui.rail_collapsed;
        let nav_items = [
            (Route::Season, "Season", I::Compass),
            (Route::Toolkit, "Toolkit", I::Toolbox),
            (Route::Tasks, "Tasks", I::Task),
            (Route::Journal, "Journal", I::Book),
        ];
        for (route, label, icon_id) in nav_items {
            let active = self.ui.route == route;
            let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 32.0), Sense::hover());
            let r = ui.interact(rect, ui.id().with(("nav", label)), Sense::click());
            if active || r.hovered() {
                ui.painter().rect_filled(rect, 8, t.selected);
            }
            let icon_x = if collapsed { rect.center().x } else { rect.left() + 16.0 };
            icon(
                ui.painter(),
                icon_id,
                pos2(icon_x, rect.center().y),
                16.0,
                if active { t.fg } else { t.muted },
            );
            if route == Route::Season {
                ui.painter().circle_filled(
                    pos2(icon_x + 8.0, rect.center().y - 7.0),
                    3.0,
                    t.coach,
                );
            }
            if !collapsed {
                put_cut(
                    ui.painter(),
                    pos2(rect.left() + 30.0, rect.center().y),
                    label,
                    12.0,
                    if active { W::S } else { W::M },
                    if active { t.fg } else { t.fg },
                    rect.width() - 36.0,
                );
            }
            r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, label));
            if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                self.ui.route = route;
                self.ui.season_flow = None;
            }
        }
        ui.add_space(4.0);
        let rail_scroll_height = (ui.available_height() - 40.0).max(80.0);
        ScrollArea::vertical()
            .id_salt("rail-scroll")
            .auto_shrink([false, false])
            .max_height(rail_scroll_height)
            .show(ui, |ui| {
                self.render_goal_group(ui, t, GoalKind::Season, "Season goals", "New goal");
                ui.add_space(8.0);
                self.render_goal_group(ui, t, GoalKind::Support, "Support areas", "New support area");
            });
        ui.horizontal(|ui| {
            let display_name = if self.ws.app_settings.profile.display_name.trim().is_empty() {
                "Friend".to_string()
            } else {
                self.ws.app_settings.profile.display_name.trim().to_string()
            };
            ui.horizontal(|ui| {
                if !collapsed {
                    let settings_label = "Settings";
                    let (rect, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                    if icon_btn(ui, rect, "nav-settings", I::Gear, 16.0, t, settings_label).clicked() {
                        self.ui.toast("Settings land in a later Rust slice.");
                    }
                }
                let user_label = format!("Menu — {display_name}");
                let (rect, _) = ui.allocate_exact_size(vec2(if collapsed { 40.0 } else { ui.available_width() }, 32.0), Sense::hover());
                let r = ui.interact(rect, ui.id().with("user-menu"), Sense::click());
                if r.hovered() {
                    ui.painter().rect_filled(rect, 16, t.hover);
                }
                let initials: String = display_name
                    .split_whitespace()
                    .take(2)
                    .filter_map(|part| part.chars().next())
                    .collect::<String>()
                    .to_uppercase();
                let avatar = Rect::from_center_size(pos2(rect.left() + 14.0, rect.center().y), vec2(28.0, 28.0));
                ui.painter().circle_filled(avatar.center(), 14.0, t.surface3);
                put(
                    ui.painter(),
                    avatar.center(),
                    Align2::CENTER_CENTER,
                    if initials.is_empty() { "F" } else { &initials },
                    11.0,
                    W::M,
                    t.fg,
                );
                if !collapsed {
                    put_cut(
                        ui.painter(),
                        pos2(rect.left() + 36.0, rect.center().y),
                        &display_name,
                        12.0,
                        W::M,
                        t.fg,
                        rect.width() - 40.0,
                    );
                }
                r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &user_label));
                let r = r.on_hover_cursor(CursorIcon::PointingHand);
                popup(ui, &r, "user-pop", |ui| {
                    ui.set_min_width(220.0);
                    ui.label(rt(&display_name, 12.0, W::M, t.fg));
                    let email = if self.ws.app_settings.profile.email.trim().is_empty() {
                        "Local-first · no account".to_string()
                    } else {
                        self.ws.app_settings.profile.email.trim().to_string()
                    };
                    ui.label(rt(email, 11.0, W::R, t.muted));
                    ui.separator();
                    if menu_item(ui, t, I::Book, "Brain dump", "", false, false) {
                        self.ui.route = Route::Journal;
                        self.ui.toast("Brain dump lands in a later Rust slice.");
                        ui.close_menu();
                    }
                    if menu_item(ui, t, I::Task, "Import tasks", "", false, false) {
                        self.ui.toast("Import tasks lands in a later Rust slice.");
                        ui.close_menu();
                    }
                    if menu_item(ui, t, I::Compass, "Replay walkthrough", "", false, false) {
                        self.ui.toast("Walkthrough lands in a later Rust slice.");
                        ui.close_menu();
                    }
                    if menu_item(ui, t, I::Keys, "Keyboard shortcuts", "", false, false) {
                        self.ui.shortcuts_help_open = true;
                        ui.close_menu();
                    }
                    ui.separator();
                    ui.label(rt("Appearance", 11.0, W::M, t.muted));
                    let theme_label = if self.ui.dark {
                        "Switch to light theme"
                    } else {
                        "Switch to dark theme"
                    };
                    if menu_item(ui, t, if self.ui.dark { I::Sun } else { I::Moon }, theme_label, "", false, false) {
                        self.ui.dark = !self.ui.dark;
                        ui.close_menu();
                    }
                    if menu_item(ui, t, I::Gear, "Settings", "", false, false) {
                        self.ui.toast("Settings land in a later Rust slice.");
                        ui.close_menu();
                    }
                });
            });
        });
    }

    fn render_goal_group(&mut self, ui: &mut Ui, t: &Theme, kind: GoalKind, label: &str, add_label: &str) {
        let collapsed = self.ui.rail_collapsed;
        let group_collapsed = if kind == GoalKind::Season {
            self.ui.rail_season_collapsed
        } else {
            self.ui.rail_support_collapsed
        };
        if collapsed {
            ui.add_space(4.0);
            let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 1.0), Sense::hover());
            ui.painter().rect_filled(rect, 0, t.border);
        } else {
            ui.horizontal(|ui| {
                let arrow = if group_collapsed { I::Right } else { I::Down };
                let (rect, _) = ui.allocate_exact_size(vec2(90.0, 22.0), Sense::hover());
                let r = ui.interact(rect, ui.id().with(("goal-group", label)), Sense::click());
                icon(ui.painter(), arrow, pos2(rect.left() + 6.0, rect.center().y), 11.0, t.muted);
                put(
                    ui.painter(),
                    pos2(rect.left() + 16.0, rect.center().y),
                    Align2::LEFT_CENTER,
                    label,
                    11.0,
                    W::M,
                    t.muted,
                );
                r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, label));
                if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                    if kind == GoalKind::Season {
                        self.ui.rail_season_collapsed = !self.ui.rail_season_collapsed;
                    } else {
                        self.ui.rail_support_collapsed = !self.ui.rail_support_collapsed;
                    }
                }
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    let (plus_rect, _) = ui.allocate_exact_size(vec2(22.0, 22.0), Sense::hover());
                    if icon_btn(ui, plus_rect, ("add-goal", label), I::Plus, 13.0, t, add_label).clicked() {
                        self.ui.adding_goal_kind = Some(kind);
                        self.ui.new_goal_name.clear();
                        self.ui.new_goal_focus = true;
                        if kind == GoalKind::Season {
                            self.ui.rail_season_collapsed = false;
                        } else {
                            self.ui.rail_support_collapsed = false;
                        }
                    }
                    if group_collapsed {
                        let count = self
                            .ws
                            .goals
                            .iter()
                            .filter(|goal| {
                                !goal.archived
                                    && (self.ui.show_completed_goals || goal.completed_at.is_none())
                                    && (kind == GoalKind::Support
                                        && (goal.kind == GoalKind::Support || goal.kind == GoalKind::Inbox)
                                        || goal.kind == kind)
                            })
                            .count();
                        ui.label(rt(count.to_string(), 11.0, W::R, t.muted));
                    }
                });
            });
        }
        let goals = self.visible_rail_goals(kind);
        if !group_collapsed || collapsed {
            for goal in goals {
                let active = self.ui.selected_goal_id == Some(goal.id);
                let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 32.0), Sense::hover());
                let r = ui.interact(rect, ui.id().with(("rail-goal", goal.id)), Sense::click());
                if active || r.hovered() {
                    ui.painter().rect_filled(rect, 8, t.selected);
                }
                let colors = crate::theme::resolve_goal_colors(Some(&goal.color), t.dark);
                let icon_x = if collapsed { rect.center().x } else { rect.left() + 16.0 };
                icon(
                    ui.painter(),
                    crate::icons::goal_icon(&goal.icon),
                    pos2(icon_x, rect.center().y),
                    16.0,
                    colors.line_color,
                );
                if !collapsed {
                    put_cut(
                        ui.painter(),
                        pos2(rect.left() + 30.0, rect.center().y),
                        &goal.name,
                        12.0,
                        W::M,
                        t.fg,
                        rect.width() - 36.0,
                    );
                }
                r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &goal.name));
                if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                    self.ui.selected_goal_id = if active { None } else { Some(goal.id) };
                    self.ui.route = Route::Calendar;
                }
            }
        }
        if self.ui.adding_goal_kind == Some(kind) && !collapsed {
            let resp = text_input(
                ui,
                t,
                ("new-goal", label),
                add_label,
                &mut self.ui.new_goal_name,
                add_label,
                ui.available_width(),
                30.0,
            );
            if self.ui.new_goal_focus {
                resp.request_focus();
                self.ui.new_goal_focus = false;
            }
            if resp.lost_focus() {
                if ui.input(|i| i.key_pressed(Key::Escape)) {
                    self.ui.adding_goal_kind = None;
                    self.ui.new_goal_name.clear();
                } else if !self.ui.new_goal_name.trim().is_empty() {
                    self.commit_new_goal(kind);
                } else {
                    self.ui.adding_goal_kind = None;
                    self.ui.new_goal_name.clear();
                }
            }
        }
    }

    fn visible_rail_goals(&self, kind: GoalKind) -> Vec<sf_core::Goal> {
        let mut goals: Vec<sf_core::Goal> = self
            .ws
            .goals
            .iter()
            .filter(|goal| {
                !goal.archived
                    && (self.ui.show_completed_goals || goal.completed_at.is_none())
                    && match kind {
                        GoalKind::Season => goal.kind == GoalKind::Season,
                        _ => goal.kind == GoalKind::Support || goal.kind == GoalKind::Inbox,
                    }
            })
            .cloned()
            .collect();
        goals = sf_core::sort_goals(&goals);
        goals
    }

    fn commit_new_goal(&mut self, kind: GoalKind) {
        let name = self.ui.new_goal_name.trim().to_string();
        self.ui.adding_goal_kind = None;
        self.ui.new_goal_name.clear();
        if name.is_empty() {
            return;
        }
        let count = self.ws.goals.len();
        let color = sf_core::GOAL_COLOR_CYCLE[count % sf_core::GOAL_COLOR_CYCLE.len()];
        let goal_kind = if kind == GoalKind::Season {
            GoalKind::Season
        } else {
            GoalKind::Support
        };
        self.ws.create_goal_from_draft(
            &name,
            goal_kind,
            color,
            if goal_kind == GoalKind::Season { "target" } else { "flag" },
        );
        self.ui.toast(format!(
            "Added {} “{name}”",
            if goal_kind == GoalKind::Season {
                "season goal"
            } else {
                "support area"
            }
        ));
    }

    fn handle_global_shortcuts(&mut self, ctx: &Context) {
        let modal_open = self.ui.is_modal_open() || self.ui.menu.is_some();
        let (modifiers, keys) = ctx.input(|i| {
            let keys: Vec<Key> = [
                Key::Z, Key::B, Key::C, Key::V, Key::D, Key::W, Key::M, Key::T, Key::U, Key::P, Key::F,
                Key::Enter, Key::Backspace, Key::Delete, Key::Escape, Key::Questionmark, Key::Slash,
                Key::Comma, Key::J, Key::ArrowLeft, Key::ArrowRight,
            ]
            .into_iter()
            .filter(|key| i.key_pressed(*key))
            .collect();
            (i.modifiers, keys)
        });
        if keys.is_empty() {
            return;
        }
        if self.ui.menu.is_some() && keys.contains(&Key::Escape) && !self.ui.is_modal_open() {
            self.ui.menu = None;
            return;
        }
        let typing = ctx.memory(|m| m.focused().is_some())
            || (self.ui.text_focus && keys.contains(&Key::Escape));
        if typing {
            return;
        }
        if modal_open {
            return;
        }
        let command = modifiers.command;
        if command && !modifiers.alt {
            for key in &keys {
                match key {
                    Key::Z if !modifiers.shift => {
                        if let Some(entry) = self.ws.undo() {
                            self.ui.toast(format!("Undid: {}", entry.description));
                        }
                    }
                    Key::Z if modifiers.shift => {
                        if let Some(entry) = self.ws.redo() {
                            self.ui.toast(format!("Redid: {}", entry.description));
                        }
                    }
                    Key::B => self.ui.right_panel_visible = !self.ui.right_panel_visible,
                    Key::J => self.ui.route = Route::Journal,
                    _ => {}
                }
            }
            if self.ui.route == Route::Calendar {
                calendar::handle_calendar_command_shortcuts(self, ctx, &keys, modifiers);
            }
            return;
        }
        if modifiers.command || modifiers.alt {
            return;
        }
        if self.ui.route == Route::Calendar {
            calendar::handle_calendar_shortcuts(self, ctx, &keys);
        }
        for key in keys {
            match key {
                Key::Questionmark => self.ui.shortcuts_help_open = !self.ui.shortcuts_help_open,
                Key::D => {
                    self.ui.view = CalendarViewKind::Day;
                    self.ui.route = Route::Calendar;
                }
                Key::W => {
                    self.ui.view = CalendarViewKind::Week;
                    self.ui.route = Route::Calendar;
                }
                Key::M => {
                    self.ui.view = CalendarViewKind::Month;
                    self.ui.route = Route::Calendar;
                }
                Key::T => {
                    self.ui.current_date = self.ws.today.clone();
                    self.ui.route = Route::Calendar;
                }
                Key::ArrowLeft => {
                    self.ui.current_date = shift_date(self.ui.view, &self.ui.current_date, -1);
                }
                Key::ArrowRight => {
                    self.ui.current_date = shift_date(self.ui.view, &self.ui.current_date, 1);
                }
                Key::Escape => {
                    self.ui.clear_selection();
                    self.ui.menu = None;
                }
                Key::C => self.ui.route = Route::Season,
                Key::J => self.ui.route = Route::Journal,
                Key::Slash => self.ui.toast("Chat with Coach lands in a later Rust slice."),
                _ => {}
            }
        }
    }

    fn render_shortcuts_help(&mut self, ctx: &Context, t: &Theme) {
        if !self.ui.shortcuts_help_open {
            return;
        }
        let mut close = false;
        let modal = Modal::new(Id::new("shortcuts-help")).frame(modal_frame(t)).show(ctx, |ui| {
            ui.set_width(480.0);
            ui.label(rt("Keyboard shortcuts", 20.0, W::S, t.fg));
            ui.label(rt("In-app shortcuts work while Superfocus is focused.", 11.0, W::R, t.muted));
            ui.add_space(6.0);
            let sections: [(&str, &[(&str, &str)]); 3] = [
                (
                    "Navigation",
                    &[
                        ("← / →", "Previous / next day or week"),
                        ("t", "Jump to today"),
                        ("d / w / m", "Day / week / month view"),
                        ("c", "Open Season"),
                        ("⌘J", "Open journal"),
                        ("/", "Open coach"),
                    ],
                ),
                (
                    "General",
                    &[
                        ("j", "New journal entry"),
                        ("?", "Show keyboard shortcuts"),
                        ("⌘B", "Toggle side panel"),
                        ("Esc", "Close / clear selection"),
                    ],
                ),
                (
                    "Calendar",
                    &[
                        ("⌘C", "Copy block"),
                        ("⌘V", "Paste block at hovered hour"),
                        ("⌘D", "Duplicate block to next day"),
                        ("⌘Z", "Undo"),
                        ("⌘⇧Z", "Redo"),
                        ("Enter", "Mark selected block or hovered Stack task done"),
                        ("Backspace", "Unschedule block / remove hovered Stack task"),
                        ("p", "Pin hovered Stack task to calendar"),
                        ("f", "Start focus on hovered Stack task"),
                        ("u", "Unpin hovered block to Stack"),
                        ("⌥ + drag", "Duplicate block while dragging"),
                        ("⌘ + drag", "Add block as subtask while dragging"),
                    ],
                ),
            ];
            for (heading, rows) in sections {
                ui.label(rt(heading, 11.0, W::M, t.muted));
                for (keys, label) in rows {
                    ui.horizontal(|ui| {
                        ui.label(rt(*label, 12.0, W::R, t.fg));
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            ui.label(rt(*keys, 11.0, W::M, t.muted));
                        });
                    });
                }
                ui.add_space(6.0);
            }
            ui.horizontal(|ui| {
                if button(ui, t, None, "Replay walkthrough", Look::Outline, vec2(150.0, 32.0), true).clicked() {
                    self.ui.toast("Walkthrough lands in a later Rust slice.");
                }
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if button(ui, t, None, "Close", Look::Primary, vec2(80.0, 32.0), true).clicked() {
                        close = true;
                    }
                });
            });
        });
        if modal.should_close() {
            close = true;
        }
        if close {
            self.ui.shortcuts_help_open = false;
        }
    }

    fn render_toast(&mut self, ctx: &Context, t: &Theme) {
        let Some(toast) = self.ui.toast.clone() else {
            return;
        };
        if now_secs() > toast.until {
            self.ui.toast = None;
            return;
        }
        Area::new(Id::new("toast"))
            .anchor(Align2::CENTER_BOTTOM, vec2(0.0, -24.0))
            .order(Order::Foreground)
            .interactable(false)
            .show(ctx, |ui| {
                Frame::new()
                    .fill(t.fg)
                    .corner_radius(10)
                    .inner_margin(Margin::symmetric(14, 8))
                    .show(ui, |ui| {
                        ui.label(rt(toast.text.clone(), 12.0, W::M, t.on_primary));
                    });
            });
    }
}

pub fn header_icon_button(ui: &mut Ui, t: &Theme, id: &str, i: I, label: &str) -> Response {
    let (rect, _) = ui.allocate_exact_size(vec2(32.0, 32.0), Sense::hover());
    icon_btn(ui, rect, id, i, 16.0, t, label)
}

pub fn placeholder_page(ui: &mut Ui, t: &Theme, title: &str, body: &str) {
    let rect = ui.available_rect_before_wrap();
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .inner_margin(16)
        .show(ui, |ui| {
            ui.set_min_size(rect.size() - vec2(32.0, 0.0));
            ui.label(rt(title, 22.0, W::S, t.fg));
            ui.label(rt(body, 12.0, W::R, t.muted));
        });
}

pub fn initials(name: &str) -> String {
    name.split_whitespace()
        .filter(|part| !part.is_empty())
        .take(2)
        .filter_map(|part| part.chars().next())
        .collect::<String>()
        .to_uppercase()
}

impl eframe::App for SfApp {
    fn update(&mut self, ctx: &Context, _frame: &mut eframe::Frame) {
        self.show(ctx);
    }
}

pub fn open_plan_for_active_or_new(app: &mut SfApp) {
    app.ui.route = Route::Season;
    app.ws.ensure_season_plan();
    app.ui.season_flow = Some(SeasonFlow::Plan);
}

pub fn active_season_clone(app: &SfApp) -> Option<sf_core::Season> {
    active_season(&app.ws.seasons)
}

pub fn ensure_plan_ui(app: &mut SfApp) {
    let plan = match app.ws.season_plans.first() {
        Some(plan) => plan.clone(),
        None => app.ws.ensure_season_plan(),
    };
    if app.ui.plan_ui.loaded_id != Some(plan.id) {
        app.ui.plan_ui = crate::state::PlanUi {
            loaded_id: Some(plan.id),
            ramble: plan.ramble_text.clone(),
            manifesto: plan.manifesto_text.clone(),
            signer: plan.signer_name.clone(),
            followups: plan.followups.clone(),
            new_goal: String::new(),
            custom_duration: plan.duration_weeks != 12 && plan.duration_weeks != 4,
            custom_weeks: if plan.duration_weeks != 12 && plan.duration_weeks != 4 {
                plan.duration_weeks.to_string()
            } else {
                String::new()
            },
            signed: None,
        };
    }
}

pub fn next_day_key(key: &sf_core::DateKey) -> sf_core::DateKey {
    add_days(key, 1)
}

pub fn selected_ids_set(ids: &HashSet<sf_core::TaskId>) -> HashSet<sf_core::TaskId> {
    ids.clone()
}
