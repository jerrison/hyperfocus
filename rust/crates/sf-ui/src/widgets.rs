//! Small building blocks shared by every screen.

use crate::icons::{icon, I};
pub use crate::theme::{font, Theme, W};
use chrono::Datelike;
use eframe::egui::text_edit::TextEditOutput;
use eframe::egui::*;
use sf_core::{
    add_days, add_months, from_date_key, is_same_month, month_grid_keys_on, start_of_week_on,
    try_add_days, DateKey, WeekStart,
};
use std::collections::HashMap;
use std::sync::Arc;

pub const HOUR_HEIGHT: f32 = 72.0;
pub const FIRST_HOUR: i32 = 0;
pub const LAST_HOUR: i32 = 24;
pub const MIN_DURATION_HOURS: f32 = 0.25;
pub const TIME_COLUMN_WIDTH: f32 = 64.0;
pub const ALL_DAY_ROW_HEIGHT: f32 = 28.0;
pub const SNAP_HOURS: f32 = 0.25;
pub const DRAG_THRESHOLD_PX: f32 = 5.0;
pub const LANE_INDENT_PCT: f32 = 25.0;
pub const MAX_LANES: usize = 6;
pub const MIN_LANE_WIDTH_PCT: f32 = 20.0;

pub const HOUR_HEIGHT_PRESETS: [(&str, &str, u32); 4] = [
    ("compact", "Compact", 48),
    ("default", "Default", 72),
    ("spacious", "Spacious", 96),
    ("expanded", "Expanded", 144),
];

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SlotLayout {
    pub left: f32,
    pub width: f32,
    pub z_index: i32,
}

pub fn layout_day_blocks(items: &[(String, f32, f32, bool)]) -> HashMap<String, SlotLayout> {
    let mut result: HashMap<String, SlotLayout> = HashMap::new();
    for (id, _, _, is_protected) in items {
        if *is_protected {
            result.insert(
                id.clone(),
                SlotLayout {
                    left: 0.0,
                    width: 100.0,
                    z_index: 0,
                },
            );
        }
    }
    let mut regular: Vec<(String, f32, f32)> = items
        .iter()
        .filter(|(_, _, _, is_protected)| !*is_protected)
        .map(|(id, start, end, _)| (id.clone(), *start, end.max(start + MIN_DURATION_HOURS)))
        .collect();
    regular.sort_by(|a, b| {
        a.1.total_cmp(&b.1)
            .then_with(|| (b.2 - b.1).total_cmp(&(a.2 - a.1)))
            .then_with(|| a.0.cmp(&b.0))
    });
    let mut lane_ends: Vec<f32> = Vec::new();
    for (id, start, end) in regular {
        let mut lane = lane_ends.iter().position(|lane_end| *lane_end <= start);
        if lane.is_none() {
            lane_ends.push(end);
            lane = Some(lane_ends.len() - 1);
        } else if let Some(lane_index) = lane {
            lane_ends[lane_index] = end;
        }
        let lane_index = lane.unwrap_or(0);
        let capped = lane_index.min(MAX_LANES);
        let left = (capped as f32 * LANE_INDENT_PCT).min(100.0 - MIN_LANE_WIDTH_PCT);
        let width = (100.0 - left).max(MIN_LANE_WIDTH_PCT);
        result.insert(
            id,
            SlotLayout {
                left,
                width,
                z_index: capped as i32 + 1,
            },
        );
    }
    result
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CalendarViewKind {
    Day,
    Week,
    Month,
}

pub fn visible_dates(view: CalendarViewKind, current_date: &DateKey, week_starts_on: WeekStart) -> Vec<DateKey> {
    match view {
        CalendarViewKind::Day => vec![current_date.clone()],
        CalendarViewKind::Week => {
            let mut dates = vec![start_of_week_on(current_date, week_starts_on)];
            while dates.len() < 7 {
                let Some(next) = try_add_days(dates.last().expect("non-empty"), 1) else {
                    break;
                };
                dates.push(next);
            }
            dates
        }
        CalendarViewKind::Month => month_grid_keys_on(current_date, week_starts_on),
    }
}

pub fn view_title(view: CalendarViewKind, current_date: &DateKey, week_starts_on: WeekStart) -> String {
    let date = from_date_key(current_date);
    match view {
        CalendarViewKind::Day => date.format("%a, %b %-d").to_string(),
        CalendarViewKind::Month => date.format("%B %Y").to_string(),
        CalendarViewKind::Week => {
            let start = start_of_week_on(current_date, week_starts_on);
            let end = add_days(&start, 6);
            if is_same_month(&start, &end) {
                from_date_key(&start).format("%B %Y").to_string()
            } else {
                format!(
                    "{} – {}",
                    from_date_key(&start).format("%b %-d"),
                    from_date_key(&end).format("%b %-d, %Y")
                )
            }
        }
    }
}

pub fn shift_date(view: CalendarViewKind, current_date: &DateKey, direction: i32) -> DateKey {
    match view {
        CalendarViewKind::Day => add_days(current_date, direction as i64),
        CalendarViewKind::Week => add_days(current_date, 7 * direction as i64),
        CalendarViewKind::Month => add_months(current_date, direction),
    }
}

pub fn format_time(minutes: f64, clock24: bool) -> String {
    let total = (((minutes.round() as i64) % 1440) + 1440) % 1440;
    let hours = total / 60;
    let mins = total % 60;
    if clock24 {
        format!("{hours:02}:{mins:02}")
    } else {
        let suffix = if hours < 12 { "AM" } else { "PM" };
        let hour12 = if hours % 12 == 0 { 12 } else { hours % 12 };
        format!("{hour12}:{mins:02} {suffix}")
    }
}

pub fn format_hour_label(hour: i32, clock24: bool) -> String {
    if clock24 {
        format!("{hour:02}:00")
    } else {
        let suffix = if hour < 12 { "AM" } else { "PM" };
        let hour12 = if hour % 12 == 0 { 12 } else { hour % 12 };
        format!("{hour12} {suffix}")
    }
}

pub fn format_time_range(start_minutes: f64, end_minutes: f64, clock24: bool) -> String {
    format!(
        "{} - {}",
        format_time(start_minutes, clock24),
        format_time(end_minutes, clock24)
    )
}

pub fn snap_hours(hours: f32) -> f32 {
    (hours / SNAP_HOURS).round() * SNAP_HOURS
}

pub fn clamp(value: f32, min: f32, max: f32) -> f32 {
    value.min(max).max(min)
}

pub fn format_duration(minutes: f64) -> String {
    let rounded = minutes.round() as i64;
    let hours = rounded / 60;
    let mins = rounded % 60;
    if hours == 0 {
        format!("{mins}m")
    } else if mins == 0 {
        format!("{hours}h")
    } else {
        format!("{hours}h {mins}m")
    }
}

pub fn format_estimate(minutes: Option<u32>) -> Option<String> {
    match minutes {
        Some(minutes) if minutes > 0 => Some(format_duration(minutes as f64)),
        _ => None,
    }
}

pub fn format_minutes(minutes: f64) -> String {
    format_duration(minutes.max(0.0).round())
}

pub fn format_long_date(date_key: &DateKey) -> String {
    from_date_key(date_key).format("%B %-d, %Y").to_string()
}

pub fn format_short_date(date_key: &DateKey) -> String {
    from_date_key(date_key).format("%b %-d").to_string()
}

pub fn format_deadline(date_key: &DateKey, today_key: &DateKey) -> String {
    if date_key == today_key {
        return "Due today".to_string();
    }
    if *date_key == add_days(today_key, 1) {
        return "Due tomorrow".to_string();
    }
    if *date_key == add_days(today_key, -1) {
        return "Due yesterday".to_string();
    }
    let date = from_date_key(date_key);
    let same_year = date_key.as_str()[..4] == today_key.as_str()[..4];
    if same_year {
        format!("Due {}", date.format("%a, %b %-d"))
    } else {
        format!("Due {}", date.format("%b %-d, %Y"))
    }
}

pub fn format_date_range(start_date: &DateKey, end_date: &DateKey) -> String {
    let start = from_date_key(start_date);
    let end = from_date_key(end_date);
    if start_date.as_str()[..4] == end_date.as_str()[..4] {
        format!("{} – {}", start.format("%b %-d"), end.format("%b %-d, %Y"))
    } else {
        format!(
            "{} – {}",
            start.format("%b %-d, %Y"),
            end.format("%b %-d, %Y")
        )
    }
}

pub fn format_signed_date(timestamp: &sf_core::Timestamp) -> String {
    timestamp
        .to_datetime()
        .with_timezone(&chrono::Local)
        .format("%B %-d, %Y")
        .to_string()
}

pub fn time_of_day_phrase(time_of_day: Option<sf_core::TimeOfDay>) -> &'static str {
    match time_of_day {
        Some(sf_core::TimeOfDay::Morning) => "before noon",
        Some(sf_core::TimeOfDay::Afternoon) => "between noon and 5pm",
        Some(sf_core::TimeOfDay::Evening) => "between 5 and 9pm",
        Some(sf_core::TimeOfDay::Night) => "after 9pm",
        None => "",
    }
}

pub fn pluralize(count: usize, singular: &str, plural: &str) -> String {
    format!("{count} {}", if count == 1 { singular } else { plural })
}

pub fn day_number(date_key: &DateKey) -> u32 {
    from_date_key(date_key).day()
}

pub fn cut(p: &Painter, text: &str, f: FontId, col: Color32, max: f32, rows: usize) -> Arc<Galley> {
    let lay = |text: String, rows: usize| {
        let mut j = text::LayoutJob::simple(text, f.clone(), col, max.max(4.0));
        j.wrap.max_rows = rows;
        j.wrap.break_anywhere = rows == 1;
        p.layout_job(j)
    };
    let g = lay(text.to_string(), rows);
    if rows < 2 || !g.elided {
        return g;
    }
    let full = lay(text.to_string(), usize::MAX);
    let mut left = text;
    let mut lines = vec![];
    for row in full.rows.iter().take(rows - 1) {
        let n: usize = row.text().chars().map(char::len_utf8).sum::<usize>() + row.ends_with_newline as usize;
        let (a, b) = left.split_at(n.min(left.len()));
        lines.push(a.trim().to_string());
        left = b.trim_start();
    }
    let mut j = text::LayoutJob::simple(String::new(), f.clone(), col, f32::INFINITY);
    let last = lay(left.to_string(), 1);
    lines.push(last.rows.first().map(|r| r.text().trim_end().to_string()).unwrap_or_default());
    j.text = lines.join("\n");
    j.sections = vec![text::LayoutSection {
        leading_space: 0.0,
        byte_range: 0..j.text.len(),
        format: TextFormat::simple(f.clone(), col),
    }];
    p.layout_job(j)
}

pub fn put(p: &Painter, at: Pos2, align: Align2, text: &str, size: f32, w: W, col: Color32) -> Rect {
    p.text(at, align, text, font(size, w), col)
}

pub fn put_cut(p: &Painter, left: Pos2, text: &str, size: f32, w: W, col: Color32, max: f32) -> f32 {
    let g = cut(p, text, font(size, w), col, max, 1);
    let width = g.size().x;
    p.galley(pos2(left.x, left.y - g.size().y / 2.0), g, col);
    width
}

pub fn rt(text: impl Into<String>, size: f32, w: W, col: Color32) -> RichText {
    RichText::new(text).font(font(size, w)).color(col)
}

pub fn icon_btn(ui: &Ui, rect: Rect, id: impl std::hash::Hash, i: I, size: f32, t: &Theme, tip: &str) -> Response {
    let r = ui.interact(rect, ui.id().with(("ib", id)), Sense::click());
    if r.hovered() {
        ui.painter().rect_filled(rect, 8, t.hover);
    }
    icon(
        ui.painter(),
        i,
        rect.center(),
        size,
        if r.hovered() { t.fg } else { t.muted },
    );
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, tip));
    r.on_hover_text(tip).on_hover_cursor(CursorIcon::PointingHand)
}

pub fn icon_cell(ui: &mut Ui, t: &Theme, i: I, size: f32, tip: &str) -> Response {
    let (rect, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
    icon_btn(ui, rect, (tip, rect.min.x as i32, rect.min.y as i32), i, size, t, tip)
}

#[derive(Clone, Copy, PartialEq)]
pub enum Look {
    Primary,
    Outline,
    Ghost,
    Danger,
    Tint(Color32),
}

pub fn button(ui: &mut Ui, t: &Theme, i: Option<I>, text: &str, look: Look, size: Vec2, enabled: bool) -> Response {
    button_impl(ui, t, i, text, None, look, size, enabled)
}

pub fn button_labeled(
    ui: &mut Ui,
    t: &Theme,
    i: Option<I>,
    text: &str,
    label: &str,
    look: Look,
    size: Vec2,
    enabled: bool,
) -> Response {
    button_impl(ui, t, i, text, Some(label), look, size, enabled)
}

fn button_impl(
    ui: &mut Ui,
    t: &Theme,
    i: Option<I>,
    text: &str,
    label: Option<&str>,
    look: Look,
    size: Vec2,
    enabled: bool,
) -> Response {
    let g = ui.painter().layout_no_wrap(
        text.to_string(),
        font(if size.y >= 36.0 { 14.0 } else { 12.0 }, W::M),
        Color32::WHITE,
    );
    let iw = if i.is_some() {
        if text.is_empty() {
            14.0
        } else {
            22.0
        }
    } else {
        0.0
    };
    let want = vec2(
        if size.x > 0.0 { size.x } else { g.size().x + iw + 24.0 },
        size.y,
    );
    let sense = if enabled { Sense::click() } else { Sense::hover() };
    let (rect, r) = ui.allocate_exact_size(want, sense);
    let hot = r.hovered() && enabled;
    let (bg, fg, line) = match look {
        Look::Primary => (
            if enabled {
                if hot { t.fg.gamma_multiply(0.88) } else { t.fg }
            } else {
                t.surface2
            },
            if enabled { t.on_primary } else { t.disabled },
            Stroke::NONE,
        ),
        Look::Outline => (
            if hot { t.hover } else { t.card },
            if enabled { t.fg } else { t.disabled },
            Stroke::new(1.0, t.border),
        ),
        Look::Ghost => (
            if hot { t.hover } else { Color32::TRANSPARENT },
            if enabled { t.fg } else { t.disabled },
            Stroke::NONE,
        ),
        Look::Danger => (
            if hot { t.destructive_surface_hover } else { t.destructive_surface },
            t.destructive_text,
            Stroke::NONE,
        ),
        Look::Tint(c) => (
            if hot { c.gamma_multiply(0.88) } else { c },
            Color32::WHITE,
            Stroke::NONE,
        ),
    };
    let radius = if size.y >= 32.0 { 10.0 } else { 8.0 };
    ui.painter().rect(rect, radius, bg, line, StrokeKind::Inside);
    let x0 = rect.center().x - (g.size().x + iw) / 2.0;
    if let Some(i) = i {
        icon(ui.painter(), i, pos2(x0 + 7.0, rect.center().y), 14.0, fg);
    }
    ui.painter().galley_with_override_text_color(
        pos2(x0 + iw, rect.center().y - g.size().y / 2.0),
        g,
        fg,
    );
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, enabled, label.unwrap_or(text)));
    if enabled {
        r.on_hover_cursor(CursorIcon::PointingHand)
    } else {
        r
    }
}

pub fn pill(ui: &mut Ui, t: &Theme, text: &str, active: bool, height: f32) -> Response {
    let g = ui.painter().layout_no_wrap(
        text.to_string(),
        font(12.0, if active { W::M } else { W::R }),
        Color32::WHITE,
    );
    let width = g.size().x + 20.0;
    let (rect, r) = ui.allocate_exact_size(vec2(width, height), Sense::click());
    let hot = r.hovered();
    let (bg, fg, line) = if active {
        (t.fg, t.on_primary, Stroke::NONE)
    } else {
        (
            if hot { t.hover } else { t.card },
            t.fg,
            Stroke::new(1.0, t.border),
        )
    };
    ui.painter()
        .rect(rect, height / 2.0, bg, line, StrokeKind::Inside);
    ui.painter().galley_with_override_text_color(
        pos2(rect.center().x - g.size().x / 2.0, rect.center().y - g.size().y / 2.0),
        g,
        fg,
    );
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, text));
    r.on_hover_cursor(CursorIcon::PointingHand)
}

pub fn segmented(ui: &mut Ui, t: &Theme, label: &str, options: &[(&str, bool)], height: f32) -> Option<usize> {
    let mut clicked = None;
    ui.push_id(label, |ui| {
        let gals: Vec<_> = options
            .iter()
            .map(|(text, _)| {
                ui.painter()
                    .layout_no_wrap(text.to_string(), font(12.0, W::R), Color32::WHITE)
            })
            .collect();
        let widths: Vec<f32> = gals.iter().map(|g| g.size().x + 24.0).collect();
        let total: f32 = widths.iter().sum::<f32>() + 4.0;
        let (rect, _) = ui.allocate_exact_size(vec2(total, height), Sense::hover());
        ui.painter().rect_filled(rect, height / 2.0, t.surface2);
        let mut x = rect.left() + 2.0;
        for (index, (text, active)) in options.iter().enumerate() {
            let item_rect = Rect::from_min_size(pos2(x, rect.top() + 2.0), vec2(widths[index], height - 4.0));
            let r = ui.interact(item_rect, ui.id().with(("seg", index, label)), Sense::click());
            if *active {
                ui.painter().rect(
                    item_rect,
                    (height - 4.0) / 2.0,
                    t.card,
                    Stroke::NONE,
                    StrokeKind::Inside,
                );
            }
            let fg = if *active { t.fg } else { t.muted };
            ui.painter().galley_with_override_text_color(
                pos2(
                    item_rect.center().x - gals[index].size().x / 2.0,
                    item_rect.center().y - gals[index].size().y / 2.0,
                ),
                gals[index].clone(),
                fg,
            );
            r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, text));
            let r = r.on_hover_cursor(CursorIcon::PointingHand);
            if r.clicked() {
                clicked = Some(index);
            }
            x += widths[index];
        }
    });
    clicked
}

pub fn toggle(ui: &mut Ui, t: &Theme, on: &mut bool) -> Response {
    let (rect, mut r) = ui.allocate_exact_size(vec2(32.0, 18.0), Sense::click());
    if r.clicked() {
        *on = !*on;
        r.mark_changed();
    }
    let k = ui.ctx().animate_bool(r.id, *on);
    let (fill, knob) = if *on {
        (t.fg, t.card)
    } else {
        (if t.dark { t.muted } else { t.border_strong }, t.card)
    };
    ui.painter().rect_filled(rect, 9, fill);
    ui.painter()
        .circle_filled(pos2(rect.left() + 9.0 + 14.0 * k, rect.center().y), 7.0, knob);
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Checkbox, true, "toggle"));
    r.on_hover_cursor(CursorIcon::PointingHand)
}

pub fn tick(
    ui: &Ui,
    rect: Rect,
    id: impl std::hash::Hash,
    t: &Theme,
    on: bool,
    label: &str,
) -> bool {
    let r = ui
        .interact(rect.expand(4.0), ui.id().with(("tick", id)), Sense::click())
        .on_hover_cursor(CursorIcon::PointingHand);
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Checkbox, true, label));
    let (fill, line) = if on {
        (t.success, t.success)
    } else if r.hovered() {
        (t.selected, t.border_strong)
    } else {
        (t.card, t.border_strong)
    };
    ui.painter()
        .rect(rect, 4, fill, Stroke::new(1.0, line), StrokeKind::Inside);
    if on {
        icon(ui.painter(), I::Check, rect.center(), 11.0, Color32::WHITE);
    }
    r.clicked()
}

pub fn tick_button(ui: &mut Ui, t: &Theme, label: &str, on: bool) -> Response {
    let (rect, _) = ui.allocate_exact_size(vec2(18.0, 18.0), Sense::hover());
    let box_rect = Rect::from_center_size(rect.center(), vec2(14.0, 14.0));
    let r = ui.interact(rect, ui.id().with(("tickb", label, rect.min.x as i32, rect.min.y as i32)), Sense::click());
    let (fill, line) = if on {
        (t.success, t.success)
    } else if r.hovered() {
        (t.selected, t.border_strong)
    } else {
        (t.card, t.border_strong)
    };
    ui.painter()
        .rect(box_rect, 4, fill, Stroke::new(1.0, line), StrokeKind::Inside);
    if on {
        icon(ui.painter(), I::Check, box_rect.center(), 11.0, Color32::WHITE);
    }
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Checkbox, true, label));
    let r = r.on_hover_cursor(CursorIcon::PointingHand);
    if r.clicked() {
        ui.painter();
    }
    r
}

pub fn toggle_row(ui: &mut Ui, t: &Theme, label: &str, checked: bool) -> bool {
    let width = ui.available_width();
    let (rect, _) = ui.allocate_exact_size(vec2(width, 28.0), Sense::hover());
    let r = ui.interact(rect, ui.id().with(("tr", label, rect.min.x as i32, rect.min.y as i32)), Sense::click());
    let hot = r.hovered();
    if hot {
        ui.painter().rect_filled(rect, 6, t.hover);
    }
    put(
        ui.painter(),
        pos2(rect.left() + 6.0, rect.center().y),
        Align2::LEFT_CENTER,
        label,
        12.0,
        W::R,
        t.fg,
    );
    let sw = Rect::from_center_size(pos2(rect.right() - 22.0, rect.center().y), vec2(32.0, 18.0));
    let (fill, knob) = if checked {
        (t.fg, t.card)
    } else {
        (if t.dark { t.muted } else { t.border_strong }, t.card)
    };
    ui.painter().rect_filled(sw, 9, fill);
    ui.painter().circle_filled(
        pos2(sw.left() + if checked { 23.0 } else { 9.0 }, sw.center().y),
        7.0,
        knob,
    );
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Checkbox, true, label));
    let r = r.on_hover_cursor(CursorIcon::PointingHand);
    r.clicked()
}

pub fn chip(ui: &Ui, right: Pos2, i: Option<I>, text: &str, t: &Theme, col: Color32) -> f32 {
    let g = ui.painter().layout_no_wrap(text.to_string(), font(10.0, W::M), col);
    let iw = if i.is_some() { 13.0 } else { 0.0 };
    let w = g.size().x + iw + 12.0;
    let rect = Rect::from_min_size(pos2(right.x - w, right.y - 8.5), vec2(w, 17.0));
    ui.painter().rect_filled(rect, 6, t.surface2);
    if let Some(i) = i {
        icon(ui.painter(), i, pos2(rect.left() + 11.0, rect.center().y), 10.0, col);
    }
    ui.painter()
        .galley(pos2(rect.left() + 6.0 + iw, rect.center().y - g.size().y / 2.0), g, col);
    w
}

pub fn progress(ui: &mut Ui, t: &Theme, fraction: f64, width: f32, height: f32) {
    let (rect, _) = ui.allocate_exact_size(vec2(width, height), Sense::hover());
    ui.painter().rect_filled(rect, height / 2.0, t.track);
    let f = fraction.clamp(0.0, 1.0) as f32;
    if f > 0.0 {
        let fill = Rect::from_min_size(rect.min, vec2((width * f).max(height), height));
        ui.painter().rect_filled(fill, height / 2.0, t.fg);
    }
}

pub fn progress_fill(ui: &mut Ui, t: &Theme, fraction: f64, width: f32, height: f32, color: Color32) {
    let (rect, _) = ui.allocate_exact_size(vec2(width, height), Sense::hover());
    ui.painter().rect_filled(rect, height / 2.0, t.track);
    let f = fraction.clamp(0.0, 1.0) as f32;
    if f > 0.0 {
        let fill = Rect::from_min_size(rect.min, vec2((width * f).max(height.min(width)), height));
        ui.painter().rect_filled(fill, height / 2.0, color);
    }
}

pub fn edit<'a>(text: &'a mut String, hint: &str, size: f32, w: W, t: &Theme) -> TextEdit<'a> {
    TextEdit::singleline(text)
        .hint_text(rt(hint, size, w, t.muted))
        .font(font(size, w))
        .text_color(t.fg)
        .frame(false)
        .margin(Margin::ZERO)
}

pub fn area<'a>(text: &'a mut String, hint: &str, t: &Theme, rows: usize) -> TextEdit<'a> {
    TextEdit::multiline(text)
        .hint_text(rt(hint, 12.0, W::R, t.muted))
        .font(font(12.0, W::R))
        .text_color(t.fg)
        .frame(false)
        .margin(Margin::ZERO)
        .desired_rows(rows)
}

pub fn text_input(
    ui: &mut Ui,
    t: &Theme,
    id: impl std::hash::Hash,
    label: &str,
    text: &mut String,
    hint: &str,
    width: f32,
    height: f32,
) -> Response {
    let (rect, _) = ui.allocate_exact_size(vec2(width, height), Sense::hover());
    let hot = ui.rect_contains_pointer(rect);
    ui.painter().rect(
        rect,
        8,
        t.card,
        Stroke::new(1.0, if hot { t.border_strong } else { t.border }),
        StrokeKind::Inside,
    );
    let inner = rect.shrink2(vec2(8.0, 4.0));
    let response = ui
        .push_id(("ti", id), |ui| {
            ui.put(
                inner,
                edit(text, hint, 12.0, W::R, t).vertical_align(Align::Center),
            )
        })
        .inner;
    response.widget_info(|| WidgetInfo::labeled(WidgetType::TextEdit, true, label));
    response
}

pub fn text_area(
    ui: &mut Ui,
    t: &Theme,
    id: impl std::hash::Hash,
    label: &str,
    text: &mut String,
    hint: &str,
    width: f32,
    height: f32,
) -> Response {
    text_area_output(ui, t, id, label, text, hint, width, height).response
}

pub fn text_area_output(
    ui: &mut Ui,
    t: &Theme,
    id: impl std::hash::Hash,
    label: &str,
    text: &mut String,
    hint: &str,
    width: f32,
    height: f32,
) -> TextEditOutput {
    let (rect, _) = ui.allocate_exact_size(vec2(width, height), Sense::hover());
    let hot = ui.rect_contains_pointer(rect);
    ui.painter().rect(
        rect,
        8,
        t.card,
        Stroke::new(1.0, if hot { t.border_strong } else { t.border }),
        StrokeKind::Inside,
    );
    let inner = rect.shrink2(vec2(8.0, 6.0));
    let output = ui
        .push_id(("ta", id), |ui| {
            ui.allocate_new_ui(UiBuilder::new().max_rect(inner), |ui| area(text, hint, t, 4).show(ui)).inner
        })
        .inner;
    output.response.widget_info(|| WidgetInfo::labeled(WidgetType::TextEdit, true, label));
    output
}

pub fn dropdown(
    ui: &mut Ui,
    t: &Theme,
    id: impl std::hash::Hash,
    label: &str,
    current: &str,
    options: &[(String, String)],
    width: f32,
) -> Option<String> {
    dropdown_enabled(ui, t, id, label, current, options, width, true)
}

pub fn dropdown_enabled(
    ui: &mut Ui,
    t: &Theme,
    id: impl std::hash::Hash,
    label: &str,
    current: &str,
    options: &[(String, String)],
    width: f32,
    enabled: bool,
) -> Option<String> {
    let sense = if enabled { Sense::click() } else { Sense::hover() };
    let (rect, _) = ui.allocate_exact_size(vec2(width, 32.0), sense);
    let r = ui.interact(rect, ui.id().with(("dd", id)), sense);
    let hot = enabled && r.hovered();
    ui.painter().rect(
        rect,
        8,
        if !enabled {
            t.surface2
        } else if hot {
            t.hover
        } else {
            t.card
        },
        Stroke::new(1.0, t.border),
        StrokeKind::Inside,
    );
    let display = options
        .iter()
        .find(|(value, _)| value == current)
        .map(|(_, text)| text.as_str())
        .unwrap_or(current);
    put_cut(
        ui.painter(),
        pos2(rect.left() + 8.0, rect.center().y),
        display,
        12.0,
        W::R,
        if enabled { t.fg } else { t.disabled },
        width - 32.0,
    );
    icon(
        ui.painter(),
        I::Down,
        pos2(rect.right() - 14.0, rect.center().y),
        13.0,
        if enabled { t.muted } else { t.disabled },
    );
    let accessible = format!("{label}: {display}");
    r.widget_info(|| WidgetInfo::labeled(WidgetType::ComboBox, enabled, &accessible));
    if !enabled {
        return None;
    }
    let r = r.on_hover_cursor(CursorIcon::PointingHand);
    let mut selected = None;
    let popup_id = r.id.with("popup");
    if r.clicked() {
        ui.memory_mut(|m| m.toggle_popup(popup_id));
    }
    popup_below_widget(ui, popup_id, &r, PopupCloseBehavior::CloseOnClickOutside, |ui| {
        ui.set_min_width(width.max(160.0));
        for (value, text) in options {
            let item = menu_item_full(ui, t, None, text, "", false, *value == current, true);
            if item {
                selected = Some(value.clone());
            }
        }
    });
    selected
}

pub fn menu_item(ui: &mut Ui, t: &Theme, i: I, text: &str, key: &str, danger: bool, checked: bool) -> bool {
    menu_item_full(ui, t, Some(i), text, key, danger, checked, true)
}

pub fn menu_item_full(
    ui: &mut Ui,
    t: &Theme,
    i: Option<I>,
    text: &str,
    key: &str,
    danger: bool,
    checked: bool,
    enabled: bool,
) -> bool {
    let sense = if enabled { Sense::click() } else { Sense::hover() };
    let (rect, r) = ui.allocate_exact_size(vec2(ui.available_width().max(190.0), 28.0), sense);
    if enabled && r.hovered() {
        ui.painter().rect_filled(rect, 6, t.overlay_hover);
    }
    let col = if !enabled {
        t.disabled
    } else if danger {
        t.destructive_text
    } else {
        t.fg
    };
    if checked {
        icon(ui.painter(), I::Check, pos2(rect.left() + 15.0, rect.center().y), 14.0, col);
    } else if let Some(i) = i {
        icon(
            ui.painter(),
            i,
            pos2(rect.left() + 15.0, rect.center().y),
            14.0,
            if !enabled {
                t.disabled
            } else if danger {
                col
            } else {
                t.muted
            },
        );
    }
    put(
        ui.painter(),
        pos2(rect.left() + 30.0, rect.center().y),
        Align2::LEFT_CENTER,
        text,
        12.0,
        W::R,
        col,
    );
    if !key.is_empty() {
        put(
            ui.painter(),
            pos2(rect.right() - 8.0, rect.center().y),
            Align2::RIGHT_CENTER,
            key,
            11.0,
            W::R,
            if enabled { t.muted } else { t.disabled },
        );
    }
    r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, enabled, text));
    if !enabled {
        return false;
    }
    let hit = r.on_hover_cursor(CursorIcon::PointingHand).clicked();
    if hit {
        ui.memory_mut(|m| m.close_popup());
    }
    hit
}

pub fn popup<R>(ui: &Ui, r: &Response, key: &str, add: impl FnOnce(&mut Ui) -> R) -> Option<R> {
    let id = r.id.with(key);
    if r.clicked() {
        ui.memory_mut(|m| m.toggle_popup(id));
    }
    popup_below_widget(ui, id, r, PopupCloseBehavior::CloseOnClickOutside, add)
}

pub fn heading(ui: &mut Ui, t: &Theme, text: &str) {
    ui.label(rt(text, 20.0, W::S, t.fg));
}

pub fn card_frame(t: &Theme) -> Frame {
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .inner_margin(12)
}

pub fn modal_frame(t: &Theme) -> Frame {
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(16)
        .inner_margin(20)
        .shadow(Shadow {
            offset: [0, 10],
            blur: 30,
            spread: 0,
            color: Color32::from_black_alpha(if t.dark { 130 } else { 60 }),
        })
}

pub fn divider(ui: &mut Ui, t: &Theme) {
    let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 1.0), Sense::hover());
    ui.painter().rect_filled(rect, 0, t.border);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_times_and_dates() {
        assert_eq!(format_time(9.0 * 60.0, true), "09:00");
        assert_eq!(format_time(9.0 * 60.0, false), "9:00 AM");
        assert_eq!(format_time(13.0 * 60.0 + 30.0, false), "1:30 PM");
        assert_eq!(format_time(0.0, false), "12:00 AM");
        assert_eq!(format_hour_label(13, true), "13:00");
        assert_eq!(format_hour_label(13, false), "1 PM");
        assert_eq!(format_duration(90.0), "1h 30m");
        assert_eq!(format_duration(45.0), "45m");
        assert_eq!(format_estimate(Some(0)), None);
        assert_eq!(format_estimate(Some(120)), Some("2h".to_string()));
        let key = DateKey::new("2026-12-23").unwrap();
        assert_eq!(format_long_date(&key), "December 23, 2026");
        assert_eq!(format_short_date(&key), "Dec 23");
        assert_eq!(format_deadline(&key, &key), "Due today");
        assert_eq!(
            format_deadline(&add_days(&key, 1), &key),
            "Due tomorrow"
        );
    }

    #[test]
    fn computes_visible_dates_and_titles() {
        let key = DateKey::new("2026-12-23").unwrap();
        let day = visible_dates(CalendarViewKind::Day, &key, WeekStart::Monday);
        assert_eq!(day, vec![key.clone()]);
        let week = visible_dates(CalendarViewKind::Week, &key, WeekStart::Monday);
        assert_eq!(week.len(), 7);
        assert_eq!(week[0].as_str(), "2026-12-21");
        assert_eq!(view_title(CalendarViewKind::Week, &key, WeekStart::Monday), "December 2026");
        assert_eq!(view_title(CalendarViewKind::Day, &key, WeekStart::Monday), "Wed, Dec 23");
        assert_eq!(view_title(CalendarViewKind::Month, &key, WeekStart::Monday), "December 2026");
        let month = visible_dates(CalendarViewKind::Month, &key, WeekStart::Monday);
        assert_eq!(month.len() % 7, 0);
        assert!(month.contains(&key));
        assert_eq!(shift_date(CalendarViewKind::Day, &key, 1).as_str(), "2026-12-24");
        assert_eq!(shift_date(CalendarViewKind::Week, &key, -1).as_str(), "2026-12-16");
        assert_eq!(shift_date(CalendarViewKind::Month, &key, 1).as_str(), "2027-01-23");
    }

    #[test]
    fn week_dates_and_month_shift_stay_valid_near_bounds() {
        let max = DateKey::new("9999-12-31").unwrap();
        let week = visible_dates(CalendarViewKind::Week, &max, WeekStart::Monday);
        assert!(!week.is_empty());
        assert!(week.windows(2).all(|pair| pair[0] < pair[1]), "week dates must not duplicate: {week:?}");
        assert!(week.iter().all(|key| DateKey::new(key.as_str()).is_ok()));
        assert_eq!(shift_date(CalendarViewKind::Month, &max, 1).as_str(), "9999-12-31");
        let min = DateKey::new("0000-01-01").unwrap();
        assert_eq!(shift_date(CalendarViewKind::Month, &min, -1).as_str(), "0000-01-01");
    }

    #[test]
    fn lays_out_overlapping_blocks_in_lanes() {
        let items = vec![
            ("a".to_string(), 9.0, 10.0, false),
            ("b".to_string(), 9.0, 11.0, false),
            ("c".to_string(), 10.0, 11.0, false),
            ("p".to_string(), 9.0, 11.0, true),
        ];
        let slots = layout_day_blocks(&items);
        assert_eq!(slots["p"].left, 0.0);
        assert_eq!(slots["p"].width, 100.0);
        assert_eq!(slots["p"].z_index, 0);
        assert_eq!(slots["b"].left, 0.0);
        assert_eq!(slots["b"].width, 100.0);
        assert_eq!(slots["b"].z_index, 1);
        assert_eq!(slots["a"].left, 25.0);
        assert_eq!(slots["a"].width, 75.0);
        assert_eq!(slots["a"].z_index, 2);
        assert_eq!(slots["c"].left, 25.0);
        assert_eq!(slots["c"].width, 75.0);
        assert_eq!(slots["c"].z_index, 2);

        let reuse = layout_day_blocks(&[
            ("a".to_string(), 9.0, 10.0, false),
            ("b".to_string(), 9.5, 10.5, false),
            ("c".to_string(), 10.0, 11.0, false),
        ]);
        assert_eq!(reuse["a"].left, 0.0);
        assert_eq!(reuse["b"].left, 25.0);
        assert_eq!(reuse["c"].left, 0.0);
        assert_eq!(reuse["c"].z_index, 1);

        let deep: Vec<(String, f32, f32, bool)> = (0..7)
            .map(|index| (format!("b{index}"), 9.0, 10.0, false))
            .collect();
        let capped = layout_day_blocks(&deep);
        assert_eq!(capped["b0"].left, 0.0);
        assert_eq!(capped["b3"].left, 75.0);
        assert_eq!(capped["b4"].left, 80.0);
        assert_eq!(capped["b4"].width, 20.0);
        assert_eq!(capped["b6"].left, 80.0);
        assert_eq!(capped["b6"].width, 20.0);
    }
}
