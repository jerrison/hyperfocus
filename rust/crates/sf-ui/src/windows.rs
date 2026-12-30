//! Secondary windows: the floating focus timer, the spotlight quick-schedule
//! window and the reminder window (port of `components/windows/*`).

use eframe::egui::*;
use sf_core::{
    build_spotlight_day_blocks, default_track_for_station, filter_goals_for_token,
    format_quick_task_when, goal_token_query, parse_quick_task, reminder_cta, reminder_phase,
    reminder_progress, reminder_subline, resume_label, CommandOrigin, DesktopCommand,
    DesktopStatus, FocusClock, MusicStationId, NoticeType, ParseQuickTaskOptions, QuickTaskGoal,
    ReminderAction, ReminderWindowData, SpotlightDayBlock, SpotlightGoalData, SpotlightMode,
    MUSIC_STATIONS, SPOTLIGHT_PLACEHOLDER, WIDGET_MAX_WIDTH, WIDGET_MIN_WIDTH,
};

use crate::app::SfApp;
use crate::focus::{choice_button, format_time_ms, render_focus_summary};
use crate::icons::{icon, I};
use crate::state::Route;
use crate::theme::{alpha, hex, resolve_goal_colors, Theme, W};
use crate::widgets::*;

fn small_icon_button(ui: &mut Ui, t: &Theme, id: impl std::hash::Hash, i: I, tip: &str) -> bool {
    let (rect, _) = ui.allocate_exact_size(vec2(26.0, 26.0), Sense::hover());
    icon_btn(ui, rect, id, i, 14.0, t, tip).clicked()
}

fn paint_ring(
    painter: &Painter,
    center: Pos2,
    radius: f32,
    stroke: f32,
    progress: f64,
    color: Color32,
    track: Color32,
) {
    painter.circle_stroke(center, radius, Stroke::new(stroke, track));
    let clamped = if progress.is_finite() {
        progress.clamp(0.0, 1.0)
    } else {
        0.0
    };
    if clamped >= 0.999 {
        painter.circle_stroke(center, radius, Stroke::new(stroke, color));
    } else if clamped > 0.0 {
        let sweep = std::f32::consts::TAU * clamped as f32;
        let start = -std::f32::consts::FRAC_PI_2;
        let segments = ((clamped * 64.0).ceil() as usize).max(2);
        let points: Vec<Pos2> = (0..=segments)
            .map(|index| {
                let angle = start + sweep * index as f32 / segments as f32;
                pos2(center.x + radius * angle.cos(), center.y + radius * angle.sin())
            })
            .collect();
        painter.add(Shape::line(points, Stroke::new(stroke, color)));
    }
}

fn floating_clock_text(clock: &FocusClock) -> String {
    if clock.is_break {
        format!("Break · {}", clock.clock)
    } else {
        clock.clock.clone()
    }
}

fn default_floating_pos(ctx: &Context, width: f32) -> Pos2 {
    let screen = ctx.screen_rect();
    pos2(screen.right() - width - 24.0, screen.top() + 96.0)
}

pub fn floating_window(app: &mut SfApp, ctx: &Context, t: &Theme) {
    if !app.ui.focus.floating.visible {
        return;
    }
    let snapshot = app.ui.focus.snapshot.clone();
    let running = snapshot.status != DesktopStatus::Idle;
    let floating = &app.ui.focus.floating;
    let bubble = floating.mini
        && running
        && !floating.hover_expanded
        && !snapshot.block_ended
        && snapshot.summary.is_none();
    let width = if bubble {
        68.0
    } else {
        floating.width.clamp(WIDGET_MIN_WIDTH as f32, WIDGET_MAX_WIDTH as f32)
    };
    let pos = floating
        .pos
        .unwrap_or_else(|| default_floating_pos(ctx, width + 28.0));
    let area = Area::new(Id::new("floating-timer"))
        .order(Order::Foreground)
        .fixed_pos(pos)
        .show(ctx, |ui| {
            Frame::new()
                .fill(t.card)
                .stroke(Stroke::new(1.0, t.border))
                .corner_radius(if bubble { 34 } else { 16 })
                .inner_margin(if bubble { 0 } else { 14 })
                .shadow(Shadow {
                    offset: [0, 8],
                    blur: 24,
                    spread: 0,
                    color: Color32::from_black_alpha(if t.dark { 120 } else { 50 }),
                })
                .show(ui, |ui| {
                    ui.set_width(width);
                    floating_content(app, ui, t, pos, bubble);
                });
        });
    let pointer = ctx.input(|i| i.pointer.hover_pos());
    let inside = pointer.map_or(true, |point| area.response.rect.contains(point));
    let floating = &mut app.ui.focus.floating;
    if !inside && floating.hover_expanded && floating.drag_origin.is_none() && floating.resize_origin.is_none() {
        floating.hover_expanded = false;
    }
}

fn floating_content(app: &mut SfApp, ui: &mut Ui, t: &Theme, pos: Pos2, bubble: bool) {
    let snapshot = app.ui.focus.snapshot.clone();
    let now_ms = app.ui.focus.snapshot_at;
    let clock = sf_core::focus_clock(&snapshot, now_ms, now_ms);
    let paused = snapshot.status == DesktopStatus::Paused;
    let resume = resume_label(&snapshot);
    let colors = resolve_goal_colors(
        snapshot.current_task.as_ref().and_then(|task| task.goal_color.as_deref()),
        t.dark,
    );
    if bubble {
        let (rect, r) = ui.allocate_exact_size(vec2(68.0, 68.0), Sense::click());
        paint_ring(ui.painter(), rect.center(), 30.0, 4.0, clock.progress, colors.line_color, t.track);
        put(
            ui.painter(),
            rect.center(),
            Align2::CENTER_CENTER,
            &clock.clock,
            11.0,
            W::S,
            t.fg,
        );
        r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, "Expand floating timer"));
        if ui.rect_contains_pointer(rect) {
            app.ui.focus.floating.hover_expanded = true;
        }
        if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
            app.ui.focus.floating.hover_expanded = true;
        }
        return;
    }
    let widget_summary = snapshot.summary.is_some()
        && snapshot.summary_owner == Some(sf_core::SummaryOwner::Widget);
    let Some(session_id) = snapshot.session_id else {
        if widget_summary {
            render_focus_summary(app, ui, t, true);
            return;
        }
        render_floating_idle(app, ui, t, &snapshot);
        return;
    };
    if widget_summary {
        render_focus_summary(app, ui, t, true);
        return;
    }
    let title = if clock.is_overtime {
        "Break over".to_string()
    } else {
        snapshot
            .current_task
            .as_ref()
            .map_or_else(|| "Focus".to_string(), |task| task.title.clone())
    };
    let task_id = snapshot.current_task.as_ref().and_then(|task| task.id);
    let notes = snapshot
        .current_task
        .as_ref()
        .map(|task| task.notes.clone())
        .unwrap_or_default();
    let notes_key = format!(
        "{}:{}",
        task_id.map(|id| id.to_string()).unwrap_or_default(),
        snapshot
            .current_task
            .as_ref()
            .and_then(|task| task.block_id)
            .map(|id| id.to_string())
            .unwrap_or_default()
    );
    if app.ui.focus.floating.notes_key.as_deref() != Some(notes_key.as_str()) {
        app.flush_floating_notes();
        app.ui.focus.floating.notes_key = Some(notes_key);
        app.ui.focus.floating.notes = notes.clone();
        app.ui.focus.floating.subtask_draft.clear();
    }
    let mut notes = app.ui.focus.floating.notes.clone();
    let mut subtask_draft = app.ui.focus.floating.subtask_draft.clone();
    let mut command: Option<DesktopCommand> = None;
    let mut open_main = false;
    let mut new_subtask: Option<String> = None;
    let mut delete_subtask: Option<sf_core::SubtaskId> = None;
    let mut toggle_subtask: Option<sf_core::SubtaskId> = None;
    let mut notes_changed = false;
    let mut flush_notes = false;

    let width = ui.available_width();
    let header_w = (width - 150.0).max(80.0);
    ui.horizontal(|ui| {
        let (header_rect, _) = ui.allocate_exact_size(vec2(header_w, 48.0), Sense::hover());
        let drag = ui.interact(header_rect, ui.id().with("floating-drag"), Sense::drag());
        if drag.drag_started() {
            app.ui.focus.floating.drag_origin = Some((pos, pos));
        }
        if drag.dragged() {
            let next = pos + drag.drag_delta();
            app.ui.focus.floating.pos = Some(next);
        }
        if drag.drag_stopped() {
            app.ui.focus.floating.drag_origin = None;
        }
        let dot_center = pos2(header_rect.left() + 5.0, header_rect.top() + 12.0);
        ui.painter().circle_filled(dot_center, 4.0, colors.line_color);
        let mut header_ui = ui.new_child(
            UiBuilder::new()
                .max_rect(Rect::from_min_max(
                    pos2(header_rect.left() + 16.0, header_rect.top()),
                    header_rect.max,
                ))
                .layout(Layout::top_down(Align::Min)),
        );
        let title_resp = header_ui.add(
            Label::new(rt(title.clone(), 13.0, W::S, t.fg))
                .sense(Sense::click())
                .truncate(),
        );
        title_resp.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, "Open Superfocus"));
        if title_resp.on_hover_cursor(CursorIcon::PointingHand).clicked() {
            open_main = true;
        }
        header_ui.label(rt(floating_clock_text(&clock), 19.0, W::S, t.fg));
        ui.with_layout(Layout::right_to_left(Align::Min), |ui| {
            if small_icon_button(
                ui,
                t,
                "floating-mini",
                if app.ui.focus.floating.mini { I::Fold } else { I::Expand },
                if app.ui.focus.floating.mini { "Keep expanded" } else { "Minimise to bubble" },
            ) {
                let next = !app.ui.focus.floating.mini;
                app.ui.focus.floating.mini = next;
                app.ui.focus.floating.hover_expanded = false;
                command = Some(DesktopCommand::ToggleWidgetMini);
            }
            if paused {
                if small_icon_button(ui, t, "floating-resume", I::Play, resume) {
                    command = Some(DesktopCommand::Resume);
                }
            } else if small_icon_button(ui, t, "floating-pause", I::Pause, "Pause") {
                command = Some(DesktopCommand::Pause);
            }
            if small_icon_button(
                ui,
                t,
                "floating-expand",
                if app.ui.focus.floating.expanded { I::Up } else { I::Down },
                if app.ui.focus.floating.expanded { "Collapse" } else { "Expand" },
            ) {
                app.ui.focus.floating.expanded = !app.ui.focus.floating.expanded;
            }
            if small_icon_button(ui, t, "floating-finish", I::Check, "Finish") {
                app.flush_floating_notes();
                command = Some(DesktopCommand::Finish {
                    origin: Some(CommandOrigin::Widget),
                });
            }
            let music_tip = if snapshot.music.is_playing { "Mute music" } else { "Play music" };
            let (music_rect, music_resp) = ui.allocate_exact_size(vec2(26.0, 26.0), Sense::click());
            if music_resp.hovered() {
                ui.painter().rect_filled(music_rect, 8, t.hover);
            }
            icon(
                ui.painter(),
                I::Music,
                music_rect.center(),
                14.0,
                if music_resp.hovered() { t.fg } else { t.muted },
            );
            music_resp.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, music_tip));
            let music_resp = music_resp.on_hover_cursor(CursorIcon::PointingHand);
            if music_resp.clicked() {
                command = Some(DesktopCommand::ToggleMusic);
            }
            if music_resp.secondary_clicked() {
                app.ui.focus.floating.station_menu_open = !app.ui.focus.floating.station_menu_open;
            }
        });
    });
    ui.add_space(4.0);
    progress_fill(ui, t, clock.progress, width, 4.0, colors.line_color);
    if snapshot.block_ended {
        ui.add_space(6.0);
        divider(ui, t);
        ui.horizontal(|ui| {
            ui.label(rt("Block ended", 11.0, W::R, t.muted));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if choice_button(ui, t, "Keep going", false) {
                    command = Some(DesktopCommand::DismissBlockEnd { session_id });
                }
                if choice_button(ui, t, "Stop focus", true) {
                    app.flush_floating_notes();
                    command = Some(DesktopCommand::Finish {
                        origin: Some(CommandOrigin::Widget),
                    });
                }
            });
        });
    }
    if app.ui.focus.floating.station_menu_open {
        ui.add_space(6.0);
        divider(ui, t);
        let mut picked: Option<(Option<MusicStationId>, Option<String>)> = None;
        for station in MUSIC_STATIONS.iter() {
            let active = snapshot.music.station == Some(station.id);
            let (rect, r) = ui.allocate_exact_size(vec2(ui.available_width(), 28.0), Sense::click());
            if r.hovered() {
                ui.painter().rect_filled(rect, 6, t.hover);
            }
            put(
                ui.painter(),
                pos2(rect.left() + 8.0, rect.center().y),
                Align2::LEFT_CENTER,
                station.label,
                12.0,
                if active { W::M } else { W::R },
                if active { t.fg } else { t.muted },
            );
            if active {
                icon(ui.painter(), I::Check, pos2(rect.right() - 14.0, rect.center().y), 13.0, t.fg);
            }
            r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, station.label));
            if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                picked = Some((
                    Some(station.id),
                    Some(default_track_for_station(station.id).id.to_string()),
                ));
            }
        }
        if snapshot.music.station.is_some() {
            if choice_button(ui, t, "Turn off", false) {
                picked = Some((None, None));
            }
        }
        if let Some((station, track)) = picked {
            app.ui.focus.floating.station_menu_open = false;
            command = Some(DesktopCommand::SelectStation { station, track });
        }
    }
    if app.ui.focus.floating.expanded {
        ui.add_space(6.0);
        divider(ui, t);
        ui.add_space(4.0);
        if let Some(task) = snapshot.current_task.as_ref() {
            if task.id.is_some() {
                for subtask in &task.subtasks {
                    ui.horizontal(|ui| {
                        let (rect, _) = ui.allocate_exact_size(vec2(20.0, 20.0), Sense::hover());
                        if tick(ui, Rect::from_center_size(rect.center(), vec2(16.0, 16.0)), ("floating-subtask", subtask.id), t, subtask.done, &format!("Toggle subtask {}", subtask.title)) {
                            toggle_subtask = Some(subtask.id);
                        }
                        if subtask.done {
                            ui.add(Label::new(rt(subtask.title.clone(), 12.0, W::R, t.muted)).truncate());
                        } else {
                            ui.add(Label::new(rt(subtask.title.clone(), 12.0, W::R, t.fg)).truncate());
                        }
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            if small_icon_button(ui, t, ("delete-subtask", subtask.id), I::Trash, &format!("Delete subtask {}", subtask.title)) {
                                delete_subtask = Some(subtask.id);
                            }
                        });
                    });
                }
                ui.horizontal(|ui| {
                    let (icon_rect, _) = ui.allocate_exact_size(vec2(18.0, 28.0), Sense::hover());
                    icon(ui.painter(), I::Plus, icon_rect.center(), 13.0, t.muted);
                    let resp = text_input(
                        ui,
                        t,
                        "floating-subtask-input",
                        "Add subtask",
                        &mut subtask_draft,
                        "Add subtask",
                        (ui.available_width() - 4.0).max(80.0),
                        28.0,
                    );
                    if resp.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)) {
                        let title = subtask_draft.trim().to_string();
                        subtask_draft.clear();
                        if !title.is_empty() {
                            new_subtask = Some(title);
                        }
                    } else if resp.lost_focus() {
                        let title = subtask_draft.trim().to_string();
                        if !title.is_empty() {
                            subtask_draft.clear();
                            new_subtask = Some(title);
                        }
                    }
                });
            }
        }
        ui.add_space(4.0);
        let resp = text_area(
            ui,
            t,
            "floating-notes",
            "Notes",
            &mut notes,
            "Notes…",
            width,
            72.0,
        );
        if resp.changed() {
            notes_changed = true;
        }
        if resp.lost_focus() {
            flush_notes = true;
        }
    }
    let resize_rect = Rect::from_min_max(
        pos2(ui.max_rect().right() - 6.0, ui.max_rect().top() + 8.0),
        pos2(ui.max_rect().right(), ui.max_rect().bottom() - 8.0),
    );
    let resize = ui.interact(resize_rect, ui.id().with("floating-resize"), Sense::drag());
    if resize.drag_started() {
        app.ui.focus.floating.resize_origin = Some((app.ui.focus.floating.width, 0.0));
    }
    if resize.dragged() {
        let width = app.ui.focus.floating.width + resize.drag_delta().x;
        app.ui.focus.floating.width = width.clamp(WIDGET_MIN_WIDTH as f32, WIDGET_MAX_WIDTH as f32);
    }
    if resize.drag_stopped() {
        app.ui.focus.floating.resize_origin = None;
    }

    app.ui.focus.floating.notes = notes;
    app.ui.focus.floating.subtask_draft = subtask_draft;
    if notes_changed {
        app.ui.focus.floating.notes_pending = Some((session_id, app.ui.focus.floating.notes.clone()));
        app.ui.focus.floating.notes_deadline_ms = Some(now_ms + 600);
    }
    if flush_notes {
        app.flush_floating_notes();
    }
    if let Some(title) = new_subtask {
        if let Some(task_id) = task_id {
            command = Some(DesktopCommand::AddSubtask { task_id, title });
        }
    }
    if let Some(subtask_id) = toggle_subtask {
        command = Some(DesktopCommand::ToggleSubtask { subtask_id });
    }
    if let Some(subtask_id) = delete_subtask {
        command = Some(DesktopCommand::DeleteSubtask { subtask_id });
    }
    if open_main {
        app.show_main();
    }
    if let Some(command) = command {
        app.focus_command(command);
    }
}

fn render_floating_idle(app: &mut SfApp, ui: &mut Ui, t: &Theme, snapshot: &sf_core::DesktopSnapshot) {
    ui.label(rt("Nothing in focus", 13.0, W::S, t.fg));
    if snapshot.remaining_blocks.is_empty() && snapshot.planned_tasks.is_empty() {
        ui.label(rt("Nothing left scheduled today.", 11.0, W::R, t.muted));
        return;
    }
    let mut command: Option<DesktopCommand> = None;
    for block in &snapshot.remaining_blocks {
        let label = format!("{}  {}", block.task_title, format_time_ms(block.start_ms));
        if floating_row(ui, t, &label) {
            command = Some(DesktopCommand::StartBlock {
                block_id: block.block_id,
                occurrence_date: Some(block.occurrence_date.clone()),
            });
        }
    }
    for task in &snapshot.planned_tasks {
        let label = format!("{}  Planned", task.task_title);
        if floating_row(ui, t, &label) {
            command = Some(DesktopCommand::StartTask { task_id: task.task_id });
        }
    }
    if let Some(command) = command {
        app.focus_command(command);
    }
}

fn floating_row(ui: &mut Ui, t: &Theme, label: &str) -> bool {
    let (rect, r) = ui.allocate_exact_size(vec2(ui.available_width(), 28.0), Sense::click());
    if r.hovered() {
        ui.painter().rect_filled(rect, 6, t.hover);
    }
    put_cut(
        ui.painter(),
        pos2(rect.left() + 8.0, rect.center().y),
        label,
        12.0,
        W::R,
        t.fg,
        rect.width() - 16.0,
    );
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, label));
    r.on_hover_cursor(CursorIcon::PointingHand).clicked()
}

#[derive(Default)]
struct SpotlightActions {
    close: bool,
    set_mode: Option<SpotlightMode>,
    submit_task: Option<bool>,
    submit_journal: bool,
    submit_coach: bool,
    pick_goal: Option<sf_core::GoalId>,
}

fn slug_for_goal(name: &str) -> String {
    name.to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("-")
}

fn spotlight_pick_goal(input: &str, name: &str) -> String {
    let token = format!("#{}", slug_for_goal(name));
    if let Some(index) = input.rfind('#') {
        format!("{}{}", &input[..index], token)
    } else {
        format!("{input} {token}")
    }
}

pub fn spotlight_window(app: &mut SfApp, ctx: &Context, t: &Theme) {
    if !app.ui.focus.spotlight.open {
        return;
    }
    let width = if app.ui.focus.spotlight.mode == SpotlightMode::Coach {
        720.0
    } else {
        480.0
    };
    Area::new(Id::new("spotlight-window"))
        .order(Order::Foreground)
        .anchor(Align2::CENTER_TOP, vec2(0.0, 96.0))
        .show(ctx, |ui| {
            Frame::new()
                .fill(t.card)
                .stroke(Stroke::new(1.0, t.border))
                .corner_radius(16)
                .inner_margin(12)
                .shadow(Shadow {
                    offset: [0, 12],
                    blur: 32,
                    spread: 0,
                    color: Color32::from_black_alpha(if t.dark { 130 } else { 60 }),
                })
                .show(ui, |ui| {
                    ui.set_width(width);
                    spotlight_content(app, ui, t);
                });
        });
}

fn spotlight_content(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let (escape, tab) = ui.input_mut(|input| {
        (
            input.consume_key(Modifiers::NONE, Key::Escape),
            input.consume_key(Modifiers::NONE, Key::Tab),
        )
    });
    if escape {
        app.close_spotlight();
        return;
    }
    if tab {
        let mode = app.ui.focus.spotlight.mode.next();
        app.ui.focus.spotlight.mode = mode;
        app.ui.focus.spotlight.error = None;
        app.ui.focus.spotlight.focus_input = true;
    }
    let now = app.ws.now();
    let today = app.ws.today.clone();
    let mode = app.ui.focus.spotlight.mode;
    let mut input = app.ui.focus.spotlight.input.clone();
    let mut journal_text = app.ui.focus.spotlight.journal_text.clone();
    let mut coach_text = app.ui.focus.spotlight.coach_text.clone();
    let mut selected_index = app.ui.focus.spotlight.selected_index;
    let mut error = app.ui.focus.spotlight.error.clone();
    let mut focus_input = app.ui.focus.spotlight.focus_input;
    let mut actions = SpotlightActions::default();

    let goals: Vec<SpotlightGoalData> = sf_core::build_spotlight_goals(&app.ws.goals);
    let active_goals: Vec<QuickTaskGoal> = goals
        .iter()
        .filter(|goal| !goal.archived)
        .map(|goal| QuickTaskGoal {
            id: goal.id,
            name: goal.name.clone(),
        })
        .collect();
    let day_blocks: Vec<SpotlightDayBlock> =
        build_spotlight_day_blocks(&app.ws.blocks, &app.ws.goals, &today);

    ui.horizontal(|ui| {
        for item in sf_core::SPOTLIGHT_MODES {
            let active = mode == item;
            let icon_id = match item {
                SpotlightMode::Task => I::Task,
                SpotlightMode::Journal => I::Note,
                SpotlightMode::Coach => I::Spark,
            };
            let tab_fg = if active { t.fg } else { t.muted };
            let g = ui.painter().layout_no_wrap(
                format!("  {}", item.label()),
                font(12.0, if active { W::M } else { W::R }),
                tab_fg,
            );
            let (rect, r) = ui.allocate_exact_size(vec2(g.size().x + 28.0, 28.0), Sense::click());
            if active || r.hovered() {
                ui.painter().rect_filled(rect, 8, if active { t.surface3 } else { t.hover });
            }
            icon(ui.painter(), icon_id, pos2(rect.left() + 16.0, rect.center().y), 13.0, tab_fg);
            ui.painter().galley(
                pos2(rect.left() + 24.0, rect.center().y - g.size().y / 2.0),
                g,
                tab_fg,
            );
            r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, item.label()));
            if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                actions.set_mode = Some(item);
            }
        }
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            ui.label(rt("Esc to close · Tab to switch", 10.0, W::R, t.muted));
        });
    });
    ui.add_space(8.0);

    if mode == SpotlightMode::Task {
        let parsed = parse_quick_task(
            &input,
            ParseQuickTaskOptions {
                now: Some(now.clone()),
                goals: active_goals.clone(),
                default_duration_minutes: None,
            },
        );
        let goal_query = goal_token_query(&input);
        let goal_suggestions: Vec<QuickTaskGoal> = goal_query
            .as_ref()
            .map_or_else(Vec::new, |query| filter_goals_for_token(&active_goals, query));
        let exact_goal_match = goal_query.as_ref().is_some_and(|query| {
            let normalized = query.to_lowercase().replace('-', " ");
            active_goals
                .iter()
                .any(|goal| goal.name.to_lowercase().replace('-', " ") == normalized)
        });
        let show_suggestions =
            goal_query.is_some() && !exact_goal_match && !goal_suggestions.is_empty();
        if selected_index >= goal_suggestions.len() {
            selected_index = 0;
        }
        let input_row = Frame::new()
            .fill(t.surface2)
            .stroke(Stroke::new(1.0, t.border))
            .corner_radius(12)
            .inner_margin(Margin::symmetric(10, 8))
            .show(ui, |ui| {
                ui.horizontal(|ui| {
                    let (icon_rect, _) = ui.allocate_exact_size(vec2(20.0, 22.0), Sense::hover());
                    icon(ui.painter(), I::Search, icon_rect.center(), 15.0, t.muted);
                    let width = (ui.available_width() - 4.0).max(120.0);
                    let response = ui.put(
                        Rect::from_min_size(ui.cursor().min, vec2(width, 22.0)),
                        edit(&mut input, SPOTLIGHT_PLACEHOLDER, 13.0, W::R, t).vertical_align(Align::Center),
                    );
                    response.widget_info(|| WidgetInfo::labeled(WidgetType::TextEdit, true, "Quick schedule"));
                    if focus_input {
                        response.request_focus();
                        focus_input = false;
                    }
                    if response.has_focus() && show_suggestions {
                        let (down, up) = ui.input_mut(|i| {
                            (
                                i.consume_key(Modifiers::NONE, Key::ArrowDown),
                                i.consume_key(Modifiers::NONE, Key::ArrowUp),
                            )
                        });
                        if down {
                            selected_index = (selected_index + 1).min(goal_suggestions.len() - 1);
                        }
                        if up {
                            selected_index = selected_index.saturating_sub(1);
                        }
                    }
                    if response.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)) {
                        if show_suggestions {
                            if let Some(goal) = goal_suggestions
                                .get(selected_index)
                                .or_else(|| goal_suggestions.first())
                            {
                                actions.pick_goal = Some(goal.id);
                            }
                        } else if !input.trim().is_empty() {
                            actions.submit_task = Some(false);
                        }
                    }
                });
            });
        let _ = input_row;
        ui.add_space(6.0);
        if show_suggestions {
            Frame::new()
                .fill(t.card)
                .stroke(Stroke::new(1.0, t.border))
                .corner_radius(8)
                .inner_margin(4)
                .show(ui, |ui| {
                    ScrollArea::vertical()
                        .id_salt("spotlight-goals")
                        .max_height(150.0)
                        .auto_shrink([false, true])
                        .show(ui, |ui| {
                            for (index, goal) in goal_suggestions.iter().enumerate() {
                                let active = index == selected_index;
                                let (rect, r) = ui.allocate_exact_size(
                                    vec2(ui.available_width(), 30.0),
                                    Sense::click(),
                                );
                                if active || r.hovered() {
                                    ui.painter().rect_filled(rect, 6, t.hover);
                                }
                                put_cut(
                                    ui.painter(),
                                    pos2(rect.left() + 8.0, rect.center().y),
                                    &goal.name,
                                    12.0,
                                    W::R,
                                    if active { t.fg } else { t.muted },
                                    rect.width() - 110.0,
                                );
                                put(
                                    ui.painter(),
                                    pos2(rect.right() - 8.0, rect.center().y),
                                    Align2::RIGHT_CENTER,
                                    &format!("#{}", slug_for_goal(&goal.name)),
                                    11.0,
                                    W::R,
                                    t.muted,
                                );
                                r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &goal.name));
                                if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                                    actions.pick_goal = Some(goal.id);
                                }
                            }
                        });
                });
            ui.add_space(6.0);
        }
        if !input.trim().is_empty() {
            Frame::new()
                .fill(t.surface2)
                .stroke(Stroke::new(1.0, t.border_soft))
                .corner_radius(8)
                .inner_margin(10)
                .show(ui, |ui| {
                    ui.horizontal_wrapped(|ui| {
                        ui.label(rt(parsed.title.clone(), 13.0, W::M, t.fg));
                        if let Some(when) = format_quick_task_when(&parsed) {
                            pill_chip(ui, t, &when, t.surface3, t.fg);
                        }
                        if let Some(goal_title) = &parsed.goal_title {
                            pill_chip(ui, t, goal_title, alpha(t.fg, 0.08), t.fg);
                        }
                    });
                    ui.add_space(4.0);
                    ui.horizontal(|ui| {
                        if button(ui, t, None, "Add task", Look::Primary, vec2(0.0, 28.0), true).clicked() {
                            actions.submit_task = Some(false);
                        }
                        if button(ui, t, None, "Open in Superfocus", Look::Outline, vec2(0.0, 28.0), true).clicked() {
                            actions.submit_task = Some(true);
                        }
                    });
                });
        } else if !day_blocks.is_empty() {
            for block in day_blocks.iter().take(4) {
                ui.horizontal(|ui| {
                    ui.add(Label::new(rt(block.title.clone(), 11.0, W::R, t.muted)).truncate());
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.label(rt(format_time_ms(block.start_time.to_millis()), 11.0, W::R, t.muted));
                    });
                });
            }
        }
    } else if mode == SpotlightMode::Journal {
        let response = text_area(
            ui,
            t,
            "spotlight-journal",
            "Journal note",
            &mut journal_text,
            "What's on your mind?",
            ui.available_width(),
            84.0,
        );
        if focus_input {
            response.request_focus();
            focus_input = false;
        }
        if response.has_focus()
            && ui.input(|i| i.modifiers.command && i.key_pressed(Key::Enter))
            && !journal_text.trim().is_empty()
        {
            actions.submit_journal = true;
        }
        ui.add_space(6.0);
        ui.horizontal(|ui| {
            if button(
                ui,
                t,
                None,
                "Add note",
                Look::Primary,
                vec2(0.0, 28.0),
                !journal_text.trim().is_empty(),
            )
            .clicked()
            {
                actions.submit_journal = true;
            }
        });
    } else {
        let response = text_area(
            ui,
            t,
            "spotlight-coach",
            "Ask Coach",
            &mut coach_text,
            "Ask Coach…",
            ui.available_width(),
            84.0,
        );
        if focus_input {
            response.request_focus();
            focus_input = false;
        }
        if response.has_focus()
            && ui.input(|i| i.modifiers.command && i.key_pressed(Key::Enter))
            && !coach_text.trim().is_empty()
        {
            actions.submit_coach = true;
        }
        ui.add_space(6.0);
        ui.horizontal(|ui| {
            if button(
                ui,
                t,
                None,
                "Ask Coach",
                Look::Primary,
                vec2(0.0, 28.0),
                !coach_text.trim().is_empty(),
            )
            .clicked()
            {
                actions.submit_coach = true;
            }
        });
    }
    if let Some(message) = &error {
        ui.add_space(4.0);
        ui.label(rt(message.clone(), 11.0, W::R, t.destructive_text));
    }

    if let Some(mode) = actions.set_mode {
        app.ui.focus.spotlight.mode = mode;
        app.ui.focus.spotlight.error = None;
        app.ui.focus.spotlight.focus_input = true;
        return;
    }
    if let Some(goal_id) = actions.pick_goal {
        if let Some(goal) = goals.iter().find(|goal| goal.id == goal_id) {
            input = spotlight_pick_goal(&input, &goal.name);
            selected_index = 0;
            focus_input = true;
        }
    }
    if let Some(open_in_main) = actions.submit_task {
        let raw = input.trim().to_string();
        if !raw.is_empty() {
            let parsed = parse_quick_task(
                &raw,
                ParseQuickTaskOptions {
                    now: Some(now.clone()),
                    goals: active_goals.clone(),
                    default_duration_minutes: None,
                },
            );
            let title = parsed.title.clone();
            let (task, block) = app.ws.create_spotlight_task(&parsed, now.clone());
            let _ = task;
            app.ui.focus.spotlight.input.clear();
            app.ui.focus.spotlight.close();
            if open_in_main {
                if let Some(block) = block {
                    app.ui.current_date = sf_core::date_key_of_timestamp(&block.start_time);
                    app.ui.select_block(block.id, app.ui.current_date.clone());
                    app.ui.route = Route::Calendar;
                } else {
                    app.ui.route = Route::Tasks;
                }
            }
            app.ui.toast(format!("Added task “{title}”"));
            return;
        }
    }
    if actions.submit_journal {
        let body = journal_text.trim().to_string();
        if !body.is_empty() {
            app.ws.add_spotlight_journal_entry(&body, now);
            app.ui.focus.spotlight.close();
            app.ui.toast("Journal note saved.");
            return;
        }
    }
    if actions.submit_coach {
        let prompt = coach_text.trim().to_string();
        if !prompt.is_empty() {
            app.ui.focus.spotlight.coach_handoff = Some(prompt.clone());
            app.ui.focus.spotlight.close();
            app.ui.toast(format!("Coach handoff: {prompt}"));
            return;
        }
    }
    app.ui.focus.spotlight.input = input;
    app.ui.focus.spotlight.journal_text = journal_text;
    app.ui.focus.spotlight.coach_text = coach_text;
    app.ui.focus.spotlight.selected_index = selected_index;
    app.ui.focus.spotlight.error = error.take();
    app.ui.focus.spotlight.focus_input = focus_input;
    app.ui.focus.spotlight.mode = mode;
    if actions.close {
        app.close_spotlight();
    }
}

fn pill_chip(ui: &mut Ui, t: &Theme, text: &str, bg: Color32, fg: Color32) {
    let g = ui.painter().layout_no_wrap(text.to_string(), font(10.0, W::M), fg);
    let (rect, _) = ui.allocate_exact_size(vec2(g.size().x + 14.0, 18.0), Sense::hover());
    ui.painter().rect_filled(rect, 9, bg);
    ui.painter().galley(
        pos2(rect.center().x - g.size().x / 2.0, rect.center().y - g.size().y / 2.0),
        g,
        fg,
    );
    let _ = t;
}

enum ReminderActionKind {
    DismissBlock { block_id: sf_core::BlockId, start_ms: i64 },
    StartBlock { block_id: sf_core::BlockId, occurrence_date: sf_core::DateKey },
    OpenSync { block_id: sf_core::BlockId, start_ms: i64 },
    DismissNotice { notice_id: sf_core::NoticeId },
    OpenNotice { notice_id: sf_core::NoticeId, route: Option<String> },
}

pub fn reminder_window(app: &mut SfApp, ctx: &Context, t: &Theme) {
    if app.ui.focus.reminder.current.is_none() {
        return;
    }
    let mut action: Option<ReminderActionKind> = None;
    Area::new(Id::new("reminder-window"))
        .order(Order::Foreground)
        .anchor(Align2::RIGHT_TOP, vec2(-24.0, 24.0))
        .show(ctx, |ui| {
            action = reminder_card(app, ui, t);
        });
    if let Some(action) = action {
        apply_reminder_action(app, action);
    }
}

pub fn reminder_viewport(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    if let Some(action) = reminder_card(app, ui, t) {
        apply_reminder_action(app, action);
    }
}

fn reminder_occurrence_date(start_ms: i64) -> sf_core::DateKey {
    sf_core::date_key_of_timestamp(&sf_core::Timestamp::from_millis(start_ms))
}

fn apply_reminder_action(app: &mut SfApp, action: ReminderActionKind) {
    match action {
        ReminderActionKind::DismissBlock { block_id, start_ms } => {
            app.dismiss_block_reminder(block_id, start_ms);
        }
        ReminderActionKind::StartBlock {
            block_id,
            occurrence_date,
        } => {
            app.start_focus_block(block_id, Some(occurrence_date));
        }
        ReminderActionKind::OpenSync { block_id, start_ms } => {
            app.dismiss_block_reminder(block_id, start_ms);
            app.ui.toast("Coach syncs land in a later Rust slice.");
        }
        ReminderActionKind::DismissNotice { notice_id } => {
            app.open_notice(notice_id, None);
        }
        ReminderActionKind::OpenNotice { notice_id, route } => {
            app.open_notice(notice_id, route.as_deref());
        }
    }
}

fn reminder_card(app: &mut SfApp, ui: &mut Ui, t: &Theme) -> Option<ReminderActionKind> {
    let data = app.ui.focus.reminder.current.clone()?;
    let now_ms = app.ws.now().to_millis();
    let mut action: Option<ReminderActionKind> = None;
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(16)
        .inner_margin(12)
        .shadow(Shadow {
            offset: [0, 8],
            blur: 24,
            spread: 0,
            color: Color32::from_black_alpha(if t.dark { 120 } else { 50 }),
        })
        .show(ui, |ui| {
            ui.set_width(356.0);
            match &data {
                ReminderWindowData::Block(block) => {
                    let phase = reminder_phase(block.start_ms, now_ms);
                    let subline = reminder_subline(phase, block.start_ms, now_ms);
                    let progress = reminder_progress(block.start_ms, block.lead_seconds, now_ms);
                    let cta = reminder_cta(block.block_kind, block.session_running);
                    let time_label = format_time_ms(block.start_ms);
                    ui.horizontal(|ui| {
                        let (rect, _) = ui.allocate_exact_size(vec2(36.0, 36.0), Sense::hover());
                        ui.painter().circle_filled(rect.center(), 18.0, t.surface2);
                        if let Some(color) = &block.color {
                            let trimmed = color.trim_start_matches('#');
                            let resolved = if trimmed.len() == 6
                                && trimmed.chars().all(|c| c.is_ascii_hexdigit())
                            {
                                hex(trimmed)
                            } else {
                                resolve_goal_colors(Some(color), t.dark).line_color
                            };
                            ui.painter().circle_stroke(
                                rect.center(),
                                16.5,
                                Stroke::new(2.0, resolved),
                            );
                        }
                        icon(ui.painter(), I::Bell, rect.center(), 15.0, t.fg);
                        ui.add_space(2.0);
                        ui.vertical(|ui| {
                            ui.set_width((ui.available_width() - 160.0).max(80.0));
                            ui.add(Label::new(rt(block.title.clone(), 13.0, W::S, t.fg)).truncate());
                            ui.add(
                                Label::new(rt(
                                    format!("{subline} · {time_label}"),
                                    11.0,
                                    W::R,
                                    t.muted,
                                ))
                                .truncate(),
                            );
                        });
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            if small_icon_button(ui, t, "reminder-dismiss", I::Close, "Dismiss") {
                                action = Some(ReminderActionKind::DismissBlock {
                                    block_id: block.block_id,
                                    start_ms: block.start_ms,
                                });
                            }
                            if let Some(cta) = cta {
                                if button(ui, t, None, cta.label, Look::Primary, vec2(0.0, 28.0), true)
                                    .clicked()
                                {
                                    action = Some(match cta.action {
                                        ReminderAction::Start => ReminderActionKind::StartBlock {
                                            block_id: block.block_id,
                                            occurrence_date: reminder_occurrence_date(block.start_ms),
                                        },
                                        ReminderAction::OpenSync | ReminderAction::Join => {
                                            ReminderActionKind::OpenSync {
                                                block_id: block.block_id,
                                                start_ms: block.start_ms,
                                            }
                                        }
                                    });
                                }
                            }
                        });
                    });
                    ui.add_space(4.0);
                    progress_fill(ui, t, progress, 356.0, 2.0, t.fg);
                }
                ReminderWindowData::Notice(notice) => {
                    ui.horizontal(|ui| {
                        let (rect, _) = ui.allocate_exact_size(vec2(36.0, 36.0), Sense::hover());
                        ui.painter().circle_filled(rect.center(), 18.0, t.surface2);
                        let icon_id = match notice.notice_type {
                            NoticeType::CoachReminder => I::Spark,
                            NoticeType::MeetingReport | NoticeType::WritingReport => I::Note,
                            _ => I::Bell,
                        };
                        icon(ui.painter(), icon_id, rect.center(), 15.0, t.fg);
                        ui.add_space(2.0);
                        ui.vertical(|ui| {
                            ui.set_width((ui.available_width() - 130.0).max(80.0));
                            ui.add(Label::new(rt(notice.title.clone(), 13.0, W::S, t.fg)).truncate());
                            ui.add(
                                Label::new(rt(notice.body.clone(), 11.0, W::R, t.muted))
                                    .wrap()
                                    .truncate(),
                            );
                        });
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            if small_icon_button(ui, t, "reminder-dismiss", I::Close, "Dismiss") {
                                action = Some(ReminderActionKind::DismissNotice {
                                    notice_id: notice.id,
                                });
                            }
                            if let Some(label) = &notice.cta_label {
                                if button(ui, t, None, label, Look::Primary, vec2(0.0, 28.0), true)
                                    .clicked()
                                {
                                    action = Some(ReminderActionKind::OpenNotice {
                                        notice_id: notice.id,
                                        route: notice.route.clone(),
                                    });
                                }
                            }
                        });
                    });
                }
            }
        });
    action
}

pub fn floating_viewport(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    if !app.ui.focus.floating.visible {
        return;
    }
    let snapshot = app.ui.focus.snapshot.clone();
    let running = snapshot.status != DesktopStatus::Idle;
    let floating = &app.ui.focus.floating;
    let bubble = floating.mini
        && running
        && !floating.hover_expanded
        && !snapshot.block_ended
        && snapshot.summary.is_none();
    let width = if bubble {
        sf_core::WIDGET_BUBBLE_SIZE as f32
    } else {
        floating.width.clamp(WIDGET_MIN_WIDTH as f32, WIDGET_MAX_WIDTH as f32)
    };
    let pos = app.ui.focus.floating.pos.unwrap_or(pos2(0.0, 0.0));
    let available = ui.available_size();
    let response = Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(if bubble { 34 } else { 16 })
        .inner_margin(14)
        .shadow(Shadow {
            offset: [0, 8],
            blur: 24,
            spread: 0,
            color: Color32::from_black_alpha(if t.dark { 120 } else { 50 }),
        })
        .show(ui, |ui| {
            ui.set_width(width);
            if bubble {
                floating_content(app, ui, t, pos, bubble);
            } else {
                ScrollArea::vertical()
                    .id_salt("floating-viewport-scroll")
                    .max_height(available.y.max(120.0))
                    .auto_shrink([false, false])
                    .show(ui, |ui| {
                        ui.set_width(width);
                        floating_content(app, ui, t, pos, bubble);
                    });
            }
        });
    let inside = ui
        .input(|input| input.pointer.hover_pos())
        .is_some_and(|pointer| response.response.rect.contains(pointer));
    let floating = &mut app.ui.focus.floating;
    if !inside
        && floating.hover_expanded
        && floating.drag_origin.is_none()
        && floating.resize_origin.is_none()
    {
        floating.hover_expanded = false;
    }
    if let Some(next) = floating.pos {
        if next.distance(pos) > 0.5 {
            ui.ctx().send_viewport_cmd(ViewportCommand::OuterPosition(next));
        }
    }
}

pub fn spotlight_viewport_width(mode: SpotlightMode) -> f32 {
    if mode == SpotlightMode::Coach {
        720.0 + 24.0
    } else {
        sf_core::SPOTLIGHT_WIDTH as f32 + 24.0
    }
}

pub fn spotlight_viewport(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    if !app.ui.focus.spotlight.open {
        return;
    }
    let width = spotlight_viewport_width(app.ui.focus.spotlight.mode) - 24.0;
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(16)
        .inner_margin(12)
        .shadow(Shadow {
            offset: [0, 12],
            blur: 32,
            spread: 0,
            color: Color32::from_black_alpha(if t.dark { 130 } else { 60 }),
        })
        .show(ui, |ui| {
            ui.set_width(width);
            let available = ui.available_size();
            ScrollArea::vertical()
                .id_salt("spotlight-viewport-scroll")
                .max_height(available.y.max(80.0))
                .auto_shrink([false, false])
                .show(ui, |ui| {
                    ui.set_width(width);
                    spotlight_content(app, ui, t);
                });
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spotlight_viewport_leaves_room_for_its_frame_margin() {
        assert_eq!(spotlight_viewport_width(SpotlightMode::Task), 504.0);
        assert_eq!(spotlight_viewport_width(SpotlightMode::Journal), 504.0);
        assert_eq!(spotlight_viewport_width(SpotlightMode::Coach), 744.0);
    }

    #[test]
    fn reminder_occurrence_date_uses_the_block_start_date() {
        let date = sf_core::DateKey::new("2026-12-30").unwrap();
        let start = sf_core::timestamp_for(&date, 2.0);
        assert_eq!(reminder_occurrence_date(start.to_millis()).as_str(), "2026-12-30");
        let late = sf_core::timestamp_for(&sf_core::DateKey::new("2026-12-29").unwrap(), 23.0 * 60.0 + 58.0);
        assert_eq!(reminder_occurrence_date(late.to_millis()).as_str(), "2026-12-29");
    }
}
