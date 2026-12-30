//! The Shield window: lock, budget, hold-to-unlock, reason and offline views.

use eframe::egui::*;
use sf_core::{
    format_unlock_until, shield_allow_only_note, shield_budget_title, shield_hold_button_active,
    shield_hold_hint, shield_hold_hint_timed, shield_minutes_left, shield_time_left_copy,
    shield_top_thing_subline, shield_top_thing_title, shield_unlock_until, DesktopTheme, HoldSeconds,
    ShieldBudgetData, ShieldCommand, ShieldLockData, ShieldWindowData, ShieldWindowKind, REASON_MAX_LENGTH, SHIELD_BACK, SHIELD_BUDGET_GOT_IT,
    SHIELD_BUDGET_MORE_MINUTES, SHIELD_BUDGET_REASON_CAPTION, SHIELD_BUDGET_REASON_LABEL,
    SHIELD_BUDGET_REASON_PLACEHOLDER, SHIELD_BUDGET_REST_OF_TODAY, SHIELD_BUDGET_SUBLINE,
    SHIELD_COULD_NOT_UNLOCK, SHIELD_FOCUS_LOCKED_NOTE, SHIELD_HOLD_BUTTON, SHIELD_KEEP_BLOCKING,
    SHIELD_KEEP_LOCKED, SHIELD_PAUSE_SESSION, SHIELD_REASON_CAPTION, SHIELD_REASON_LABEL,
    SHIELD_REASON_PLACEHOLDER, SHIELD_RETRY, SHIELD_TIMED_UNLOCK, SHIELD_UNLOCK,
    SHIELD_UNLOCK_ANYWAY, SHIELD_UNLOCK_ANYWAY_MAC, SHIELD_WIDTH,
};

use crate::app::{work_area, SfApp};
use crate::icons::{icon, I};
use crate::state::ShieldStage;
use crate::theme::{Theme, W};
use crate::widgets::*;

fn data_theme(data: &ShieldWindowData) -> DesktopTheme {
    match data {
        ShieldWindowData::Lock(lock) => lock.theme,
        ShieldWindowData::Budget(budget) => budget.theme,
    }
}

fn badge(ui: &mut Ui, t: &Theme, app_name: &str) {
    ui.horizontal(|ui| {
        let total = ui.available_width();
        let content_w = 160.0_f32.min(total);
        ui.add_space(((total - content_w) / 2.0).max(0.0));
        let (rect, _) = ui.allocate_exact_size(vec2(32.0, 32.0), Sense::hover());
        ui.painter().rect_filled(rect, 8, t.surface2);
        icon(ui.painter(), I::Shield, rect.center(), 16.0, t.fg);
        ui.label(rt(app_name.to_string(), 12.0, W::M, t.muted));
    });
}

fn centered_caption(ui: &mut Ui, t: &Theme, text: &str) {
    ui.vertical_centered(|ui| {
        ui.label(rt(text.to_string(), 11.0, W::R, t.muted));
    });
}

fn title_label(ui: &mut Ui, t: &Theme, text: &str) {
    ui.vertical_centered(|ui| {
        ui.label(rt(text.to_string(), 18.0, W::S, t.fg));
    });
}

fn full_button(
    ui: &mut Ui,
    t: &Theme,
    text: &str,
    look: Look,
    enabled: bool,
) -> Response {
    button(ui, t, None, text, look, vec2(ui.available_width(), 38.0), enabled)
}

fn offline_view(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    title_label(ui, t, SHIELD_COULD_NOT_UNLOCK);
    centered_caption(ui, t, SHIELD_UNLOCK_ANYWAY_MAC);
    if full_button(ui, t, SHIELD_RETRY, Look::Primary, true).clicked() {
        app.ui.shield.retry();
    }
    if full_button(ui, t, SHIELD_UNLOCK_ANYWAY, Look::Outline, true).clicked() {
        app.ui.shield.send(ShieldCommand::UnlockLocal { timed: false });
    }
    if full_button(ui, t, SHIELD_KEEP_BLOCKING, Look::Ghost, true).clicked() {
        app.ui.shield.send(ShieldCommand::Dismiss);
    }
}

fn reason_view(app: &mut SfApp, ui: &mut Ui, t: &Theme, budget: bool) {
    let label = if budget {
        SHIELD_BUDGET_REASON_LABEL
    } else {
        SHIELD_REASON_LABEL
    };
    let placeholder = if budget {
        SHIELD_BUDGET_REASON_PLACEHOLDER
    } else {
        SHIELD_REASON_PLACEHOLDER
    };
    let caption = if budget {
        SHIELD_BUDGET_REASON_CAPTION
    } else {
        SHIELD_REASON_CAPTION
    };
    let hold_seconds = app.ui.shield.hold_seconds();
    ui.label(rt(label, 11.0, W::M, t.fg));
    let width = ui.available_width();
    let response = text_area(
        ui,
        t,
        "shield-reason",
        label,
        &mut app.ui.shield.reason,
        placeholder,
        width,
        84.0,
    );
    if response.changed() && app.ui.shield.reason.chars().count() > REASON_MAX_LENGTH {
        app.ui.shield.reason = app.ui.shield.reason.chars().take(REASON_MAX_LENGTH).collect();
    }
    ui.label(rt(caption, 11.0, W::R, t.muted));
    let trimmed = app.ui.shield.reason.trim().to_string();
    let submit_label = if budget {
        SHIELD_BUDGET_REST_OF_TODAY
    } else {
        SHIELD_UNLOCK
    };
    if full_button(ui, t, submit_label, Look::Primary, !trimmed.is_empty()).clicked() {
        if !trimmed.is_empty() {
            let command = if budget {
                ShieldCommand::UnlockBudgetToday { reason: trimmed }
            } else {
                ShieldCommand::Unlock { reason: trimmed }
            };
            app.ui.shield.send(command);
        }
    }
    if !budget {
        if full_button(ui, t, SHIELD_TIMED_UNLOCK, Look::Outline, true).clicked() {
            app.ui.shield.send(ShieldCommand::UnlockTimed);
        }
    }
    ui.horizontal(|ui| {
        if hold_seconds.is_some() {
            if button(ui, t, None, SHIELD_BACK, Look::Ghost, vec2(0.0, 28.0), true).clicked() {
                app.ui.shield.stop_hold();
                app.ui.shield.announcement.clear();
                app.ui.shield.stage = ShieldStage::Locked;
            }
        }
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            let keep = if budget {
                SHIELD_KEEP_BLOCKING
            } else {
                SHIELD_KEEP_LOCKED
            };
            if button(ui, t, None, keep, Look::Ghost, vec2(0.0, 28.0), true).clicked() {
                app.ui.shield.send(ShieldCommand::Dismiss);
            }
        });
    });
}

fn hold_button(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let now_ms = ui.input(|input| input.time) * 1000.0;
    let holding = app.ui.shield.holding;
    let active = app.ui.shield.hold_active();
    let label = if active {
        shield_hold_button_active(app.ui.shield.hold_remaining)
    } else {
        SHIELD_HOLD_BUTTON.to_string()
    };
    let width = ui.available_width();
    let (rect, _) = ui.allocate_exact_size(vec2(width, 40.0), Sense::hover());
    let r = ui.interact(rect, ui.id().with("shield-hold-button"), Sense::click());
    let hot = r.hovered();
    ui.painter().rect_filled(rect, 10, if hot { t.fg.gamma_multiply(0.9) } else { t.fg });
    if active {
        let fill_w = width * app.ui.shield.hold_progress as f32;
        let fill = Rect::from_min_size(rect.min, vec2(fill_w.max(0.0), rect.height()));
        ui.painter().rect_filled(fill, 10, t.muted);
    }
    let g = ui.painter().layout_no_wrap(
        label.clone(),
        font(13.0, W::M),
        t.on_primary,
    );
    ui.painter().galley_with_override_text_color(
        pos2(rect.center().x - g.size().x / 2.0, rect.center().y - g.size().y / 2.0),
        g,
        t.on_primary,
    );
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &label));
    let pressed = r.is_pointer_button_down_on();
    let keyboard_start = r.has_focus()
        && ui.input(|input| input.key_pressed(Key::Space) || input.key_pressed(Key::Enter));
    let keyboard_release = r.has_focus()
        && ui.input(|input| input.key_released(Key::Space) || input.key_released(Key::Enter));
    if (pressed || keyboard_start) && !holding {
        app.ui.shield.start_hold(now_ms);
    } else if holding {
        if keyboard_release || (!pressed && !keyboard_start) {
            app.ui.shield.cancel_hold();
        } else if app.ui.shield.tick_hold(now_ms) {
            ui.ctx().request_repaint();
        }
    }
    if app.ui.shield.holding {
        ui.ctx().request_repaint_after(std::time::Duration::from_millis(50));
    }
}

fn lock_end_line(ui: &mut Ui, t: &Theme, lock: &ShieldLockData, now_ms: i64) {
    let minutes_left = shield_minutes_left(lock.window.end_ms, now_ms);
    if lock.window.kind == ShieldWindowKind::Focus {
        return;
    }
    if let (Some(end_ms), Some(_)) = (lock.window.end_ms, minutes_left) {
        centered_caption(ui, t, &shield_unlock_until(&format_unlock_until(end_ms)));
    }
}

fn lock_subline(lock: &ShieldLockData, now_ms: i64) -> Option<String> {
    if lock.window.kind == ShieldWindowKind::Focus {
        return Some(SHIELD_FOCUS_LOCKED_NOTE.to_string());
    }
    if lock.window.kind == ShieldWindowKind::TopThing {
        return Some(shield_top_thing_subline(&lock.app_name));
    }
    if lock.window.mode == sf_core::BlockingPresetMode::Allow {
        return Some(shield_allow_only_note(Some(&lock.window.preset_name)));
    }
    if let Some(minutes) = shield_minutes_left(lock.window.end_ms, now_ms) {
        return Some(shield_time_left_copy(minutes));
    }
    lock.hold_seconds.map(|seconds| shield_hold_hint(seconds as u32))
}

fn lock_content(app: &mut SfApp, ui: &mut Ui, t: &Theme, lock: &ShieldLockData) {
    let now_ms = app.ws.now().to_millis();
    let is_focus = lock.window.kind == ShieldWindowKind::Focus;
    let hold_seconds = lock.hold_seconds;
    let stage = app.ui.shield.stage;
    let title = if lock.window.kind == ShieldWindowKind::TopThing {
        shield_top_thing_title(&lock.window.title)
    } else {
        lock.window.title.clone()
    };
    let subline = lock_subline(lock, now_ms);
    if stage == ShieldStage::Offline {
        offline_view(app, ui, t);
        return;
    }
    if stage == ShieldStage::Reason || (!is_focus && hold_seconds.is_none()) {
        badge(ui, t, &lock.app_name);
        title_label(ui, t, &title);
        if let Some(subline) = &subline {
            centered_caption(ui, t, subline);
        }
        lock_end_line(ui, t, lock, now_ms);
        reason_view(app, ui, t, false);
        return;
    }
    badge(ui, t, &lock.app_name);
    title_label(ui, t, &title);
    if let Some(subline) = &subline {
        centered_caption(ui, t, subline);
    }
    lock_end_line(ui, t, lock, now_ms);
    if is_focus {
        if full_button(ui, t, SHIELD_PAUSE_SESSION, Look::Primary, true).clicked() {
            app.ui.shield.send(ShieldCommand::PauseSession);
        }
        if full_button(ui, t, SHIELD_KEEP_LOCKED, Look::Ghost, true).clicked() {
            app.ui.shield.send(ShieldCommand::Dismiss);
        }
    } else {
        hold_button(app, ui, t);
        if !app.ui.shield.announcement.is_empty() {
            centered_caption(ui, t, &app.ui.shield.announcement.clone());
        } else {
            centered_caption(ui, t, &shield_hold_hint(hold_seconds.unwrap_or(HoldSeconds::Ten) as u32));
        }
        if full_button(ui, t, SHIELD_KEEP_LOCKED, Look::Ghost, true).clicked() {
            app.ui.shield.send(ShieldCommand::Dismiss);
        }
    }
}

fn budget_content(app: &mut SfApp, ui: &mut Ui, t: &Theme, budget: &ShieldBudgetData) {
    let stage = app.ui.shield.stage;
    if stage == ShieldStage::Offline {
        offline_view(app, ui, t);
        return;
    }
    if stage == ShieldStage::Reason {
        badge(ui, t, &budget.app_name);
        let minutes = ((budget.budget.allowed_seconds.max(60) as f64) / 60.0).round().max(1.0) as i64;
        title_label(ui, t, &shield_budget_title(minutes, &budget.app_name));
        centered_caption(ui, t, SHIELD_BUDGET_SUBLINE);
        reason_view(app, ui, t, true);
        return;
    }
    badge(ui, t, &budget.app_name);
    let minutes = ((budget.budget.allowed_seconds.max(60) as f64) / 60.0).round().max(1.0) as i64;
    title_label(ui, t, &shield_budget_title(minutes, &budget.app_name));
    centered_caption(ui, t, SHIELD_BUDGET_SUBLINE);
    if full_button(ui, t, SHIELD_BUDGET_MORE_MINUTES, Look::Primary, true).clicked() {
        app.ui.shield.send(ShieldCommand::ExtendBudget);
    }
    if let Some(seconds) = budget.hold_seconds {
        hold_button(app, ui, t);
        if !app.ui.shield.announcement.is_empty() {
            centered_caption(ui, t, &app.ui.shield.announcement.clone());
        } else {
            centered_caption(ui, t, &shield_hold_hint_timed(seconds as u32));
        }
    } else if full_button(ui, t, SHIELD_BUDGET_REST_OF_TODAY, Look::Outline, true).clicked() {
        app.ui.shield.stage = ShieldStage::Reason;
    }
    if full_button(ui, t, SHIELD_BUDGET_GOT_IT, Look::Ghost, true).clicked() {
        app.ui.shield.send(ShieldCommand::Dismiss);
    }
}

fn shield_card(app: &mut SfApp, ui: &mut Ui) {
    let Some(data) = app.ui.shield.data.clone() else {
        return;
    };
    let t = Theme::new(data_theme(&data) == DesktopTheme::Dark);
    let outer_width = ui.available_width();
    let inner_width = (outer_width - 42.0).max(240.0);
    let frame = Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(16)
        .inner_margin(20)
        .shadow(Shadow {
            offset: [0, 8],
            blur: 24,
            spread: 0,
            color: Color32::from_black_alpha(if t.dark { 130 } else { 60 }),
        });
    let output = frame.show(ui, |ui| {
        ui.set_width(inner_width);
        ui.vertical(|ui| {
            match &data {
                ShieldWindowData::Lock(lock) => lock_content(app, ui, &t, lock),
                ShieldWindowData::Budget(budget) => budget_content(app, ui, &t, budget),
            }
        });
    });
    let height = output.response.rect.height().ceil().max(140.0) as f32;
    app.ui.shield.requested_height = height;
}

pub fn shield_overlay(app: &mut SfApp, ctx: &Context, t: &Theme) {
    if app.ui.shield.data.is_none() {
        return;
    }
    let work = work_area(ctx);
    let height = app.ui.shield.requested_height.max(140.0) as f64;
    let point = sf_core::shield_position(work, SHIELD_WIDTH, height);
    Area::new(Id::new("shield-overlay"))
        .order(Order::Foreground)
        .fixed_pos(pos2(point.x as f32, point.y as f32))
        .show(ctx, |ui| {
            ui.set_width(SHIELD_WIDTH as f32);
            shield_card(app, ui);
        });
    let _ = t;
}

pub fn shield_viewport(app: &mut SfApp, ui: &mut Ui) {
    shield_card(app, ui);
}
