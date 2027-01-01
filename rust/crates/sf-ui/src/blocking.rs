//! Focus-page Top Thing and Blocking cards, the Top Thing done dialog and the
//! settings dialog with Blocking, Attention Budget and Top Thing tabs.

use eframe::egui::*;
use sf_core::{
    budget_limit_apps, budget_limit_title, budget_limit_websites, budget_weekdays_label,
    format_budget_minutes, hold_duration_label, normalize_website, preset_locks_during_labels,
    preset_mode_label, preset_summary, shield_minutes_left, shield_time_left_copy,
    top_thing_history, top_thing_history_summary, top_thing_lock_preset, AttentionBudgetItem, AttentionBudgetLimit,
    BlockingLocksDuring, BlockingPreset, BlockingPresetId, BlockingPresetMode, BlockingPresetPatch,
    BudgetLimitState, CompleteTopThingInput, CreateBlockingPresetInput, CreateBudgetLimitInput,
    DesktopAppRef, HoldSeconds, SetTopThingInput, ShieldWindowKind, TopThingDayState,
    TopThingHistoryState, TopThingSettings, HOLD_DURATIONS,
};

use crate::app::SfApp;
use crate::icons::{icon, I};
use crate::state::{SettingsTab, WebsiteAction};
use crate::theme::{Theme, W};
use crate::widgets::*;

const WINDOW_KIND_LABELS: [(ShieldWindowKind, &str); 4] = [
    (ShieldWindowKind::Focus, "Focus session"),
    (ShieldWindowKind::Block, "Protected time"),
    (ShieldWindowKind::Sleep, "Sleep"),
    (ShieldWindowKind::TopThing, "Top Thing"),
];

const LOCK_DURING_OPTIONS: [(&str, &str); 4] = [
    ("focus", "Focus sessions"),
    ("sleep", "Sleep"),
    ("protected_time", "Protected time"),
    ("top_thing", "Top Thing"),
];

const WEEKDAYS: [(u8, &str, &str); 7] = [
    (0, "S", "Sunday"),
    (1, "M", "Monday"),
    (2, "T", "Tuesday"),
    (3, "W", "Wednesday"),
    (4, "T", "Thursday"),
    (5, "F", "Friday"),
    (6, "S", "Saturday"),
];

fn budget_state_label(state: BudgetLimitState) -> &'static str {
    match state {
        BudgetLimitState::Open => "Open",
        BudgetLimitState::Reached => "Closed for today",
        BudgetLimitState::UnlockedForToday => "Open for the rest of today",
        BudgetLimitState::NotToday => "Not scheduled today",
    }
}

fn window_kind_label(kind: ShieldWindowKind) -> &'static str {
    WINDOW_KIND_LABELS
        .iter()
        .find(|(candidate, _)| *candidate == kind)
        .map_or("Lock", |(_, label)| label)
}

fn h2(ui: &mut Ui, t: &Theme, text: &str) {
    ui.label(rt(text, 22.0, W::S, t.fg));
}

fn h3(ui: &mut Ui, t: &Theme, text: &str) {
    ui.label(rt(text, 13.0, W::M, t.fg));
}

fn caption(ui: &mut Ui, t: &Theme, text: &str) {
    ui.label(rt(text, 11.0, W::R, t.muted));
}

fn body(ui: &mut Ui, t: &Theme, text: &str) {
    ui.label(rt(text, 12.0, W::R, t.fg));
}

fn labeled_toggle(ui: &mut Ui, t: &Theme, label: &str, on: bool) -> bool {
    let (rect, mut r) = ui.allocate_exact_size(vec2(32.0, 18.0), Sense::click());
    if r.clicked() {
        r.mark_changed();
    }
    let k = ui.ctx().animate_bool(r.id, on);
    let (fill, knob) = if on {
        (t.fg, t.card)
    } else {
        (if t.dark { t.muted } else { t.border_strong }, t.card)
    };
    ui.painter().rect_filled(rect, 9, fill);
    ui.painter()
        .circle_filled(pos2(rect.left() + 9.0 + 14.0 * k, rect.center().y), 7.0, knob);
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Checkbox, true, label));
    let r = r.on_hover_cursor(CursorIcon::PointingHand);
    r.clicked()
}

fn checkbox_row(ui: &mut Ui, t: &Theme, label: &str, checked: bool) -> bool {
    ui.horizontal(|ui| {
        let r = tick_button(ui, t, label, checked);
        ui.label(rt(label, 12.0, W::R, t.fg));
        r.clicked()
    })
    .inner
}

fn icon_action(ui: &mut Ui, t: &Theme, id: impl std::hash::Hash, i: I, label: &str) -> Response {
    let (rect, _) = ui.allocate_exact_size(vec2(26.0, 26.0), Sense::hover());
    let r = ui.interact(rect, ui.id().with(("icon-action", id)), Sense::click());
    if r.hovered() {
        ui.painter().rect_filled(rect, 13, t.hover);
    }
    icon(ui.painter(), i, rect.center(), 14.0, t.muted);
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, label));
    r.on_hover_cursor(CursorIcon::PointingHand)
}

fn choice_button(ui: &mut Ui, t: &Theme, text: &str, aria_label: &str, active: bool) -> Response {
    let g = ui.painter().layout_no_wrap(
        text.to_string(),
        font(12.0, if active { W::M } else { W::R }),
        if active { t.on_primary } else { t.muted },
    );
    let (rect, r) = ui.allocate_exact_size(vec2(g.size().x + 20.0, 28.0), Sense::click());
    let hot = r.hovered();
    let (bg, fg) = if active {
        (t.fg, t.on_primary)
    } else if hot {
        (t.hover, t.fg)
    } else {
        (t.surface2, t.muted)
    };
    ui.painter().rect_filled(rect, 14, bg);
    ui.painter().galley_with_override_text_color(
        pos2(rect.center().x - g.size().x / 2.0, rect.center().y - g.size().y / 2.0),
        g,
        fg,
    );
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, aria_label));
    r.on_hover_cursor(CursorIcon::PointingHand)
}

fn switch_row(
    ui: &mut Ui,
    t: &Theme,
    title: &str,
    description: &str,
    label: &str,
    checked: bool,
) -> bool {
    let width = ui.available_width();
    ui.allocate_ui_with_layout(vec2(width, 0.0), Layout::left_to_right(Align::Center), |ui| {
        ui.vertical(|ui| {
            ui.set_max_width((width - 48.0).max(120.0));
            body(ui, t, title);
            caption(ui, t, description);
        });
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            labeled_toggle(ui, t, label, checked)
        })
        .inner
    })
    .inner
}

fn card_ui(ui: &mut Ui, t: &Theme, add: impl FnOnce(&mut Ui)) {
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .inner_margin(12)
        .show(ui, |ui| {
            ui.set_width((ui.available_width() - 24.0).max(0.0));
            add(ui);
        });
}

fn patch_preset(app: &mut SfApp, id: BlockingPresetId, patch: BlockingPresetPatch) {
    let now = app.ws.now();
    if app.ws.update_blocking_preset(id, patch, &now).is_some() {
        app.ui.blocking_refresh_requested = true;
    }
}

fn save_toolkit(app: &mut SfApp, mutate: impl FnOnce(&mut sf_core::ToolkitSettings)) {
    let mut toolkit = app.ws.toolkit_settings.clone();
    mutate(&mut toolkit);
    app.ws.save_toolkit_settings(toolkit);
    app.ui.blocking_refresh_requested = true;
}

fn open_tasks(app: &SfApp) -> Vec<sf_core::Task> {
    let mut tasks: Vec<sf_core::Task> = app
        .ws
        .tasks
        .iter()
        .filter(|task| task.completed_at.is_none() && !task.is_habit)
        .cloned()
        .collect();
    tasks.sort_by(|a, b| {
        a.order
            .cmp(&b.order)
            .then_with(|| a.created_at.as_str().cmp(b.created_at.as_str()))
            .then_with(|| a.id.to_string().cmp(&b.id.to_string()))
    });
    tasks
}

pub fn top_thing_card(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    if !app.ws.toolkit_settings.extensions.top_thing {
        return;
    }
    let today = app.ws.today.clone();
    let day = app.ws.top_thing_day(&today);
    let task = day.as_ref().and_then(|day| app.ws.task_by_id(&day.task_id).cloned());
    let settings = app.ws.top_thing_settings.clone();
    let state = app.ws.blocking_state(&app.ws.now());
    let locked_now = state
        .active_windows
        .iter()
        .any(|window| window.kind == ShieldWindowKind::TopThing);
    let tasks = open_tasks(app);
    let selected_label = tasks
        .iter()
        .find(|candidate| candidate.id.to_string() == app.ui.top_thing_selection)
        .map_or_else(|| "Choose a task…".to_string(), |candidate| candidate.title.clone());

    Frame::new()
        .fill(t.surface2)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .inner_margin(14)
        .show(ui, |ui| {
            ui.set_width((ui.available_width() - 28.0).max(0.0));
            ui.horizontal(|ui| {
                icon(ui.painter(), I::Target, pos2(ui.cursor().left() + 8.0, ui.cursor().top() + 8.0), 15.0, t.fg);
                ui.add_space(18.0);
                ui.label(rt("Top Thing", 13.0, W::S, t.fg));
                if locked_now {
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        Frame::new()
                            .fill(t.fg)
                            .corner_radius(10)
                            .inner_margin(Margin::symmetric(8, 2))
                            .show(ui, |ui| {
                                ui.label(rt("Locking distractions", 10.0, W::M, t.on_primary));
                            });
                    });
                }
            });
            ui.add_space(4.0);
            if let (Some(day), Some(task)) = (day.clone(), task.clone()) {
                ui.label(rt(task.title.clone(), 13.0, W::M, t.fg));
                let state_copy = if day.state == TopThingDayState::Done {
                    "Done for today"
                } else if day.lock_off || !settings.keep_closed {
                    "Not locking distractions"
                } else if locked_now {
                    "Locking distractions until it’s done"
                } else {
                    "Lock distractions until it’s done"
                };
                caption(ui, t, state_copy);
                if let Some(note) = &day.done_note {
                    Frame::new()
                        .fill(t.card)
                        .stroke(Stroke::new(1.0, t.border_soft))
                        .corner_radius(8)
                        .inner_margin(8)
                        .show(ui, |ui| {
                            ui.set_width((ui.available_width() - 16.0).max(0.0));
                            caption(ui, t, note);
                        });
                }
                if day.state == TopThingDayState::Planned {
                    ui.add_space(4.0);
                    ui.horizontal(|ui| {
                        if button(ui, t, None, "Mark done", Look::Primary, vec2(0.0, 30.0), true).clicked() {
                            app.ui.top_thing_done.open = true;
                            app.ui.top_thing_done.task_title = task.title.clone();
                            app.ui.top_thing_done.note.clear();
                        }
                        if button(ui, t, None, "Remove as top thing", Look::Outline, vec2(0.0, 30.0), true)
                            .clicked()
                        {
                            app.ws.clear_top_thing(&today);
                            app.ui.blocking_refresh_requested = true;
                            app.ui.toast("Removed as top thing");
                        }
                    });
                }
            } else {
                body(ui, t, "No top thing yet");
                caption(ui, t, "Pick one task to be your one thing for today.");
                ui.add_space(4.0);
                let options: Vec<(String, String)> = tasks
                    .iter()
                    .map(|task| (task.id.to_string(), task.title.clone()))
                    .collect();
                let width = ui.available_width();
                ui.horizontal(|ui| {
                    let dropdown_w = (width - 160.0).max(160.0);
                    if let Some(picked) = dropdown(
                        ui,
                        t,
                        "top-thing-task",
                        "Top Thing task",
                        &selected_label,
                        &options,
                        dropdown_w,
                    ) {
                        app.ui.top_thing_selection = picked;
                    }
                    let selected_valid = tasks
                        .iter()
                        .any(|candidate| candidate.id.to_string() == app.ui.top_thing_selection);
                    if button(
                        ui,
                        t,
                        None,
                        "Set as top thing",
                        Look::Primary,
                        vec2(0.0, 32.0),
                        selected_valid,
                    )
                    .clicked()
                    {
                        if let Ok(task_id) = app.ui.top_thing_selection.parse::<sf_core::TaskId>() {
                            let now = app.ws.now();
                            let lock_off = !app.ui.top_thing_lock;
                            if app
                                .ws
                                .set_top_thing(SetTopThingInput {
                                    date: today.clone(),
                                    task_id,
                                    preset_id: None,
                                    lock_off,
                                    now,
                                })
                                .is_ok()
                            {
                                app.ui.top_thing_selection.clear();
                                app.ui.blocking_refresh_requested = true;
                                app.ui.toast("Top Thing set");
                            }
                        }
                    }
                });
                if checkbox_row(ui, t, "Lock distractions until it's done", app.ui.top_thing_lock) {
                    app.ui.top_thing_lock = !app.ui.top_thing_lock;
                }
            }
        });
}

pub fn blocking_card(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let blocking_enabled = app.ws.toolkit_settings.extensions.distraction_blocking;
    let budget_enabled = app.ws.toolkit_settings.extensions.attention_budget;
    if !blocking_enabled && !budget_enabled {
        return;
    }
    let now = app.ws.now();
    let now_ms = now.to_millis();
    let today = app.ws.today.clone();
    let active_windows = if blocking_enabled {
        app.ws.blocking_state(&now).active_windows
    } else {
        Vec::new()
    };
    let active_statuses: Vec<_> = if budget_enabled {
        app.ws
            .budget_snapshot(&today)
            .statuses
            .into_iter()
            .filter(|status| status.active_today)
            .collect()
    } else {
        Vec::new()
    };
    let closed_count = active_statuses
        .iter()
        .filter(|status| status.state == BudgetLimitState::Reached)
        .count();
    let can_unlock_early = !active_windows.is_empty() || closed_count > 0;

    Frame::new()
        .fill(t.surface2)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .inner_margin(14)
        .show(ui, |ui| {
            ui.set_width((ui.available_width() - 28.0).max(0.0));
            ui.horizontal(|ui| {
                icon(ui.painter(), I::Shield, pos2(ui.cursor().left() + 8.0, ui.cursor().top() + 8.0), 15.0, t.fg);
                ui.add_space(18.0);
                ui.label(rt("Distraction blocking", 13.0, W::S, t.fg));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if budget_enabled
                        && button(ui, t, None, "Manage budget", Look::Outline, vec2(0.0, 26.0), true).clicked()
                    {
                        app.ui.settings.open_tab(SettingsTab::Budget);
                    }
                    if blocking_enabled
                        && button(ui, t, None, "Manage blocking", Look::Outline, vec2(0.0, 26.0), true).clicked()
                    {
                        app.ui.settings.open_tab(SettingsTab::Blocking);
                    }
                });
            });
            if blocking_enabled {
                ui.add_space(4.0);
                caption(ui, t, "Locks right now");
                if active_windows.is_empty() {
                    caption(ui, t, "Nothing is blocked right now.");
                } else {
                    for window in &active_windows {
                        Frame::new()
                            .fill(t.card)
                            .stroke(Stroke::new(1.0, t.border_soft))
                            .corner_radius(8)
                            .inner_margin(Margin::symmetric(8, 4))
                            .show(ui, |ui| {
                                ui.set_width((ui.available_width() - 16.0).max(0.0));
                                ui.horizontal(|ui| {
                                    ui.label(rt(window.title.clone(), 12.0, W::R, t.fg));
                                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                        let minutes = shield_minutes_left(window.end_ms, now_ms);
                                        let mut meta = window_kind_label(window.kind).to_string();
                                        if let Some(minutes) = minutes {
                                            meta.push_str(&format!(" · {}", shield_time_left_copy(minutes)));
                                        }
                                        caption(ui, t, &meta);
                                    });
                                });
                            });
                    }
                }
            }
            if budget_enabled {
                ui.add_space(4.0);
                caption(ui, t, "Attention budget today");
                if active_statuses.is_empty() {
                    caption(ui, t, "No budget limits today.");
                } else {
                    for status in &active_statuses {
                        Frame::new()
                            .fill(t.card)
                            .stroke(Stroke::new(1.0, t.border_soft))
                            .corner_radius(8)
                            .inner_margin(Margin::symmetric(8, 4))
                            .show(ui, |ui| {
                                ui.set_width((ui.available_width() - 16.0).max(0.0));
                                ui.horizontal(|ui| {
                                    ui.label(rt(status.title.clone(), 12.0, W::R, t.fg));
                                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                        caption(
                                            ui,
                                            t,
                                            &format!(
                                                "{} of {} · {}",
                                                format_budget_minutes(status.used_seconds),
                                                format_budget_minutes(status.allowed_seconds),
                                                budget_state_label(status.state)
                                            ),
                                        );
                                    });
                                });
                            });
                    }
                }
            }
            ui.add_space(4.0);
            if button(
                ui,
                t,
                None,
                "Unlock distractions early",
                Look::Outline,
                vec2(0.0, 30.0),
                can_unlock_early,
            )
            .clicked()
            {
                app.ui.show_shield_requested = true;
            }
        });
}

pub fn top_thing_done_dialog(app: &mut SfApp, ctx: &Context, t: &Theme) {
    if !app.ui.top_thing_done.open {
        return;
    }
    let settings = app.ws.top_thing_settings.clone();
    let today = app.ws.today.clone();
    let mut submit: Option<bool> = None;
    let mut close = false;
    let modal = Modal::new(Id::new("top-thing-done"))
        .backdrop_color(t.scrim)
        .frame(modal_frame(t))
        .show(ctx, |ui| {
            ui.set_width(420.0);
            ui.label(rt("What did you get done?", 18.0, W::S, t.fg));
            caption(ui, t, "Your coach will see it. It's saved in your Journal too.");
            ui.label(rt(app.ui.top_thing_done.task_title.clone(), 12.0, W::M, t.fg));
            ui.add_space(6.0);
            let width = ui.available_width();
            let response = text_area(
                ui,
                t,
                "top-thing-done-note",
                "What did you get done?",
                &mut app.ui.top_thing_done.note,
                "A line is plenty. Add a photo if you like.",
                width,
                96.0,
            );
            let _ = response;
            let blocked = settings.done_note && app.ui.top_thing_done.note.trim().is_empty();
            if blocked {
                caption(ui, t, "This is your top thing. Share what you got done to mark it done.");
            }
            ui.add_space(4.0);
            if button(ui, t, None, "Mark done", Look::Primary, vec2(width, 34.0), !blocked).clicked() {
                submit = Some(false);
            }
            if button(
                ui,
                t,
                None,
                "Done for today, keep task open",
                Look::Outline,
                vec2(width, 34.0),
                !blocked,
            )
            .clicked()
            {
                submit = Some(true);
            }
            if button(ui, t, None, "Not yet", Look::Ghost, vec2(width, 28.0), true).clicked() {
                close = true;
            }
        });
    if modal.should_close() {
        close = true;
    }
    if let Some(keep_task_open) = submit {
        let note = app.ui.top_thing_done.note.trim().to_string();
        let now = app.ws.now();
        match app.ws.complete_top_thing(CompleteTopThingInput {
            date: today,
            done_note: Some(note),
            keep_task_open,
            now,
        }) {
            Ok(result) => {
                app.ui.top_thing_done.open = false;
                app.ui.top_thing_done.note.clear();
                app.ui.blocking_refresh_requested = true;
                app.ui.toast(if result.journal_entry.is_some() {
                    "Saved to your Journal too"
                } else {
                    "Top Thing done"
                });
            }
            Err(error) => {
                app.ui.toast(error.to_string());
            }
        }
    } else if close {
        app.ui.top_thing_done.open = false;
        app.ui.top_thing_done.note.clear();
    }
}

pub fn settings_dialog(app: &mut SfApp, ctx: &Context, t: &Theme) {
    if !app.ui.settings.open {
        return;
    }
    let mut close = false;
    let modal = Modal::new(Id::new("settings-dialog"))
        .backdrop_color(t.scrim)
        .frame(modal_frame(t))
        .show(ctx, |ui| {
            ui.set_width(660.0);
            ui.set_min_height(620.0);
            ui.horizontal(|ui| {
                ui.label(rt("Settings", 20.0, W::S, t.fg));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if icon_action(ui, t, "settings-close", I::Close, "Close settings").clicked() {
                        close = true;
                    }
                });
            });
            ui.horizontal(|ui| {
                for (tab, label) in [
                    (SettingsTab::Blocking, "Blocking"),
                    (SettingsTab::Budget, "Attention Budget"),
                    (SettingsTab::TopThing, "Top Thing"),
                    (SettingsTab::Coach, "Coach"),
                ] {
                    if choice_button(ui, t, label, label, app.ui.settings.tab == tab).clicked() {
                        app.ui.settings.tab = tab;
                    }
                }
            });
            ui.add_space(6.0);
            divider(ui, t);
            ui.add_space(6.0);
            ScrollArea::vertical()
                .id_salt("settings-scroll")
                .auto_shrink([false, false])
                .max_height(520.0)
                .show(ui, |ui| {
                    match app.ui.settings.tab {
                        SettingsTab::Blocking => blocking_tab(app, ui, t),
                        SettingsTab::Budget => budget_tab(app, ui, t),
                        SettingsTab::TopThing => top_thing_tab(app, ui, t),
                        SettingsTab::Coach => crate::coach::coach_settings_tab(app, ui, t),
                    }
                });
        });
    if close || modal.should_close() {
        app.ui.settings.open = false;
    }
}

fn blocking_tab(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    h2(ui, t, "Distraction Blocking");
    caption(ui, t, "Close chosen apps and websites during focus, sleep, protected time and Top Thing.");
    ui.add_space(6.0);

    let enabled = app.ws.toolkit_settings.extensions.distraction_blocking;
    card_ui(ui, t, |ui| {
        if switch_row(
            ui,
            t,
            "Turn on Distraction Blocking",
            "The Shield and presets only run while this is on.",
            "Turn on Distraction Blocking",
            enabled,
        ) {
            let next = !enabled;
            save_toolkit(app, |toolkit| toolkit.extensions.distraction_blocking = next);
            app.ui.toast(if next {
                "Distraction Blocking turned on"
            } else {
                "Distraction Blocking turned off"
            });
        }
    });

    if !app.ui.settings.helper_available {
        Frame::new()
            .fill(t.card)
            .stroke(Stroke::new(1.0, t.border))
            .corner_radius(10)
            .inner_margin(10)
            .show(ui, |ui| {
                ui.set_width((ui.available_width() - 20.0).max(0.0));
                caption(
                    ui,
                    t,
                    "App blocking needs the macOS helper, which is not available on this computer. Presets can still block websites through the browser extension.",
                );
            });
    }

    ui.add_space(8.0);
    h3(ui, t, "Unlocking");
    let blocking_settings = app.ws.blocking_settings.clone();
    card_ui(ui, t, |ui| {
        if switch_row(
            ui,
            t,
            "Hold to unlock",
            "Press and hold a button before you tell your coach why.",
            "Hold to unlock",
            blocking_settings.hold_seconds.is_some(),
        ) {
            let next = if blocking_settings.hold_seconds.is_some() {
                None
            } else {
                Some(HoldSeconds::Ten)
            };
            let mut next_settings = app.ws.blocking_settings.clone();
            next_settings.hold_seconds = next;
            app.ws.save_blocking_settings(next_settings);
            app.ui.blocking_refresh_requested = true;
        }
        if let Some(current) = blocking_settings.hold_seconds {
            ui.horizontal(|ui| {
                body(ui, t, "Hold for");
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    for seconds in HOLD_DURATIONS.iter().rev() {
                        let active = current == *seconds;
                        if choice_button(ui, t, hold_duration_label(*seconds), hold_duration_label(*seconds), active)
                            .clicked()
                            && !active
                        {
                            let mut next_settings = app.ws.blocking_settings.clone();
                            next_settings.hold_seconds = Some(*seconds);
                            app.ws.save_blocking_settings(next_settings);
                            app.ui.blocking_refresh_requested = true;
                        }
                    }
                });
            });
        }
    });

    ui.add_space(8.0);
    ui.horizontal(|ui| {
        h3(ui, t, "Presets");
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if button(ui, t, Some(I::Plus), "Add preset", Look::Primary, vec2(0.0, 28.0), true).clicked() {
                let now = app.ws.now();
                if let Some(preset) = app
                    .ws
                    .create_blocking_preset(CreateBlockingPresetInput::default(), &now)
                {
                    app.ui.settings.selected_preset = Some(preset.id);
                    app.ui.settings.preset_synced = None;
                    app.ui.blocking_refresh_requested = true;
                }
            }
        });
    });
    let presets = app.ws.blocking_presets.clone();
    let selected_id = app
        .ui
        .settings
        .selected_preset
        .filter(|id| presets.iter().any(|preset| preset.id == *id))
        .or_else(|| presets.first().map(|preset| preset.id));
    let selected = selected_id.and_then(|id| presets.iter().find(|preset| preset.id == id).cloned());
    if let Some(preset) = &selected {
        if app.ui.settings.preset_synced != Some(preset.id) {
            app.ui.settings.preset_name = preset.name.clone();
            app.ui.settings.preset_synced = Some(preset.id);
        }
    } else {
        app.ui.settings.preset_synced = None;
    }

    if presets.is_empty() {
        caption(ui, t, "No presets yet. Add the apps and sites you want to block.");
    } else {
        for preset in &presets {
            let is_selected = selected_id == Some(preset.id);
            let lock_labels = preset_locks_during_labels(&preset.locks_during);
            let summary = format!(
                "{} · {}{}",
                preset_mode_label(preset.mode),
                preset_summary(preset),
                if lock_labels.is_empty() {
                    " · Not scheduled yet".to_string()
                } else {
                    format!(" · {}", lock_labels.join(", "))
                }
            );
            Frame::new()
                .fill(t.card)
                .stroke(Stroke::new(1.0, if is_selected { t.fg } else { t.border }))
                .corner_radius(10)
                .inner_margin(10)
                .show(ui, |ui| {
                    ui.set_width((ui.available_width() - 20.0).max(0.0));
                    ui.horizontal(|ui| {
                        ui.vertical(|ui| {
                            if button(ui, t, None, &preset.name, Look::Ghost, vec2(0.0, 22.0), true).clicked() {
                                app.ui.settings.selected_preset = Some(preset.id);
                            }
                            caption(ui, t, &summary);
                        });
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            let delete_label = format!("Delete {}", preset.name);
                            if icon_action(ui, t, ("delete-preset", preset.id), I::Trash, &delete_label).clicked()
                            {
                                app.ws.delete_blocking_preset(preset.id);
                                if app.ui.settings.selected_preset == Some(preset.id) {
                                    app.ui.settings.selected_preset = None;
                                }
                                app.ui.settings.preset_synced = None;
                                app.ui.blocking_refresh_requested = true;
                            }
                            let duplicate_label = format!("Duplicate {}", preset.name);
                            if icon_action(ui, t, ("duplicate-preset", preset.id), I::Copy, &duplicate_label)
                                .clicked()
                            {
                                let now = app.ws.now();
                                if let Some(copy) = app.ws.duplicate_blocking_preset(preset.id, &now) {
                                    app.ui.settings.selected_preset = Some(copy.id);
                                    app.ui.settings.preset_synced = None;
                                    app.ui.blocking_refresh_requested = true;
                                }
                            }
                        });
                    });
                });
        }
    }

    if let Some(preset) = selected {
        ui.add_space(8.0);
        h3(ui, t, "Preset editor");
        card_ui(ui, t, |ui| {
            ui.label(rt("Preset name", 11.0, W::M, t.muted));
            let width = ui.available_width();
            let name_response = text_input(
                ui,
                t,
                ("preset-name", preset.id),
                "Preset name",
                &mut app.ui.settings.preset_name,
                "",
                width,
                32.0,
            );
            if name_response.changed() {
                let trimmed = app.ui.settings.preset_name.trim().to_string();
                let next_name = if trimmed.is_empty() {
                    "Untitled preset".to_string()
                } else {
                    trimmed
                };
                if next_name != preset.name {
                    patch_preset(
                        app,
                        preset.id,
                        BlockingPresetPatch {
                            name: Some(next_name),
                            ..Default::default()
                        },
                    );
                }
            }
            ui.add_space(6.0);
            ui.horizontal(|ui| {
                body(ui, t, "Mode");
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    for (mode, label) in [
                        (BlockingPresetMode::Allow, "Allowlist"),
                        (BlockingPresetMode::Block, "Blocklist"),
                    ] {
                        let active = preset.mode == mode;
                        if choice_button(ui, t, label, label, active).clicked() && !active {
                            patch_preset(
                                app,
                                preset.id,
                                BlockingPresetPatch {
                                    mode: Some(mode),
                                    ..Default::default()
                                },
                            );
                        }
                    }
                });
            });
            ui.add_space(6.0);
            ui.label(rt("Locks during", 11.0, W::M, t.muted));
            for (key, label) in LOCK_DURING_OPTIONS {
                let checked = match key {
                    "focus" => preset.locks_during.focus,
                    "sleep" => preset.locks_during.sleep,
                    "protected_time" => preset.locks_during.protected_time,
                    _ => preset.locks_during.top_thing,
                };
                if checkbox_row(ui, t, label, checked) {
                    let mut locks: BlockingLocksDuring = preset.locks_during.clone();
                    let next = !checked;
                    match key {
                        "focus" => locks.focus = next,
                        "sleep" => locks.sleep = next,
                        "protected_time" => locks.protected_time = next,
                        _ => locks.top_thing = next,
                    }
                    patch_preset(
                        app,
                        preset.id,
                        BlockingPresetPatch {
                            locks_during: Some(locks),
                            ..Default::default()
                        },
                    );
                }
            }
            ui.add_space(6.0);
            ui.label(rt("Websites", 11.0, W::M, t.muted));
            if preset.websites.is_empty() {
                caption(ui, t, "No websites yet.");
            } else {
                ui.horizontal_wrapped(|ui| {
                    for website in &preset.websites {
                        Frame::new()
                            .fill(t.surface2)
                            .stroke(Stroke::new(1.0, t.border))
                            .corner_radius(12)
                            .inner_margin(Margin::symmetric(8, 2))
                            .show(ui, |ui| {
                                ui.horizontal(|ui| {
                                    ui.label(rt(website.clone(), 11.0, W::R, t.fg));
                                    let label = format!("Remove {website}");
                                    if button_labeled(
                                        ui,
                                        t,
                                        None,
                                        "×",
                                        &label,
                                        Look::Ghost,
                                        vec2(18.0, 18.0),
                                        true,
                                    )
                                    .clicked()
                                    {
                                        let websites: Vec<String> = preset
                                            .websites
                                            .iter()
                                            .filter(|item| *item != website)
                                            .cloned()
                                            .collect();
                                        patch_preset(
                                            app,
                                            preset.id,
                                            BlockingPresetPatch {
                                                websites: Some(websites),
                                                ..Default::default()
                                            },
                                        );
                                    }
                                });
                            });
                    }
                });
            }
            ui.horizontal(|ui| {
                let input_w = (ui.available_width() - 110.0).max(120.0);
                let response = text_input(
                    ui,
                    t,
                    ("preset-website", preset.id),
                    "Add website",
                    &mut app.ui.settings.preset_website_input,
                    "e.g. x.com",
                    input_w,
                    32.0,
                );
                let enter = response.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter));
                let clicked = button(ui, t, None, "Add website", Look::Outline, vec2(0.0, 32.0), true).clicked();
                if clicked || enter {
                    let input = app.ui.settings.preset_website_input.clone();
                    match normalize_website(&input) {
                        Some(website) => {
                            if !preset.websites.contains(&website) {
                                let mut websites = preset.websites.clone();
                                websites.push(website);
                                patch_preset(
                                    app,
                                    preset.id,
                                    BlockingPresetPatch {
                                        websites: Some(websites),
                                        ..Default::default()
                                    },
                                );
                            }
                            app.ui.settings.preset_website_input.clear();
                        }
                        None => app.ui.toast("Enter a website like x.com"),
                    }
                }
            });
            ui.add_space(6.0);
            ui.label(rt("Desktop apps", 11.0, W::M, t.muted));
            if preset.desktop_apps.is_empty() {
                caption(ui, t, "No desktop apps yet.");
            } else {
                for app_ref in &preset.desktop_apps {
                    ui.horizontal(|ui| {
                        ui.label(rt(format!("{} ({})", app_ref.name, app_ref.bundle_id), 11.0, W::R, t.fg));
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            let label = format!("Remove {}", app_ref.name);
                            if button_labeled(ui, t, None, "×", &label, Look::Ghost, vec2(20.0, 20.0), true)
                                .clicked()
                            {
                                let apps: Vec<DesktopAppRef> = preset
                                    .desktop_apps
                                    .iter()
                                    .filter(|item| item.bundle_id != app_ref.bundle_id)
                                    .cloned()
                                    .collect();
                                patch_preset(
                                    app,
                                    preset.id,
                                    BlockingPresetPatch {
                                        desktop_apps: Some(apps),
                                        ..Default::default()
                                    },
                                );
                            }
                        });
                    });
                }
            }
            let installed = app.ui.settings.installed_apps.clone();
            if installed.is_empty() {
                ui.horizontal(|ui| {
                    let width = (ui.available_width() - 140.0).max(160.0);
                    text_input(
                        ui,
                        t,
                        ("preset-app-name", preset.id),
                        "App name",
                        &mut app.ui.settings.preset_manual_app_name,
                        "App name",
                        width / 2.0 - 4.0,
                        32.0,
                    );
                    text_input(
                        ui,
                        t,
                        ("preset-bundle-id", preset.id),
                        "Bundle id",
                        &mut app.ui.settings.preset_manual_bundle_id,
                        "Bundle id",
                        width / 2.0 - 4.0,
                        32.0,
                    );
                    if button(ui, t, None, "Add desktop app", Look::Outline, vec2(0.0, 32.0), true).clicked() {
                        add_preset_app_manual(app, &preset);
                    }
                });
            } else {
                let options: Vec<(String, String)> = installed
                    .iter()
                    .filter(|candidate| {
                        !preset
                            .desktop_apps
                            .iter()
                            .any(|item| item.bundle_id.eq_ignore_ascii_case(&candidate.bundle_id))
                    })
                    .map(|candidate| (candidate.bundle_id.clone(), candidate.name.clone()))
                    .collect();
                let current = installed
                    .iter()
                    .find(|candidate| candidate.bundle_id == app.ui.settings.preset_app_selection)
                    .map_or_else(|| "Choose an app…".to_string(), |candidate| candidate.name.clone());
                ui.horizontal(|ui| {
                    if let Some(picked) = dropdown(
                        ui,
                        t,
                        ("preset-installed-app", preset.id),
                        "Installed app",
                        &current,
                        &options,
                        240.0,
                    ) {
                        app.ui.settings.preset_app_selection = picked;
                    }
                    if button(ui, t, None, "Add desktop app", Look::Outline, vec2(0.0, 32.0), true).clicked() {
                        add_preset_app_from_list(app, &preset);
                    }
                });
            }
        });
    }

    ui.add_space(8.0);
    h3(ui, t, "Website blocking");
    let status = app.ui.settings.website_status.clone();
    let hosts_supported = app.ui.settings.hosts_supported;
    card_ui(ui, t, |ui| {
        if status.hosts_applied {
            caption(ui, t, &format!("Websites are blocked in {} until you remove them.", status.hosts_file_path));
        } else {
            caption(ui, t, "Websites aren't closed yet.");
        }
        if !hosts_supported {
            caption(ui, t, "Hosts file blocking is available on macOS. On this computer, use the browser extension.");
        }
        caption(
            ui,
            t,
            "Apps running as administrator may stay open during a lock. Website blocking is best effort: the hosts file blocks listed sites until you remove it, and the browser extension follows your current locks and budget.",
        );
        if !status.extension_dir.is_empty() {
            let saved = status.extension_generated_at.as_deref().map(|raw| {
                let pretty = chrono::DateTime::parse_from_rfc3339(raw)
                    .map(|time| {
                        time.with_timezone(&chrono::Local)
                            .format("%b %-d, %Y, %-I:%M %p")
                            .to_string()
                    })
                    .unwrap_or_else(|_| raw.to_string());
                format!(" · saved {pretty}")
            });
            caption(
                ui,
                t,
                &format!(
                    "Extension folder: {}{}",
                    status.extension_dir,
                    saved.unwrap_or_default()
                ),
            );
        }
        ui.horizontal_wrapped(|ui| {
            if button(
                ui,
                t,
                None,
                "Block websites in hosts file",
                Look::Primary,
                vec2(0.0, 30.0),
                hosts_supported,
            )
            .clicked()
            {
                app.ui.settings.pending_website_action = Some(WebsiteAction::ApplyHosts);
            }
            if button(
                ui,
                t,
                None,
                "Remove from hosts file",
                Look::Outline,
                vec2(0.0, 30.0),
                hosts_supported && status.hosts_applied,
            )
            .clicked()
            {
                app.ui.settings.pending_website_action = Some(WebsiteAction::RemoveHosts);
            }
            if button(ui, t, None, "Save browser extension", Look::Outline, vec2(0.0, 30.0), true).clicked() {
                app.ui.settings.pending_website_action = Some(WebsiteAction::GenerateExtension);
            }
        });
    });

    ui.add_space(8.0);
    h3(ui, t, "Force unlock?");
    let state = app.ws.blocking_state(&app.ws.now());
    let active_count = state
        .active_windows
        .iter()
        .filter(|window| window.kind != ShieldWindowKind::Focus)
        .count();
    let focus_count = state
        .active_windows
        .iter()
        .filter(|window| window.kind == ShieldWindowKind::Focus)
        .count();
    card_ui(ui, t, |ui| {
        body(
            ui,
            t,
            if active_count > 0 {
                "Stuck behind a block? Unblock every app now. Your next locked times block as usual."
            } else if focus_count > 0 {
                "A focus session is locking distractions. Pause the session to unlock them."
            } else {
                "Nothing is blocked right now."
            },
        );
        caption(
            ui,
            t,
            "This unblocks every app on this computer now and sets your next locked times up again. Focus sessions stay locked; pause the session to unlock them.",
        );
        if button(
            ui,
            t,
            None,
            "Unlock everything now",
            Look::Outline,
            vec2(0.0, 30.0),
            active_count > 0,
        )
        .clicked()
        {
            let now = app.ws.now();
            let count = app.ws.force_unlock_blocking(&now);
            app.ui.blocking_refresh_requested = true;
            app.ui.toast(if count > 0 {
                "Unblocked every app now"
            } else {
                "Nothing is blocked right now."
            });
        }
    });
}

fn add_preset_app_manual(app: &mut SfApp, preset: &BlockingPreset) {
    let bundle_id = app.ui.settings.preset_manual_bundle_id.trim().to_string();
    let name = app.ui.settings.preset_manual_app_name.trim().to_string();
    if bundle_id.is_empty() || name.is_empty() {
        app.ui.toast("Pick an app or enter its name and bundle id");
        return;
    }
    if preset
        .desktop_apps
        .iter()
        .any(|item| item.bundle_id.eq_ignore_ascii_case(&bundle_id))
    {
        return;
    }
    let mut apps = preset.desktop_apps.clone();
    apps.push(DesktopAppRef {
        bundle_id,
        name,
        icon: None,
    });
    patch_preset(
        app,
        preset.id,
        BlockingPresetPatch {
            desktop_apps: Some(apps),
            ..Default::default()
        },
    );
    app.ui.settings.preset_manual_app_name.clear();
    app.ui.settings.preset_manual_bundle_id.clear();
}

fn add_preset_app_from_list(app: &mut SfApp, preset: &BlockingPreset) {
    let picked = app.ui.settings.preset_app_selection.clone();
    let from_list = app
        .ui
        .settings
        .installed_apps
        .iter()
        .find(|candidate| candidate.bundle_id == picked)
        .cloned();
    let Some(from_list) = from_list else {
        app.ui.toast("Pick an app or enter its name and bundle id");
        return;
    };
    if preset
        .desktop_apps
        .iter()
        .any(|item| item.bundle_id.eq_ignore_ascii_case(&from_list.bundle_id))
    {
        return;
    }
    let mut apps = preset.desktop_apps.clone();
    apps.push(from_list);
    patch_preset(
        app,
        preset.id,
        BlockingPresetPatch {
            desktop_apps: Some(apps),
            ..Default::default()
        },
    );
    app.ui.settings.preset_app_selection.clear();
}

fn patch_limit(
    app: &mut SfApp,
    id: sf_core::AttentionBudgetLimitId,
    patch: sf_core::BudgetLimitPatch,
) {
    let now = app.ws.now();
    if app.ws.update_budget_limit(id, patch, &now).is_some() {
        app.ui.blocking_refresh_requested = true;
    }
}

fn budget_tab(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    h2(ui, t, "Attention Budget");
    caption(ui, t, "A daily allowance of minutes for distracting apps and websites.");
    ui.add_space(6.0);

    let enabled = app.ws.toolkit_settings.extensions.attention_budget;
    card_ui(ui, t, |ui| {
        if switch_row(
            ui,
            t,
            "Turn on Attention Budget",
            "Tracks usage and closes apps and sites when a limit runs out.",
            "Turn on Attention Budget",
            enabled,
        ) {
            let next = !enabled;
            save_toolkit(app, |toolkit| toolkit.extensions.attention_budget = next);
            app.ui.toast(if next {
                "Attention Budget turned on"
            } else {
                "Attention Budget turned off"
            });
        }
    });

    ui.add_space(8.0);
    ui.horizontal(|ui| {
        h3(ui, t, "Daily limits");
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if button(ui, t, Some(I::Plus), "Add limit", Look::Primary, vec2(0.0, 28.0), true).clicked() {
                let now = app.ws.now();
                if let Some(limit) = app.ws.create_budget_limit(
                    CreateBudgetLimitInput {
                        limit_minutes: 30,
                        ..Default::default()
                    },
                    &now,
                ) {
                    app.ui.settings.selected_limit = Some(limit.id);
                    app.ui.settings.limit_synced = None;
                    app.ui.blocking_refresh_requested = true;
                }
            }
        });
    });
    let limits = app.ws.attention_budget_settings.limits.clone();
    let today = app.ws.today.clone();
    let snapshot = app.ws.budget_snapshot(&today);
    let statuses = snapshot.statuses.clone();
    let selected_id = app
        .ui
        .settings
        .selected_limit
        .filter(|id| limits.iter().any(|limit| limit.id == *id))
        .or_else(|| limits.first().map(|limit| limit.id));
    let selected = selected_id.and_then(|id| limits.iter().find(|limit| limit.id == id).cloned());
    if let Some(limit) = &selected {
        if app.ui.settings.limit_synced != Some(limit.id) {
            app.ui.settings.limit_name = limit.name.clone();
            app.ui.settings.limit_minutes = limit.limit_minutes.to_string();
            app.ui.settings.limit_synced = Some(limit.id);
        }
    } else {
        app.ui.settings.limit_synced = None;
    }

    if limits.is_empty() {
        caption(ui, t, "No limits yet. Add the apps and sites you want a daily allowance for.");
    } else {
        for limit in &limits {
            let title = budget_limit_title(limit);
            let status = statuses.iter().find(|status| status.limit.id == limit.id);
            let mut summary = format!(
                "{} · {}",
                format_budget_minutes(limit.limit_minutes as i64 * 60),
                budget_weekdays_label(&limit.weekdays)
            );
            if let Some(status) = status {
                summary.push_str(&format!(" · {}", budget_state_label(status.state)));
            }
            let is_selected = selected_id == Some(limit.id);
            Frame::new()
                .fill(t.card)
                .stroke(Stroke::new(1.0, if is_selected { t.fg } else { t.border }))
                .corner_radius(10)
                .inner_margin(10)
                .show(ui, |ui| {
                    ui.set_width((ui.available_width() - 20.0).max(0.0));
                    ui.horizontal(|ui| {
                        ui.vertical(|ui| {
                            if button(ui, t, None, &title, Look::Ghost, vec2(0.0, 22.0), true).clicked() {
                                app.ui.settings.selected_limit = Some(limit.id);
                            }
                            caption(ui, t, &summary);
                        });
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            let delete_label = format!("Delete {title}");
                            if icon_action(ui, t, ("delete-limit", limit.id), I::Trash, &delete_label).clicked()
                            {
                                app.ws.delete_budget_limit(limit.id);
                                if app.ui.settings.selected_limit == Some(limit.id) {
                                    app.ui.settings.selected_limit = None;
                                }
                                app.ui.settings.limit_synced = None;
                                app.ui.blocking_refresh_requested = true;
                                app.ui.toast("Limit deleted");
                            }
                            let toggle_label = format!("Enable {title}");
                            if labeled_toggle(ui, t, &toggle_label, limit.enabled) {
                                patch_limit(
                                    app,
                                    limit.id,
                                    sf_core::BudgetLimitPatch {
                                        enabled: Some(!limit.enabled),
                                        ..Default::default()
                                    },
                                );
                            }
                        });
                    });
                });
        }
    }

    if let Some(limit) = selected {
        ui.add_space(8.0);
        h3(ui, t, "Limit editor");
        card_ui(ui, t, |ui| {
            ui.label(rt("Name", 11.0, W::M, t.muted));
            let width = ui.available_width();
            let name_response = text_input(
                ui,
                t,
                ("limit-name", limit.id),
                "Limit name",
                &mut app.ui.settings.limit_name,
                "e.g. Social",
                width,
                32.0,
            );
            if name_response.changed() {
                let next_name = app.ui.settings.limit_name.clone();
                if next_name != limit.name {
                    patch_limit(
                        app,
                        limit.id,
                        sf_core::BudgetLimitPatch {
                            name: Some(next_name),
                            ..Default::default()
                        },
                    );
                }
            }
            ui.add_space(4.0);
            ui.horizontal(|ui| {
                body(ui, t, "Minutes per day");
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    let response = text_input(
                        ui,
                        t,
                        ("limit-minutes", limit.id),
                        "Minutes per day",
                        &mut app.ui.settings.limit_minutes,
                        "",
                        80.0,
                        32.0,
                    );
                    if response.changed() {
                        if let Ok(parsed) = app.ui.settings.limit_minutes.trim().parse::<i64>() {
                            let clamped = parsed.clamp(1, 1440);
                            if clamped != parsed {
                                app.ui.settings.limit_minutes = clamped.to_string();
                            }
                            if clamped as u32 != limit.limit_minutes {
                                patch_limit(
                                    app,
                                    limit.id,
                                    sf_core::BudgetLimitPatch {
                                        limit_minutes: Some(clamped as u32),
                                        ..Default::default()
                                    },
                                );
                            }
                        }
                    }
                });
            });
            ui.add_space(6.0);
            ui.label(rt("Days", 11.0, W::M, t.muted));
            ui.horizontal(|ui| {
                for (value, short, label) in WEEKDAYS {
                    let active = limit.weekdays.contains(&value);
                    if choice_button(ui, t, short, label, active).clicked() {
                        let mut weekdays = limit.weekdays.clone();
                        if active {
                            weekdays.retain(|day| *day != value);
                        } else {
                            weekdays.push(value);
                            weekdays.sort_unstable();
                            weekdays.dedup();
                        }
                        patch_limit(
                            app,
                            limit.id,
                            sf_core::BudgetLimitPatch {
                                weekdays: Some(weekdays),
                                ..Default::default()
                            },
                        );
                    }
                }
            });
            ui.add_space(6.0);
            ui.label(rt("Websites", 11.0, W::M, t.muted));
            let websites = budget_limit_websites(&limit);
            if websites.is_empty() {
                caption(ui, t, "No websites yet.");
            } else {
                ui.horizontal_wrapped(|ui| {
                    for website in &websites {
                        Frame::new()
                            .fill(t.surface2)
                            .stroke(Stroke::new(1.0, t.border))
                            .corner_radius(12)
                            .inner_margin(Margin::symmetric(8, 2))
                            .show(ui, |ui| {
                                ui.horizontal(|ui| {
                                    ui.label(rt(website.clone(), 11.0, W::R, t.fg));
                                    let label = format!("Remove {website}");
                                    if button_labeled(
                                        ui,
                                        t,
                                        None,
                                        "×",
                                        &label,
                                        Look::Ghost,
                                        vec2(18.0, 18.0),
                                        true,
                                    )
                                    .clicked()
                                    {
                                        let items: Vec<AttentionBudgetItem> = limit
                                            .items
                                            .iter()
                                            .filter(|item| {
                                                !matches!(item, AttentionBudgetItem::Website { url_pattern } if url_pattern == website)
                                            })
                                            .cloned()
                                            .collect();
                                        patch_limit(
                                            app,
                                            limit.id,
                                            sf_core::BudgetLimitPatch {
                                                items: Some(items),
                                                ..Default::default()
                                            },
                                        );
                                    }
                                });
                            });
                    }
                });
            }
            ui.horizontal(|ui| {
                let input_w = (ui.available_width() - 110.0).max(120.0);
                let response = text_input(
                    ui,
                    t,
                    ("limit-website", limit.id),
                    "Add website",
                    &mut app.ui.settings.limit_website_input,
                    "e.g. x.com",
                    input_w,
                    32.0,
                );
                let enter = response.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter));
                let clicked = button(ui, t, None, "Add website", Look::Outline, vec2(0.0, 32.0), true).clicked();
                if clicked || enter {
                    let input = app.ui.settings.limit_website_input.clone();
                    match normalize_website(&input) {
                        Some(website) => {
                            if !websites.contains(&website) {
                                let mut items = limit.items.clone();
                                items.push(AttentionBudgetItem::Website {
                                    url_pattern: website,
                                });
                                patch_limit(
                                    app,
                                    limit.id,
                                    sf_core::BudgetLimitPatch {
                                        items: Some(items),
                                        ..Default::default()
                                    },
                                );
                            }
                            app.ui.settings.limit_website_input.clear();
                        }
                        None => app.ui.toast("Enter a website like x.com"),
                    }
                }
            });
            ui.add_space(6.0);
            ui.label(rt("Desktop apps", 11.0, W::M, t.muted));
            let apps = budget_limit_apps(&limit);
            if apps.is_empty() {
                caption(ui, t, "No desktop apps yet.");
            } else {
                for app_ref in &apps {
                    ui.horizontal(|ui| {
                        ui.label(rt(format!("{} ({})", app_ref.name, app_ref.bundle_id), 11.0, W::R, t.fg));
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            let label = format!("Remove {}", app_ref.name);
                            if button_labeled(ui, t, None, "×", &label, Look::Ghost, vec2(20.0, 20.0), true)
                                .clicked()
                            {
                                let items: Vec<AttentionBudgetItem> = limit
                                    .items
                                    .iter()
                                    .filter(|item| {
                                        !matches!(item, AttentionBudgetItem::DesktopApp { bundle_id, .. } if bundle_id.eq_ignore_ascii_case(&app_ref.bundle_id))
                                    })
                                    .cloned()
                                    .collect();
                                patch_limit(
                                    app,
                                    limit.id,
                                    sf_core::BudgetLimitPatch {
                                        items: Some(items),
                                        ..Default::default()
                                    },
                                );
                            }
                        });
                    });
                }
            }
            let installed = app.ui.settings.installed_apps.clone();
            if installed.is_empty() {
                ui.horizontal(|ui| {
                    let width = (ui.available_width() - 140.0).max(160.0);
                    text_input(
                        ui,
                        t,
                        ("limit-app-name", limit.id),
                        "App name",
                        &mut app.ui.settings.limit_manual_app_name,
                        "App name",
                        width / 2.0 - 4.0,
                        32.0,
                    );
                    text_input(
                        ui,
                        t,
                        ("limit-bundle-id", limit.id),
                        "Bundle id",
                        &mut app.ui.settings.limit_manual_bundle_id,
                        "Bundle id",
                        width / 2.0 - 4.0,
                        32.0,
                    );
                    if button(ui, t, None, "Add desktop app", Look::Outline, vec2(0.0, 32.0), true).clicked() {
                        add_limit_app_manual(app, &limit, &apps);
                    }
                });
            } else {
                let options: Vec<(String, String)> = installed
                    .iter()
                    .filter(|candidate| {
                        !apps
                            .iter()
                            .any(|item| item.bundle_id.eq_ignore_ascii_case(&candidate.bundle_id))
                    })
                    .map(|candidate| (candidate.bundle_id.clone(), candidate.name.clone()))
                    .collect();
                let current = installed
                    .iter()
                    .find(|candidate| candidate.bundle_id == app.ui.settings.limit_app_selection)
                    .map_or_else(|| "Choose an app…".to_string(), |candidate| candidate.name.clone());
                ui.horizontal(|ui| {
                    if let Some(picked) = dropdown(
                        ui,
                        t,
                        ("limit-installed-app", limit.id),
                        "Installed app",
                        &current,
                        &options,
                        240.0,
                    ) {
                        app.ui.settings.limit_app_selection = picked;
                    }
                    if button(ui, t, None, "Add desktop app", Look::Outline, vec2(0.0, 32.0), true).clicked() {
                        add_limit_app_from_list(app, &limit, &apps);
                    }
                });
            }
        });
    }

    ui.add_space(8.0);
    h3(ui, t, "Today");
    card_ui(ui, t, |ui| {
        if statuses.is_empty() {
            caption(ui, t, "No limits yet.");
        } else {
            for status in &statuses {
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.label(rt(status.title.clone(), 12.0, W::R, t.fg));
                        caption(
                            ui,
                            t,
                            &format!(
                                "{} of {} used · {}",
                                format_budget_minutes(status.used_seconds),
                                format_budget_minutes(status.allowed_seconds),
                                budget_state_label(status.state)
                            ),
                        );
                    });
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if status.active_today {
                            caption(ui, t, &format!("{} left", format_budget_minutes(status.remaining_seconds)));
                        } else {
                            caption(ui, t, "—");
                        }
                    });
                });
            }
        }
    });

    ui.add_space(8.0);
    h3(ui, t, "Force unlock?");
    let closed_count = statuses
        .iter()
        .filter(|status| status.state == BudgetLimitState::Reached)
        .count();
    card_ui(ui, t, |ui| {
        body(
            ui,
            t,
            if closed_count > 0 {
                "Stuck behind a closed budget? Reopen your apps and sites for today."
            } else {
                "Nothing is closed right now."
            },
        );
        caption(ui, t, "Your closed apps and sites open again for the rest of today.");
        if button(
            ui,
            t,
            None,
            "Reopen apps and sites today",
            Look::Outline,
            vec2(0.0, 30.0),
            closed_count > 0,
        )
        .clicked()
        {
            let now = app.ws.now();
            app.ws.force_unlock_budget_today(&today, &now);
            app.ui.blocking_refresh_requested = true;
            app.ui.toast("Your closed apps and sites open again for the rest of today.");
        }
    });
}

fn add_limit_app_manual(
    app: &mut SfApp,
    limit: &AttentionBudgetLimit,
    existing: &[DesktopAppRef],
) {
    let bundle_id = app.ui.settings.limit_manual_bundle_id.trim().to_string();
    let name = app.ui.settings.limit_manual_app_name.trim().to_string();
    if bundle_id.is_empty() || name.is_empty() {
        app.ui.toast("Pick an app or enter its name and bundle id");
        return;
    }
    if existing
        .iter()
        .any(|item| item.bundle_id.eq_ignore_ascii_case(&bundle_id))
    {
        return;
    }
    let mut items = limit.items.clone();
    items.push(AttentionBudgetItem::DesktopApp {
        bundle_id,
        name,
        icon: None,
    });
    patch_limit(
        app,
        limit.id,
        sf_core::BudgetLimitPatch {
            items: Some(items),
            ..Default::default()
        },
    );
    app.ui.settings.limit_manual_app_name.clear();
    app.ui.settings.limit_manual_bundle_id.clear();
}

fn add_limit_app_from_list(
    app: &mut SfApp,
    limit: &AttentionBudgetLimit,
    existing: &[DesktopAppRef],
) {
    let picked = app.ui.settings.limit_app_selection.clone();
    let from_list = app
        .ui
        .settings
        .installed_apps
        .iter()
        .find(|candidate| candidate.bundle_id == picked)
        .cloned();
    let Some(from_list) = from_list else {
        app.ui.toast("Pick an app or enter its name and bundle id");
        return;
    };
    if existing
        .iter()
        .any(|item| item.bundle_id.eq_ignore_ascii_case(&from_list.bundle_id))
    {
        return;
    }
    let mut items = limit.items.clone();
    items.push(AttentionBudgetItem::DesktopApp {
        bundle_id: from_list.bundle_id,
        name: from_list.name,
        icon: from_list.icon,
    });
    patch_limit(
        app,
        limit.id,
        sf_core::BudgetLimitPatch {
            items: Some(items),
            ..Default::default()
        },
    );
    app.ui.settings.limit_app_selection.clear();
}

fn top_thing_tab(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    h2(ui, t, "Top Thing");
    caption(ui, t, "Promise your coach one task a day and lock distractions until it is done.");
    ui.add_space(6.0);

    let enabled = app.ws.toolkit_settings.extensions.top_thing;
    card_ui(ui, t, |ui| {
        if switch_row(
            ui,
            t,
            "Turn on Top Thing",
            "Adds the Top Thing card on the Focus page and locks distractions until it is done.",
            "Turn on Top Thing",
            enabled,
        ) {
            let next = !enabled;
            save_toolkit(app, |toolkit| toolkit.extensions.top_thing = next);
            app.ui.toast(if next {
                "Top Thing turned on"
            } else {
                "Top Thing turned off"
            });
        }
    });

    let today_key = app.ws.today.clone();
    let settings = app.ws.top_thing_settings.clone();
    let presets = app.ws.blocking_presets.clone();
    let day = app.ws.top_thing_day(&today_key);
    let task = day.as_ref().and_then(|day| app.ws.task_by_id(&day.task_id).cloned());
    let now = app.ws.now();
    let locked_now = app
        .ws
        .blocking_state(&now)
        .active_windows
        .iter()
        .any(|window| window.kind == ShieldWindowKind::TopThing);

    ui.add_space(8.0);
    h3(ui, t, "Today's top thing");
    card_ui(ui, t, |ui| {
        if let (Some(day), Some(task)) = (day.clone(), task.clone()) {
            ui.horizontal(|ui| {
                ui.vertical(|ui| {
                    ui.label(rt(task.title.clone(), 13.0, W::M, t.fg));
                    let state_label = if day.state == TopThingDayState::Done {
                        "Done"
                    } else if top_thing_lock_preset(Some(&day), &settings, &presets).is_none() {
                        "Planned · not locking"
                    } else {
                        "Planned · locking"
                    };
                    caption(ui, t, state_label);
                });
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if button(ui, t, None, "Remove as top thing", Look::Outline, vec2(0.0, 30.0), true)
                        .clicked()
                    {
                        app.ws.clear_top_thing(&today_key);
                        app.ui.blocking_refresh_requested = true;
                        app.ui.toast("Today’s top thing is cleared");
                    }
                });
            });
            if let Some(note) = &day.done_note {
                Frame::new()
                    .fill(t.surface2)
                    .stroke(Stroke::new(1.0, t.border_soft))
                    .corner_radius(8)
                    .inner_margin(8)
                    .show(ui, |ui| {
                        ui.set_width((ui.available_width() - 16.0).max(0.0));
                        caption(ui, t, note);
                    });
            }
        } else {
            caption(ui, t, "No top thing yet. Pick one on the Focus page.");
        }
    });

    ui.add_space(8.0);
    h3(ui, t, "Settings");
    card_ui(ui, t, |ui| {
        if switch_row(
            ui,
            t,
            "Ask what you got done",
            "Share a line when you mark the Top Thing done. It is saved in your Journal too.",
            "Ask what you got done",
            settings.done_note,
        ) {
            app.ws.save_top_thing_settings(TopThingSettings {
                done_note: !settings.done_note,
                ..settings.clone()
            });
            app.ui.blocking_refresh_requested = true;
        }
        ui.add_space(4.0);
        if switch_row(
            ui,
            t,
            "Lock distractions until it's done",
            "Uses the preset below, or the first preset that locks during Top Thing. Nothing locks if no preset is marked for Top Thing.",
            "Lock distractions until it's done",
            settings.keep_closed,
        ) {
            app.ws.save_top_thing_settings(TopThingSettings {
                keep_closed: !settings.keep_closed,
                ..settings.clone()
            });
            app.ui.blocking_refresh_requested = true;
        }
        ui.add_space(4.0);
        ui.horizontal(|ui| {
            body(ui, t, "Preset");
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let current_name = settings
                    .preset_id
                    .and_then(|id| presets.iter().find(|preset| preset.id == id))
                    .map_or_else(
                        || "First preset that locks during Top Thing".to_string(),
                        |preset| preset.name.clone(),
                    );
                let mut options = vec![(
                    String::new(),
                    "First preset that locks during Top Thing".to_string(),
                )];
                options.extend(presets.iter().map(|preset| (preset.id.to_string(), preset.name.clone())));
                if let Some(picked) = dropdown(ui, t, "top-thing-preset", "Top Thing preset", &current_name, &options, 240.0)
                {
                    let preset_id = if picked.is_empty() {
                        None
                    } else {
                        picked.parse::<BlockingPresetId>().ok()
                    };
                    app.ws.save_top_thing_settings(TopThingSettings {
                        preset_id,
                        ..settings.clone()
                    });
                    app.ui.blocking_refresh_requested = true;
                }
            });
        });
    });

    ui.add_space(8.0);
    h3(ui, t, "Last 7 days");
    let history = top_thing_history(&app.ws.top_thing_days, &today_key, 7);
    let (set_on, done_on) = top_thing_history_summary(&history);
    card_ui(ui, t, |ui| {
        caption(ui, t, &format!("Last 7 days · set on {set_on}, done on {done_on}"));
        ui.add_space(2.0);
        ui.push_id("top-thing-history", |ui| {
            for entry in &history {
                ui.horizontal(|ui| {
                    caption(ui, t, &format_short_date(&entry.date));
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        let (label, color) = match entry.state {
                            TopThingHistoryState::Done => ("Done", t.success_text),
                            TopThingHistoryState::Planned => ("Planned", t.fg),
                            TopThingHistoryState::Missed => ("Missed", t.destructive_text),
                            TopThingHistoryState::NotPlanned => ("—", t.fg),
                        };
                        ui.label(rt(label, 11.0, W::R, color));
                    });
                });
            }
        });
    });

    ui.add_space(8.0);
    h3(ui, t, "Force unlock?");
    let has_today = day.is_some();
    card_ui(ui, t, |ui| {
        body(
            ui,
            t,
            if locked_now {
                "Stuck behind today's lock? Open your apps and sites now."
            } else {
                "Nothing is locked right now."
            },
        );
        caption(ui, t, "Today's top thing is cleared and your apps and sites open now.");
        if button(
            ui,
            t,
            None,
            "Clear today's top thing",
            Look::Outline,
            vec2(0.0, 30.0),
            has_today,
        )
        .clicked()
        {
            app.ws.force_unlock_top_thing(&today_key);
            app.ui.blocking_refresh_requested = true;
            app.ui.toast("Today’s top thing is cleared and your apps and sites open now.");
        }
    });
}
