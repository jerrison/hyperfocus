//! Focus page, focus bar, right-panel session card, pomodoro/music controls
//! and the session summary (port of `FocusPage.tsx` and `components/focus`).

use chrono::Local;
use eframe::egui::*;
use sf_core::{
    date_key_of_timestamp, expand_blocks, focus_clock, focus_history, focus_quality_copy,
    format_duration_ms, resume_label, sort_focus_sessions, stack_tasks, CommandOrigin,
    DesktopCommand, DesktopStatus, FocusClock, FocusSettings, PomodoroPreference,
    ReminderSettings, Timestamp, CHIME_STYLES, MUSIC_STATIONS, POMODORO_PRESETS,
};

use crate::app::SfApp;
use crate::icons::{icon, I};
use crate::state::{Route, SummaryDraft};
use crate::theme::{alpha, resolve_goal_colors, Theme, W};
use crate::widgets::*;

pub const REMINDER_LEADS: [(u32, &str); 5] = [
    (0, "At start time"),
    (60, "1 minute before"),
    (120, "2 minutes before"),
    (300, "5 minutes before"),
    (600, "10 minutes before"),
];

pub fn format_time_ms(ms: i64) -> String {
    let timestamp = Timestamp::from_millis(ms);
    timestamp
        .to_datetime()
        .with_timezone(&Local)
        .format("%-I:%M %p")
        .to_string()
}

pub fn reminder_lead_label(seconds: u32) -> &'static str {
    REMINDER_LEADS
        .iter()
        .find(|(value, _)| *value == seconds)
        .map_or("2 minutes before", |(_, label)| label)
}

pub fn focus_ring(
    ui: &mut Ui,
    size: f32,
    stroke: f32,
    progress: f64,
    color: Color32,
    track: Color32,
    text: Option<&str>,
    text_size: f32,
    fg: Color32,
) -> Response {
    let (rect, response) = ui.allocate_exact_size(vec2(size, size), Sense::hover());
    let center = rect.center();
    let radius = ((size - stroke) / 2.0).max(1.0);
    let painter = ui.painter();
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
    if let Some(text) = text {
        put(
            painter,
            center,
            Align2::CENTER_CENTER,
            text,
            text_size,
            W::S,
            fg,
        );
    }
    response
}

pub fn choice_button(ui: &mut Ui, t: &Theme, label: &str, active: bool) -> bool {
    let g = ui.painter().layout_no_wrap(
        label.to_string(),
        font(12.0, if active { W::M } else { W::R }),
        t.fg,
    );
    let (rect, r) = ui.allocate_exact_size(vec2(g.size().x + 20.0, 28.0), Sense::click());
    let hot = r.hovered();
    let (bg, line) = if active {
        (alpha(t.fg, 0.08), Stroke::new(1.0, t.fg))
    } else if hot {
        (t.hover, Stroke::new(1.0, t.border))
    } else {
        (t.card, Stroke::new(1.0, t.border))
    };
    ui.painter().rect(rect, 8, bg, line, StrokeKind::Inside);
    ui.painter().galley(
        pos2(rect.center().x - g.size().x / 2.0, rect.center().y - g.size().y / 2.0),
        g,
        t.fg,
    );
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, label));
    r.on_hover_cursor(CursorIcon::PointingHand).clicked()
}

fn bar_icon_button(ui: &mut Ui, rect: Rect, id: &str, i: I, tip: &str, color: Color32) -> bool {
    let r = ui.interact(rect, ui.id().with(("focus-bar", id)), Sense::click());
    if r.hovered() {
        ui.painter().rect_filled(rect, 8, Color32::from_black_alpha(22));
    }
    icon(ui.painter(), i, rect.center(), 15.0, color);
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, tip));
    r.on_hover_text(tip).on_hover_cursor(CursorIcon::PointingHand).clicked()
}

fn section_card(ui: &mut Ui, t: &Theme, add: impl FnOnce(&mut Ui)) {
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .inner_margin(16)
        .show(ui, |ui| {
            ui.set_width((ui.available_width() - 32.0).max(0.0));
            add(ui);
        });
}

fn bar_clock_text(clock: &FocusClock) -> String {
    if clock.is_break {
        format!("Break · {}", clock.clock)
    } else {
        clock.clock.clone()
    }
}

pub fn focus_bar(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let snapshot = app.ui.focus.snapshot.clone();
    if snapshot.status == DesktopStatus::Idle {
        return;
    }
    let now_ms = app.ui.focus.snapshot_at;
    let clock = focus_clock(&snapshot, now_ms, now_ms);
    let colors = resolve_goal_colors(
        snapshot.current_task.as_ref().and_then(|task| task.goal_color.as_deref()),
        t.dark,
    );
    let title = snapshot
        .current_task
        .as_ref()
        .map_or_else(|| "Focus".to_string(), |task| task.title.clone());
    let paused = snapshot.status == DesktopStatus::Paused;
    let resume = resume_label(&snapshot);
    let rect = ui.max_rect();
    ui.painter().rect_filled(rect, 0, colors.event_color);
    let inner = rect.shrink2(vec2(12.0, 0.0));
    let controls_w = 190.0;
    let left_rect = Rect::from_min_max(inner.min, pos2(inner.right() - controls_w, inner.bottom()));
    let right_rect = Rect::from_min_max(pos2(inner.right() - controls_w, inner.top()), inner.max);

    let mut child = ui.new_child(
        UiBuilder::new()
            .max_rect(left_rect)
            .layout(Layout::left_to_right(Align::Center)),
    );
    let (dot_rect, _) = child.allocate_exact_size(vec2(14.0, 44.0), Sense::hover());
    child.painter().circle_filled(
        pos2(dot_rect.center().x - 2.0, dot_rect.center().y),
        4.0,
        colors.line_color,
    );
    let title_resp = child.add(
        Label::new(rt(title.clone(), 13.0, W::M, colors.text_color))
            .sense(Sense::click())
            .truncate(),
    );
    title_resp.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, format!("Open {title}")));
    let title_resp = title_resp.on_hover_cursor(CursorIcon::PointingHand);
    if paused {
        child.label(rt("Paused", 11.0, W::R, colors.text_color.gamma_multiply(0.8)));
    }
    if title_resp.clicked() {
        if let Some(block_id) = snapshot.current_task.as_ref().and_then(|task| task.block_id) {
            let today = app.ws.today.clone();
            app.ui.select_block(block_id, today.clone());
            app.ui.current_date = today;
        }
        app.ui.route = Route::Calendar;
    }

    let mut right = ui.new_child(
        UiBuilder::new()
            .max_rect(right_rect)
            .layout(Layout::right_to_left(Align::Center)),
    );
    let (finish_rect, _) = right.allocate_exact_size(vec2(28.0, 28.0), Sense::hover());
    if bar_icon_button(&mut right, finish_rect, "finish", I::Check, "Finish focus", colors.text_color) {
        app.focus_command(DesktopCommand::Finish {
            origin: Some(CommandOrigin::Main),
        });
    }
    let (toggle_rect, _) = right.allocate_exact_size(vec2(28.0, 28.0), Sense::hover());
    if paused {
        if bar_icon_button(&mut right, toggle_rect, "resume", I::Play, resume, colors.text_color) {
            app.focus_command(DesktopCommand::Resume);
        }
    } else if bar_icon_button(&mut right, toggle_rect, "pause", I::Pause, "Pause focus", colors.text_color) {
        app.focus_command(DesktopCommand::Pause);
    }
    let clock_text = bar_clock_text(&clock);
    right.label(rt(clock_text, 13.0, W::S, colors.text_color));
}

pub fn focus_session_card(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let snapshot = app.ui.focus.snapshot.clone();
    if snapshot.status == DesktopStatus::Idle {
        return;
    }
    let now_ms = app.ui.focus.snapshot_at;
    let clock = focus_clock(&snapshot, now_ms, now_ms);
    let colors = resolve_goal_colors(
        snapshot.current_task.as_ref().and_then(|task| task.goal_color.as_deref()),
        t.dark,
    );
    let paused = snapshot.status == DesktopStatus::Paused;
    let resume = resume_label(&snapshot);
    let live_quality = sf_core::compute_focus_quality(
        clock.elapsed_ms,
        snapshot.planned_ms,
        snapshot.distraction_paused_ms,
    );
    let today_key = app.ws.today.clone();
    let history = focus_history(&app.ws.focus_sessions, &today_key, 1);
    let started_today = snapshot
        .session_started_at
        .as_ref()
        .is_some_and(|started| date_key_of_timestamp(started) == today_key);
    let today_ms = history.today_ms + if started_today { clock.elapsed_ms } else { 0 };
    let title = snapshot
        .current_task
        .as_ref()
        .map_or_else(|| "Focus session".to_string(), |task| task.title.clone());
    let status_label = if paused {
        "Paused"
    } else if clock.is_break {
        "On break"
    } else {
        "Focusing"
    };
    let clock_text = bar_clock_text(&clock);

    section_card(ui, t, |ui| {
        ui.horizontal(|ui| {
            focus_ring(
                ui,
                56.0,
                5.0,
                clock.progress,
                colors.line_color,
                t.track,
                Some(&clock.clock),
                11.0,
                t.fg,
            );
            ui.add_space(4.0);
            ui.vertical(|ui| {
                ui.label(rt(status_label, 11.0, W::M, t.muted));
                ui.add(Label::new(rt(title.clone(), 13.0, W::S, t.fg)).truncate());
                ui.label(rt(clock_text.clone(), 11.0, W::R, t.muted));
            });
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let (finish_rect, _) = ui.allocate_exact_size(vec2(28.0, 28.0), Sense::hover());
                if icon_btn(ui, finish_rect, "card-finish", I::Check, 14.0, t, "Finish focus").clicked() {
                    app.focus_command(DesktopCommand::Finish {
                        origin: Some(CommandOrigin::Main),
                    });
                }
                let (toggle_rect, _) = ui.allocate_exact_size(vec2(28.0, 28.0), Sense::hover());
                if paused {
                    if icon_btn(ui, toggle_rect, "card-resume", I::Play, 14.0, t, resume).clicked() {
                        app.focus_command(DesktopCommand::Resume);
                    }
                } else if icon_btn(ui, toggle_rect, "card-pause", I::Pause, 14.0, t, "Pause focus").clicked() {
                    app.focus_command(DesktopCommand::Pause);
                }
            });
        });
        ui.add_space(8.0);
        Frame::new()
            .fill(t.surface2)
            .stroke(Stroke::new(1.0, t.border_soft))
            .corner_radius(8)
            .inner_margin(10)
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    focus_ring(
                        ui,
                        40.0,
                        4.0,
                        live_quality as f64 / 100.0,
                        colors.line_color,
                        t.track,
                        Some(&live_quality.to_string()),
                        11.0,
                        t.fg,
                    );
                    ui.add_space(4.0);
                    ui.vertical(|ui| {
                        ui.label(rt("Focus quality", 11.0, W::M, t.muted));
                        ui.label(rt(focus_quality_copy(live_quality), 11.0, W::R, t.fg));
                    });
                });
            });
        ui.add_space(6.0);
        ui.label(rt(
            format!("Today · {} focused", format_duration_ms(today_ms)),
            11.0,
            W::R,
            t.muted,
        ));
    });
}

pub fn pomodoro_controls(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let snapshot = app.ui.focus.snapshot.clone();
    let pref = app.ws.focus_settings.pomodoro;
    let phase = snapshot.pomodoro.map(|item| item.phase);
    let phase_label = match phase {
        Some(sf_core::PomodoroPhase::Work) => Some("Work"),
        Some(sf_core::PomodoroPhase::Break) => Some("Break"),
        Some(sf_core::PomodoroPhase::Overtime) => Some("Overtime"),
        None => None,
    };
    let mut next: Option<PomodoroPreference> = None;
    section_card(ui, t, |ui| {
        ui.horizontal(|ui| {
            ui.label(rt("Pomodoro", 13.0, W::S, t.fg));
            if let Some(label) = phase_label {
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.label(rt(label, 11.0, W::R, t.muted));
                });
            }
        });
        ui.add_space(4.0);
        ui.horizontal_wrapped(|ui| {
            if choice_button(ui, t, "Off", !pref.enabled) {
                next = Some(PomodoroPreference {
                    enabled: false,
                    work_minutes: pref.work_minutes,
                    break_minutes: pref.break_minutes,
                });
            }
            for preset in POMODORO_PRESETS {
                let active = pref.enabled
                    && pref.work_minutes == preset.work_minutes
                    && pref.break_minutes == preset.break_minutes;
                let label = format!("{} / {}", preset.work_minutes, preset.break_minutes);
                if choice_button(ui, t, &label, active) {
                    next = Some(PomodoroPreference {
                        enabled: true,
                        work_minutes: preset.work_minutes,
                        break_minutes: preset.break_minutes,
                    });
                }
            }
        });
    });
    if let Some(pref) = next {
        app.focus_command(DesktopCommand::SetPomodoro { pref });
    }
}

fn music_icon_button(ui: &mut Ui, t: &Theme, icon_id: I, tip: &str, enabled: bool) -> bool {
    let (rect, r) = ui.allocate_exact_size(vec2(32.0, 32.0), if enabled { Sense::click() } else { Sense::hover() });
    let hot = enabled && r.hovered();
    ui.painter().circle_stroke(
        rect.center(),
        15.5,
        Stroke::new(1.0, if hot { t.border_strong } else { t.border }),
    );
    if hot {
        ui.painter().circle_filled(rect.center(), 15.5, t.hover);
    }
    icon(
        ui.painter(),
        icon_id,
        rect.center(),
        14.0,
        if enabled { t.fg } else { t.disabled },
    );
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, enabled, tip));
    if enabled {
        r.on_hover_text(tip).on_hover_cursor(CursorIcon::PointingHand).clicked()
    } else {
        false
    }
}

fn volume_slider(ui: &mut Ui, t: &Theme, value: u32) -> Option<u32> {
    let (rect, r) = ui.allocate_exact_size(vec2(ui.available_width().max(60.0), 22.0), Sense::click_and_drag());
    let track = Rect::from_min_max(
        pos2(rect.left(), rect.center().y - 2.0),
        pos2(rect.right(), rect.center().y + 2.0),
    );
    ui.painter().rect_filled(track, 2, t.track);
    let fraction = value.min(100) as f32 / 100.0;
    let fill = Rect::from_min_max(track.min, pos2(track.left() + track.width() * fraction, track.bottom()));
    ui.painter().rect_filled(fill, 2, t.fg);
    ui.painter()
        .circle_filled(pos2(track.left() + track.width() * fraction, rect.center().y), 6.0, t.fg);
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Slider, true, "Music volume"));
    let r = r.on_hover_cursor(CursorIcon::PointingHand);
    if r.clicked() || r.dragged() {
        if let Some(pointer) = ui.ctx().pointer_interact_pos() {
            let next = ((pointer.x - track.left()) / track.width().max(1.0) * 100.0).round();
            return Some(sf_core::clamp_music_volume(next as f64));
        }
    }
    None
}

pub fn music_controls(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let snapshot = app.ui.focus.snapshot.clone();
    let music = snapshot.music.clone();
    let station = music.station.map(sf_core::music_station);
    let track = station.map(|station| sf_core::resolve_track(station.id, music.track.as_deref()));
    let chime_style = app.ws.focus_settings.chime_style;
    let mut command: Option<DesktopCommand> = None;
    section_card(ui, t, |ui| {
        ui.horizontal(|ui| {
            ui.label(rt("Music", 13.0, W::S, t.fg));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let tip = if music.is_playing { "Mute music" } else { "Play music" };
                if music_icon_button(ui, t, if music.is_playing { I::Pause } else { I::Play }, tip, music.station.is_some()) {
                    command = Some(DesktopCommand::ToggleMusic);
                }
            });
        });
        ui.add_space(4.0);
        ui.columns(2, |cols| {
            for (index, item) in MUSIC_STATIONS.iter().enumerate() {
                let column = index % 2;
                let ui = &mut cols[column];
                let active = music.station == Some(item.id);
                let label = item.label;
                let desc = item.description;
                let (rect, r) = ui.allocate_exact_size(vec2(ui.available_width(), 52.0), Sense::click());
                let hot = r.hovered();
                let (bg, line) = if active {
                    (alpha(t.fg, 0.08), Stroke::new(1.0, t.fg))
                } else if hot {
                    (t.hover, Stroke::new(1.0, t.border))
                } else {
                    (t.card, Stroke::new(1.0, t.border))
                };
                ui.painter().rect(rect, 8, bg, line, StrokeKind::Inside);
                put_cut(
                    ui.painter(),
                    pos2(rect.left() + 10.0, rect.top() + 16.0),
                    label,
                    12.0,
                    if active { W::M } else { W::R },
                    t.fg,
                    rect.width() - 20.0,
                );
                let galley = cut(
                    ui.painter(),
                    desc,
                    font(10.0, W::R),
                    t.muted,
                    rect.width() - 20.0,
                    2,
                );
                ui.painter().galley(pos2(rect.left() + 10.0, rect.top() + 25.0), galley, t.muted);
                r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, label));
                if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                    command = Some(DesktopCommand::SelectStation {
                        station: Some(item.id),
                        track: Some(sf_core::default_track_for_station(item.id).id.to_string()),
                    });
                }
                ui.add_space(6.0);
            }
        });
        ui.add_space(6.0);
        ui.horizontal(|ui| {
            if choice_button(ui, t, "Turn off", music.station.is_none()) {
                command = Some(DesktopCommand::SelectStation {
                    station: None,
                    track: None,
                });
            }
            if let Some(station) = station {
                if station.tracks.len() > 1 {
                    let current = track.map_or("", |item| item.id);
                    let current_label = track.map_or(station.label, |item| item.label);
                    let options: Vec<(String, String)> = station
                        .tracks
                        .iter()
                        .map(|item| (item.id.to_string(), item.label.to_string()))
                        .collect();
                    let width = (ui.available_width() - 8.0).max(120.0);
                    let _ = current;
                    if let Some(picked) = dropdown(ui, t, "music-track", "Track", current_label, &options, width) {
                        command = Some(DesktopCommand::SelectTrack { track: Some(picked) });
                    }
                } else {
                    ui.label(rt(track.map_or(station.label, |item| item.label), 11.0, W::R, t.muted));
                }
            } else {
                ui.label(rt("No station selected", 11.0, W::R, t.muted));
            }
        });
        ui.add_space(4.0);
        ui.horizontal(|ui| {
            icon(ui.painter(), I::Music, pos2(ui.cursor().left() + 8.0, ui.cursor().top() + 11.0), 14.0, t.muted);
            ui.add_space(18.0);
            if let Some(volume) = volume_slider(ui, t, music.volume) {
                command = Some(DesktopCommand::SetMusicVolume { volume });
            }
            ui.label(rt(music.volume.to_string(), 11.0, W::R, t.fg));
        });
        ui.add_space(4.0);
        ui.horizontal(|ui| {
            ui.label(rt("Chime", 11.0, W::R, t.muted));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let options: Vec<(String, String)> = CHIME_STYLES
                    .iter()
                    .map(|item| (chime_style_key(item.id).to_string(), item.label.to_string()))
                    .collect();
                if let Some(picked) = dropdown(
                    ui,
                    t,
                    "chime-style",
                    "Chime style",
                    sf_core::chime_style_label(chime_style),
                    &options,
                    150.0,
                ) {
                    if let Some(style) = CHIME_STYLES.iter().find(|item| chime_style_key(item.id) == picked) {
                        command = Some(DesktopCommand::SetChimeStyle { style: style.id });
                    }
                }
            });
        });
    });
    if let Some(command) = command {
        app.focus_command(command);
    }
}

fn chime_style_key(style: sf_core::ChimeStyle) -> &'static str {
    match style {
        sf_core::ChimeStyle::Off => "off",
        sf_core::ChimeStyle::Chime => "chime",
        sf_core::ChimeStyle::Bowl => "bowl",
        sf_core::ChimeStyle::Wood => "wood",
        sf_core::ChimeStyle::Kalimba => "kalimba",
        sf_core::ChimeStyle::Glass => "glass",
        sf_core::ChimeStyle::Digital => "digital",
    }
}

fn focus_settings_card(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let focus_settings: FocusSettings = app.ws.focus_settings.clone();
    let reminder_settings: ReminderSettings = app.ws.reminder_settings.clone();
    let mut command: Option<DesktopCommand> = None;
    section_card(ui, t, |ui| {
        ui.label(rt("Settings", 13.0, W::S, t.fg));
        ui.add_space(2.0);
        if toggle_row(ui, t, "Update block times after focus", focus_settings.update_block_times) {
            command = Some(DesktopCommand::SetUpdateBlockTimes {
                value: !focus_settings.update_block_times,
            });
        }
        if toggle_row(ui, t, "Show floating timer when focus starts", focus_settings.auto_show_widget) {
            command = Some(DesktopCommand::ToggleAutoShow);
        }
        if toggle_row(ui, t, "Minimise floating timer to bubble", focus_settings.widget_mini) {
            command = Some(DesktopCommand::ToggleWidgetMini);
        }
        if toggle_row(ui, t, "Block reminders", reminder_settings.enabled) {
            command = Some(DesktopCommand::ToggleBlockReminders);
        }
        ui.horizontal(|ui| {
            ui.label(rt("Remind me before a block", 12.0, W::R, t.fg));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let options: Vec<(String, String)> = REMINDER_LEADS
                    .iter()
                    .map(|(value, label)| (value.to_string(), label.to_string()))
                    .collect();
                if let Some(picked) = dropdown(
                    ui,
                    t,
                    "reminder-lead",
                    "Reminder lead time",
                    reminder_lead_label(reminder_settings.lead_seconds),
                    &options,
                    150.0,
                ) {
                    if let Ok(lead_seconds) = picked.parse::<u32>() {
                        command = Some(DesktopCommand::SetReminderLead { lead_seconds });
                    }
                }
            });
        });
    });
    if let Some(command) = command {
        app.focus_command(command);
    }
}

fn start_focus_row(
    ui: &mut Ui,
    t: &Theme,
    title: &str,
    meta: Option<&str>,
    running: bool,
    label: &str,
) -> bool {
    let width = ui.available_width();
    let (rect, _) = ui.allocate_exact_size(vec2(width, 30.0), Sense::hover());
    if ui.rect_contains_pointer(rect) {
        ui.painter().rect_filled(rect, 6, t.hover);
    }
    let mut title_x = rect.left() + 6.0;
    let button_w = 106.0;
    let title_w = (rect.width() - button_w - 24.0).max(40.0);
    if let Some(meta) = meta {
        let g = ui.painter().layout_no_wrap(meta.to_string(), font(11.0, W::R), t.muted);
        let mw = g.size().x;
        let meta_pos = pos2(rect.right() - button_w - 10.0 - mw, rect.center().y - g.size().y / 2.0);
        ui.painter().galley(meta_pos, g, t.muted);
        let _ = title_x;
        title_x = rect.left() + 6.0;
        let _ = title_x;
        put_cut(
            ui.painter(),
            pos2(rect.left() + 6.0, rect.center().y),
            title,
            12.0,
            W::R,
            t.fg,
            (rect.width() - button_w - mw - 30.0).max(30.0),
        );
    } else {
        put_cut(
            ui.painter(),
            pos2(rect.left() + 6.0, rect.center().y),
            title,
            12.0,
            W::R,
            t.fg,
            title_w,
        );
    }
    let button_rect = Rect::from_min_size(
        pos2(rect.right() - button_w - 4.0, rect.center().y - 14.0),
        vec2(button_w, 28.0),
    );
    let mut child = ui.new_child(
        UiBuilder::new()
            .max_rect(button_rect)
            .layout(Layout::left_to_right(Align::Center)),
    );
    button_labeled(
        &mut child,
        t,
        Some(I::Play),
        "Start focus",
        label,
        Look::Outline,
        vec2(button_w, 28.0),
        !running,
    )
    .clicked()
}

fn start_focus_card(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let snapshot = app.ui.focus.snapshot.clone();
    let running = snapshot.status != DesktopStatus::Idle;
    let today = app.ws.today.clone();
    let clock24 = app.ws.calendar_settings.time_format == sf_core::TimeFormat::TwentyFourHour;
    let archived: Vec<sf_core::GoalId> = app
        .ws
        .goals
        .iter()
        .filter(|goal| goal.archived)
        .map(|goal| goal.id)
        .collect();
    let today_blocks: Vec<(sf_core::BlockId, String, String)> = expand_blocks(&app.ws.blocks, &today, &today)
        .into_iter()
        .filter(|occurrence| {
            !occurrence.block.is_completed
                && !occurrence.block.is_all_day
                && occurrence.block.block_type != sf_core::BlockType::Protected
                && !occurrence
                    .block
                    .goal_id
                    .is_some_and(|goal_id| archived.contains(&goal_id))
        })
        .map(|occurrence| {
            (
                occurrence.block.id,
                occurrence.block.title.clone(),
                format!(
                    "{} – {}",
                    format_time(occurrence.start_minutes, clock24),
                    format_time(occurrence.end_minutes, clock24)
                ),
            )
        })
        .collect();
    let planned_tasks: Vec<sf_core::Task> = stack_tasks(&app.ws.tasks, &today)
        .into_iter()
        .filter(|task| !task.goal_id.is_some_and(|goal_id| archived.contains(&goal_id)))
        .collect();
    let planned_ids: Vec<sf_core::TaskId> = planned_tasks.iter().map(|task| task.id).collect();
    let block_task_ids: Vec<sf_core::TaskId> = today_blocks
        .iter()
        .filter_map(|(block_id, _, _)| app.ws.block(*block_id).and_then(|block| block.task_id))
        .collect();
    let mut open_tasks: Vec<sf_core::Task> = app
        .ws
        .tasks
        .iter()
        .filter(|task| {
            task.completed_at.is_none()
                && !task.is_habit
                && !planned_ids.contains(&task.id)
                && !block_task_ids.contains(&task.id)
                && !task.goal_id.is_some_and(|goal_id| archived.contains(&goal_id))
        })
        .cloned()
        .collect();
    open_tasks.sort_by(|a, b| {
        a.order
            .cmp(&b.order)
            .then_with(|| a.created_at.as_str().cmp(b.created_at.as_str()))
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });

    let mut start_block: Option<sf_core::BlockId> = None;
    let mut start_task: Option<sf_core::TaskId> = None;
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .inner_margin(16)
        .show(ui, |ui| {
            ui.set_width((ui.available_width() - 32.0).max(0.0));
            ui.label(rt("Start focus", 13.0, W::S, t.fg));
            if running {
                ui.label(rt(
                    "A focus session is in progress. Finish it to start another.",
                    11.0,
                    W::R,
                    t.muted,
                ));
            }
            ui.add_space(6.0);
            ui.label(rt("Today's blocks", 11.0, W::M, t.muted));
            if today_blocks.is_empty() {
                ui.label(rt("No blocks scheduled for today.", 11.0, W::R, t.muted));
            } else {
                for (block_id, title, time) in &today_blocks {
                    if start_focus_row(
                        ui,
                        t,
                        title,
                        Some(time),
                        running,
                        &format!("Start focus on {title}"),
                    ) {
                        start_block = Some(*block_id);
                    }
                }
            }
            ui.add_space(6.0);
            ui.label(rt("Planned tasks", 11.0, W::M, t.muted));
            if planned_tasks.is_empty() {
                ui.label(rt("No tasks planned for today.", 11.0, W::R, t.muted));
            } else {
                for task in &planned_tasks {
                    if start_focus_row(
                        ui,
                        t,
                        &task.title,
                        None,
                        running,
                        &format!("Start focus on {}", task.title),
                    ) {
                        start_task = Some(task.id);
                    }
                }
            }
            ui.add_space(6.0);
            ui.label(rt("Open tasks", 11.0, W::M, t.muted));
            if open_tasks.is_empty() {
                ui.label(rt("No open tasks.", 11.0, W::R, t.muted));
            } else {
                ScrollArea::vertical()
                    .id_salt("focus-open-tasks")
                    .max_height(170.0)
                    .auto_shrink([false, true])
                    .show(ui, |ui| {
                        for task in &open_tasks {
                            if start_focus_row(
                                ui,
                                t,
                                &task.title,
                                None,
                                running,
                                &format!("Start focus on {}", task.title),
                            ) {
                                start_task = Some(task.id);
                            }
                        }
                    });
            }
        });
    if let Some(block_id) = start_block {
        app.start_focus_block(block_id, Some(today));
    } else if let Some(task_id) = start_task {
        app.start_focus_task(task_id);
    }
}

fn history_section(app: &SfApp, ui: &mut Ui, t: &Theme) {
    let today = app.ws.today.clone();
    let history = focus_history(&app.ws.focus_sessions, &today, 7);
    let ended: Vec<sf_core::FocusSession> = sort_focus_sessions(&app.ws.focus_sessions)
        .into_iter()
        .filter(|session| {
            session.status == sf_core::FocusSessionStatus::Ended
                && session
                    .ended_at
                    .as_ref()
                    .is_some_and(|ended| date_key_of_timestamp(ended) == today)
        })
        .collect();
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .inner_margin(16)
        .show(ui, |ui| {
            ui.set_width((ui.available_width() - 32.0).max(0.0));
            ui.horizontal(|ui| {
                ui.label(rt("Focus history", 13.0, W::S, t.fg));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.label(rt(
                        format!(
                            "{} {} · {} total",
                            history.total_sessions,
                            if history.total_sessions == 1 { "session" } else { "sessions" },
                            format_duration_ms(history.total_ms)
                        ),
                        11.0,
                        W::R,
                        t.muted,
                    ));
                });
            });
            ui.add_space(6.0);
            let max_ms = history.days.iter().map(|day| day.focused_ms).max().unwrap_or(0).max(1);
            for day in &history.days {
                ui.horizontal(|ui| {
                    ui.add_sized(
                        vec2(56.0, 16.0),
                        Label::new(rt(format_short_date(&day.date_key), 11.0, W::R, t.muted)),
                    );
                    let width = (ui.available_width() - 70.0).max(60.0);
                    let (rect, _) = ui.allocate_exact_size(vec2(width, 8.0), Sense::hover());
                    ui.painter().rect_filled(rect, 4, t.track);
                    let fraction = day.focused_ms as f32 / max_ms as f32;
                    if fraction > 0.0 {
                        let fill = Rect::from_min_size(rect.min, vec2((rect.width() * fraction).max(8.0), 8.0));
                        ui.painter().rect_filled(fill, 4, t.success);
                    }
                    ui.label(rt(format_duration_ms(day.focused_ms), 11.0, W::R, t.fg));
                });
            }
            ui.add_space(8.0);
            ui.label(rt("Today's sessions", 11.0, W::M, t.muted));
            if ended.is_empty() {
                ui.label(rt("No finished sessions yet today.", 11.0, W::R, t.muted));
            } else {
                for session in &ended {
                    Frame::new()
                        .fill(t.card)
                        .stroke(Stroke::new(1.0, t.border_soft))
                        .corner_radius(8)
                        .inner_margin(Margin::symmetric(10, 6))
                        .show(ui, |ui| {
                            ui.horizontal(|ui| {
                                let label = session.label.clone().unwrap_or_else(|| "Focus session".to_string());
                                ui.add(Label::new(rt(label, 12.0, W::R, t.fg)).truncate());
                                let started = session
                                    .started_at
                                    .to_millis();
                                let ended_ms = session.ended_at.as_ref().map_or(started, |item| item.to_millis());
                                ui.label(rt(
                                    format!("{} – {}", format_time_ms(started), format_time_ms(ended_ms)),
                                    11.0,
                                    W::R,
                                    t.muted,
                                ));
                                ui.label(rt(
                                    format_duration_ms(session.actual_focus_duration_ms.unwrap_or(0) as i64),
                                    11.0,
                                    W::R,
                                    t.fg,
                                ));
                                if let Some(quality) = session.focus_quality {
                                    let quality = quality as u32;
                                    let band = sf_core::focus_quality_band(quality);
                                    let (bg, fg) = match band {
                                        sf_core::FocusQualityBand::LockedIn
                                        | sf_core::FocusQualityBand::Solid => {
                                            (t.success_surface, t.success_text)
                                        }
                                        sf_core::FocusQualityBand::InAndOut => {
                                            (t.warning_surface, t.warning_text)
                                        }
                                        sf_core::FocusQualityBand::Tough => {
                                            (t.destructive_surface, t.destructive_text)
                                        }
                                    };
                                    let g = ui.painter().layout_no_wrap(
                                        format!("{quality}%"),
                                        font(10.0, W::M),
                                        fg,
                                    );
                                    let (rect, r) = ui.allocate_exact_size(
                                        vec2(g.size().x + 14.0, 18.0),
                                        Sense::hover(),
                                    );
                                    ui.painter().rect_filled(rect, 9, bg);
                                    ui.painter().galley(
                                        pos2(rect.center().x - g.size().x / 2.0, rect.center().y - g.size().y / 2.0),
                                        g,
                                        fg,
                                    );
                                    r.on_hover_text(focus_quality_copy(quality));
                                }
                            });
                        });
                }
            }
        });
}

fn stats_card(ui: &mut Ui, t: &Theme, history: &sf_core::FocusHistorySummary, average: Option<u32>) {
    Frame::new()
        .fill(t.surface2)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .inner_margin(Margin::symmetric(16, 12))
        .show(ui, |ui| {
            ui.allocate_ui_with_layout(
                vec2(368.0, 44.0),
                Layout::left_to_right(Align::Center),
                |ui| {
                    for (label, value) in [
                        ("Finished today", format_duration_ms(history.today_ms)),
                        ("Sessions", history.today_sessions.to_string()),
                        (
                            "Avg quality",
                            average.map_or_else(|| "—".to_string(), |value| format!("{value}%")),
                        ),
                    ] {
                        ui.allocate_ui_with_layout(
                            vec2(116.0, 44.0),
                            Layout::top_down(Align::Min),
                            |ui| {
                                ui.label(rt(label, 11.0, W::R, t.muted));
                                ui.label(rt(value, 18.0, W::S, t.fg));
                            },
                        );
                    }
                },
            );
        });
}

pub fn focus_page(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let full = ui.available_rect_before_wrap();
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .show(ui, |ui| {
            ui.set_min_size(full.size() - vec2(2.0, 2.0));
            ui.set_max_width(full.width() - 2.0);
            ScrollArea::vertical()
                .id_salt("focus-page-scroll")
                .auto_shrink([false, false])
                .show(ui, |ui| {
                    Frame::new().inner_margin(24).show(ui, |ui| {
                        let snapshot = app.ui.focus.snapshot.clone();
                        let running = snapshot.status != DesktopStatus::Idle;
                        let paused = snapshot.status == DesktopStatus::Paused;
                        let resume = resume_label(&snapshot);
                        let today = app.ws.today.clone();
                        let history = focus_history(&app.ws.focus_sessions, &today, 7);
                        let ended_today: Vec<u32> = app
                            .ws
                            .focus_sessions
                            .iter()
                            .filter(|session| {
                                session.status == sf_core::FocusSessionStatus::Ended
                                    && session
                                        .ended_at
                                        .as_ref()
                                        .is_some_and(|ended| date_key_of_timestamp(ended) == today)
                            })
                            .filter_map(|session| session.focus_quality.map(|quality| quality as u32))
                            .collect();
                        let average = if ended_today.is_empty() {
                            None
                        } else {
                            Some(
                                (ended_today.iter().map(|value| *value as f64).sum::<f64>()
                                    / ended_today.len() as f64)
                                    .round() as u32,
                            )
                        };
                        ui.horizontal(|ui| {
                            let total_w = ui.available_width();
                            let stats_w = 400.0;
                            let left_w = (total_w - stats_w - 16.0).max(220.0);
                            ui.allocate_ui_with_layout(
                                vec2(left_w, 104.0),
                                Layout::top_down(Align::Min),
                                |ui| {
                                    let (rect, _) = ui.allocate_exact_size(vec2(40.0, 40.0), Sense::hover());
                                    ui.painter().rect_filled(rect, 10, t.surface2);
                                    icon(ui.painter(), I::Timer, rect.center(), 20.0, t.fg);
                                    ui.add_space(4.0);
                                    ui.label(rt("Focus", 26.0, W::S, t.fg));
                                    ui.label(rt(
                                        "Start a focus session, keep a break rhythm, and review your focus quality.",
                                        13.0,
                                        W::R,
                                        t.muted,
                                    ));
                                },
                            );
                            ui.allocate_ui_with_layout(
                                vec2(stats_w, 104.0),
                                Layout::right_to_left(Align::Center),
                                |ui| {
                                    stats_card(ui, t, &history, average);
                                },
                            );
                        });
                        ui.add_space(14.0);
                        if running {
                            focus_session_card(app, ui, t);
                            ui.add_space(8.0);
                            ui.horizontal(|ui| {
                                if paused {
                                    if button(ui, t, Some(I::Play), resume, Look::Primary, vec2(0.0, 32.0), true).clicked() {
                                        app.focus_command(DesktopCommand::Resume);
                                    }
                                } else if button(ui, t, Some(I::Pause), "Pause", Look::Outline, vec2(0.0, 32.0), true).clicked() {
                                    app.focus_command(DesktopCommand::Pause);
                                }
                                if button(ui, t, Some(I::Check), "Finish focus", Look::Outline, vec2(0.0, 32.0), true).clicked() {
                                    app.focus_command(DesktopCommand::Finish {
                                        origin: Some(CommandOrigin::Main),
                                    });
                                }
                                let now_ms = app.ui.focus.snapshot_at;
                                let clock = focus_clock(&snapshot, now_ms, now_ms);
                                ui.label(rt(bar_clock_text(&clock), 12.0, W::R, t.muted));
                            });
                            ui.add_space(12.0);
                        }
                        ui.columns(2, |cols| {
                            start_focus_card(app, &mut cols[0], t);
                            crate::blocking::top_thing_card(app, &mut cols[1], t);
                            cols[1].add_space(12.0);
                            crate::blocking::blocking_card(app, &mut cols[1], t);
                            cols[1].add_space(12.0);
                            pomodoro_controls(app, &mut cols[1], t);
                            cols[1].add_space(12.0);
                            music_controls(app, &mut cols[1], t);
                            cols[1].add_space(12.0);
                            focus_settings_card(app, &mut cols[1], t);
                        });
                        ui.add_space(14.0);
                        history_section(app, ui, t);
                    });
                });
        });
}

fn summary_section_label(ui: &mut Ui, t: &Theme, text: &str) {
    ui.label(rt(text, 11.0, W::M, t.muted));
}

pub fn render_focus_summary(app: &mut SfApp, ui: &mut Ui, t: &Theme, compact: bool) {
    let snapshot = app.ui.focus.snapshot.clone();
    let Some(summary) = snapshot.summary.clone() else {
        return;
    };
    if app
        .ui
        .focus
        .summary_draft
        .as_ref()
        .is_none_or(|draft| draft.session_id != summary.session_id)
    {
        app.ui.focus.summary_draft = Some(SummaryDraft::from_summary(&summary));
    }
    let Some(mut draft) = app.ui.focus.summary_draft.clone() else {
        return;
    };
    let session_id = summary.session_id;
    let mut command: Option<DesktopCommand> = None;
    let mut close = false;
    let width = if compact { ui.available_width().max(300.0) } else { 460.0 };
    ui.set_width(width);
    ui.vertical(|ui| {
        ui.horizontal(|ui| {
            ui.vertical(|ui| {
                ui.label(rt("Session complete", 11.0, W::M, t.muted));
                ui.label(rt("Focus session complete", 20.0, W::S, t.fg));
                if !summary.label.is_empty() {
                    ui.add(Label::new(rt(summary.label.clone(), 12.0, W::R, t.muted)).truncate());
                }
            });
            ui.with_layout(Layout::right_to_left(Align::Min), |ui| {
                let (rect, _) = ui.allocate_exact_size(vec2(26.0, 26.0), Sense::hover());
                if icon_btn(ui, rect, "summary-close", I::Close, 15.0, t, "Close").clicked() {
                    close = true;
                }
            });
        });
        ui.add_space(6.0);
        Frame::new()
            .fill(t.surface2)
            .stroke(Stroke::new(1.0, t.border_soft))
            .corner_radius(12)
            .inner_margin(12)
            .show(ui, |ui| {
                ui.horizontal(|ui| {
                    focus_ring(
                        ui,
                        64.0,
                        5.0,
                        summary.quality as f64 / 100.0,
                        t.success,
                        t.track,
                        Some(&summary.quality.to_string()),
                        13.0,
                        t.fg,
                    );
                    ui.add_space(6.0);
                    ui.vertical(|ui| {
                        ui.label(rt("Focus quality", 11.0, W::M, t.muted));
                        ui.label(rt(summary.quality_copy.clone(), 13.0, W::M, t.fg));
                        let mut detail = format!("Focused {}", format_duration_ms(summary.focused_ms));
                        if summary.paused_ms > 0 {
                            detail.push_str(&format!(" · Paused {}", format_duration_ms(summary.paused_ms)));
                        }
                        ui.label(rt(detail, 11.0, W::R, t.muted));
                    });
                });
            });
        ui.add_space(6.0);
        let total = summary.focused_ms + summary.paused_ms;
        let fraction = if total > 0 {
            summary.focused_ms as f64 / total as f64
        } else {
            1.0
        };
        progress_fill(ui, t, fraction, ui.available_width(), 6.0, t.success);
        if summary.task_title.is_some() && summary.finishable {
            ui.add_space(6.0);
            summary_section_label(ui, t, "Finished this task?");
            ui.horizontal(|ui| {
                let yes_active = draft.task_finished == Some(true);
                if summary_toggle(ui, t, "Yes", yes_active, Some(I::Check)) {
                    draft.task_finished = Some(true);
                    command = Some(DesktopCommand::SetTaskFinished {
                        session_id,
                        finished: true,
                    });
                }
                let no_active = draft.task_finished == Some(false);
                if summary_toggle(ui, t, "Not yet", no_active, None) {
                    draft.task_finished = Some(false);
                    command = Some(DesktopCommand::SetTaskFinished {
                        session_id,
                        finished: false,
                    });
                }
            });
        }
        ui.add_space(6.0);
        summary_section_label(ui, t, "How did it feel?");
        ui.horizontal(|ui| {
            let energizing = draft.energy == Some(sf_core::EnergyRating::Energizing);
            if summary_toggle(ui, t, "Energizing", energizing, None) {
                draft.energy = if energizing {
                    None
                } else {
                    Some(sf_core::EnergyRating::Energizing)
                };
                draft.reflection_saved = false;
            }
            let draining = draft.energy == Some(sf_core::EnergyRating::Draining);
            if summary_toggle(ui, t, "Draining", draining, None) {
                draft.energy = if draining {
                    None
                } else {
                    Some(sf_core::EnergyRating::Draining)
                };
                draft.reflection_saved = false;
            }
        });
        ui.add_space(4.0);
        text_area(
            ui,
            t,
            "summary-reflection",
            "Reflection",
            &mut draft.reflection,
            "Add a reflection…",
            ui.available_width(),
            64.0,
        );
        ui.add_space(4.0);
        ui.horizontal(|ui| {
            let submit = button(
                ui,
                t,
                None,
                "Submit",
                Look::Primary,
                vec2(0.0, 30.0),
                !draft.reflection_saved,
            );
            if submit.clicked() {
                let reflection = draft.reflection.trim();
                command = Some(DesktopCommand::SubmitReflection {
                    session_id,
                    energy_rating: draft.energy,
                    reflection: if reflection.is_empty() {
                        None
                    } else {
                        Some(reflection.to_string())
                    },
                });
                draft.reflection_saved = true;
            }
            if draft.reflection_saved {
                ui.label(rt("Reflection saved.", 11.0, W::R, t.muted));
            }
        });
        ui.add_space(6.0);
        let assessment_text = if draft.assessment_done {
            if draft.assessment == Some(sf_core::FocusAssessmentRating::Down) {
                "Thanks, we'll use this to assess your next session better."
            } else {
                "Thanks for the feedback."
            }
        } else {
            "Was your focus well assessed?"
        };
        ui.horizontal(|ui| {
            let (up_rect, _) = ui.allocate_exact_size(vec2(28.0, 28.0), Sense::hover());
            let up_disabled = draft.assessment_done && draft.assessment == Some(sf_core::FocusAssessmentRating::Up);
            if summary_icon_toggle(
                ui,
                up_rect,
                "summary-up",
                I::ThumbUp,
                "Well assessed",
                draft.assessment == Some(sf_core::FocusAssessmentRating::Up),
                !up_disabled,
                t,
            ) {
                draft.assessment = Some(sf_core::FocusAssessmentRating::Up);
                draft.assessment_done = true;
                draft.feedback_open = false;
                command = Some(DesktopCommand::SubmitAssessment {
                    session_id,
                    rating: sf_core::FocusAssessmentRating::Up,
                    feedback: None,
                });
            }
            let (down_rect, _) = ui.allocate_exact_size(vec2(28.0, 28.0), Sense::hover());
            let down_disabled = draft.assessment_done && draft.assessment == Some(sf_core::FocusAssessmentRating::Down);
            if summary_icon_toggle(
                ui,
                down_rect,
                "summary-down",
                I::ThumbDown,
                "Poorly assessed",
                draft.assessment == Some(sf_core::FocusAssessmentRating::Down),
                !down_disabled,
                t,
            ) {
                draft.assessment = Some(sf_core::FocusAssessmentRating::Down);
                draft.assessment_done = false;
                draft.feedback_open = true;
            }
            ui.label(rt(assessment_text, 11.0, W::R, t.muted));
        });
        if draft.feedback_open && !draft.assessment_done {
            ui.add_space(4.0);
            text_area(
                ui,
                t,
                "summary-feedback",
                "What did we get wrong?",
                &mut draft.feedback,
                "What did we get wrong?",
                ui.available_width(),
                56.0,
            );
            let can_submit = !draft.feedback.trim().is_empty();
            if button(ui, t, None, "Submit", Look::Primary, vec2(0.0, 30.0), can_submit).clicked() {
                let text = draft.feedback.trim().to_string();
                draft.assessment_done = true;
                draft.feedback_open = false;
                command = Some(DesktopCommand::SubmitAssessment {
                    session_id,
                    rating: sf_core::FocusAssessmentRating::Down,
                    feedback: Some(text),
                });
            }
        }
        ui.add_space(6.0);
        divider(ui, t);
        ui.add_space(4.0);
        summary_section_label(ui, t, "Start next");
        let has_next = !snapshot.remaining_blocks.is_empty() || !snapshot.planned_tasks.is_empty();
        if !has_next {
            ui.label(rt("Nothing left scheduled today.", 11.0, W::R, t.muted));
        } else {
            ScrollArea::vertical()
                .id_salt("summary-next-scroll")
                .max_height(160.0)
                .auto_shrink([false, true])
                .show(ui, |ui| {
                    for block in &snapshot.remaining_blocks {
                        let label = format!(
                            "{}  {} – {}",
                            block.task_title,
                            format_time_ms(block.start_ms),
                            format_time_ms(block.end_ms)
                        );
                        if summary_next_row(ui, t, &label) {
                            command = Some(DesktopCommand::StartBlock {
                                block_id: block.block_id,
                                occurrence_date: Some(block.occurrence_date.clone()),
                            });
                        }
                    }
                    for task in &snapshot.planned_tasks {
                        let label = format!("{}  Planned", task.task_title);
                        if summary_next_row(ui, t, &label) {
                            command = Some(DesktopCommand::StartTask {
                                task_id: task.task_id,
                            });
                        }
                    }
                });
        }
    });
    app.ui.focus.summary_draft = Some(draft);
    if close {
        app.focus_command(DesktopCommand::DismissSummary { session_id });
    } else if let Some(command) = command {
        app.focus_command(command);
    }
}

fn summary_toggle(ui: &mut Ui, t: &Theme, label: &str, active: bool, i: Option<I>) -> bool {
    let text = match i {
        Some(_) => format!(" {label}"),
        None => label.to_string(),
    };
    let g = ui.painter().layout_no_wrap(
        text.clone(),
        font(12.0, if active { W::M } else { W::R }),
        t.fg,
    );
    let iw = if i.is_some() { 18.0 } else { 0.0 };
    let (rect, r) = ui.allocate_exact_size(vec2(g.size().x + iw + 20.0, 30.0), Sense::click());
    let hot = r.hovered();
    let (bg, line, fg) = if active {
        (alpha(t.fg, 0.08), Stroke::new(1.0, t.fg), t.fg)
    } else if hot {
        (t.hover, Stroke::new(1.0, t.border), t.fg)
    } else {
        (t.card, Stroke::new(1.0, t.border), t.fg)
    };
    ui.painter().rect(rect, 8, bg, line, StrokeKind::Inside);
    if let Some(i) = i {
        icon(ui.painter(), i, pos2(rect.left() + 16.0, rect.center().y), 13.0, fg);
    }
    ui.painter().galley(
        pos2(rect.left() + 10.0 + iw, rect.center().y - g.size().y / 2.0),
        g,
        fg,
    );
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, label));
    r.on_hover_cursor(CursorIcon::PointingHand).clicked()
}

fn summary_icon_toggle(
    ui: &mut Ui,
    rect: Rect,
    id: &str,
    i: I,
    label: &str,
    active: bool,
    enabled: bool,
    t: &Theme,
) -> bool {
    let sense = if enabled { Sense::click() } else { Sense::hover() };
    let r = ui.interact(rect, ui.id().with(("summary-toggle", id)), sense);
    if r.hovered() && enabled {
        ui.painter().rect_filled(rect, 14, t.hover);
    }
    icon(
        ui.painter(),
        i,
        rect.center(),
        15.0,
        if !enabled {
            t.disabled
        } else if active {
            t.fg
        } else {
            t.muted
        },
    );
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, enabled, label));
    if enabled {
        r.on_hover_text(label).on_hover_cursor(CursorIcon::PointingHand).clicked()
    } else {
        false
    }
}

fn summary_next_row(ui: &mut Ui, t: &Theme, label: &str) -> bool {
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

pub fn render_summary_modal(app: &mut SfApp, ctx: &Context, t: &Theme) {
    let snapshot = app.ui.focus.snapshot.clone();
    let Some(summary) = snapshot.summary.clone() else {
        app.ui.focus.summary_draft = None;
        return;
    };
    if snapshot.summary_owner == Some(sf_core::SummaryOwner::Widget) {
        return;
    }
    let session_id = summary.session_id;
    let modal = Modal::new(Id::new("focus-summary-modal"))
        .frame(modal_frame(t))
        .show(ctx, |ui| {
            render_focus_summary(app, ui, t, false);
        });
    if modal.should_close() {
        app.focus_command(DesktopCommand::DismissSummary { session_id });
    }
}
