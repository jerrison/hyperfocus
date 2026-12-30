//! Calendar page: header, Day/Week/Month views, right panel, context menu,
//! recurrence scope dialog and block actions.

use eframe::egui::*;
use sf_core::{
    add_days, apply_block_all_day_move, apply_block_move, apply_contained_block_moves,
    block_to_all_day, can_complete_task, create_block, date_key_of_timestamp, expand_block,
    expand_blocks, is_occurrence_visible, is_task_block, is_task_completed_on, merge_block_mutations,
    paste_block_at, timestamp_for, Block, BlockChanges, BlockId, BlockMoveTarget, BlockMutation,
    BlockType, CalendarVisibilitySettings, CreateBlockInput, DateKey, GoalId, ProtectedTimeScope,
    RecurrenceScope, Ritual, Task, TaskId, TimeFormat, WeekStart,
};
use std::collections::{HashMap, HashSet};

use crate::app::SfApp;
use crate::grid::{
    compute_all_day, compute_day_blocks, compute_stack, process_drag, render_all_day_row,
    render_stack_row, render_time_grid,
};
use crate::icons::{icon, I};
use crate::state::{
    input_to_minutes, minutes_to_input, minutes_to_time_input, time_input_to_minutes,
    ContextTarget, PendingScope, ScopeMode, ScopePrompt,
};
use crate::theme::{Theme, W};
use crate::widgets::*;

pub fn calendar_page(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let full = ui.available_rect_before_wrap();
    let right_w = if app.ui.view == CalendarViewKind::Day && app.ui.right_panel_visible {
        364.0
    } else {
        0.0
    };
    let panel_w = (full.width() - if right_w > 0.0 { right_w + 8.0 } else { 0.0 }).max(240.0);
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
                    render_calendar_panel(app, ui, t);
                });
        });
        if right_w > 0.0 {
            ui.add_space(8.0);
            ui.allocate_ui_with_layout(vec2(right_w, height), Layout::top_down(Align::Min), |ui| {
                render_right_panel(app, ui, t);
            });
        }
    });
    let ctx = ui.ctx().clone();
    render_context_menu(app, &ctx, t);
}

fn render_calendar_panel(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let view = app.ui.view;
    let current_date = app.ui.current_date.clone();
    let today = app.ws.today.clone();
    let week_start = app.ws.app_settings.time.week_starts_on;
    let dates = visible_dates(view, &current_date, week_start);
    let range_start = dates.first().cloned().unwrap_or_else(|| current_date.clone());
    let range_end = dates.last().cloned().unwrap_or_else(|| current_date.clone());
    let archived_goal_ids: HashSet<GoalId> = app
        .ws
        .goals
        .iter()
        .filter(|goal| goal.archived)
        .map(|goal| goal.id)
        .collect();
    let visibility = CalendarVisibilitySettings::from_settings(&app.ws.calendar_settings, week_start);
    let occurrences = expand_blocks(&app.ws.blocks, &range_start, &range_end);
    let filtered: Vec<_> = occurrences
        .into_iter()
        .filter(|occurrence| {
            if occurrence
                .block
                .goal_id
                .is_some_and(|goal_id| archived_goal_ids.contains(&goal_id))
            {
                return false;
            }
            if app
                .ui
                .selected_goal_id
                .is_some_and(|goal_id| occurrence.block.goal_id != Some(goal_id))
            {
                return false;
            }
            let task = occurrence
                .block
                .task_id
                .and_then(|task_id| app.ws.task(task_id));
            is_occurrence_visible(
                &occurrence.block,
                &occurrence.date_key,
                &today,
                &visibility,
                task,
            )
        })
        .collect();
    let blocks_by_date = compute_day_blocks(&filtered, &dates);
    let all_day_by_date = compute_all_day(app, &dates, &filtered, &archived_goal_ids);
    let stack_by_date = compute_stack(app, &dates, &archived_goal_ids);

    // Header
    render_calendar_header(app, ui, t, &dates, &today, week_start);

    // Goal filter banner
    if let Some(goal_id) = app.ui.selected_goal_id {
        if let Some(goal) = app.ws.goal(goal_id).cloned() {
            let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 30.0), Sense::hover());
            ui.painter().line_segment(
                [pos2(rect.left(), rect.bottom()), pos2(rect.right(), rect.bottom())],
                Stroke::new(1.0, t.border_soft),
            );
            put(
                ui.painter(),
                pos2(rect.left() + 12.0, rect.center().y),
                Align2::LEFT_CENTER,
                "Showing",
                11.0,
                W::R,
                t.muted,
            );
            let w = put_cut(
                ui.painter(),
                pos2(rect.left() + 62.0, rect.center().y),
                &goal.name,
                11.0,
                W::M,
                t.fg,
                200.0,
            );
            let btn_rect = Rect::from_min_size(pos2(rect.left() + 70.0 + w, rect.center().y - 11.0), vec2(84.0, 22.0));
            let r = ui.interact(btn_rect, ui.id().with("clear-goal-filter"), Sense::click());
            ui.painter().rect(
                btn_rect,
                11,
                t.card,
                Stroke::new(1.0, t.border),
                StrokeKind::Inside,
            );
            put(ui.painter(), btn_rect.center(), Align2::CENTER_CENTER, "Clear filter", 11.0, W::M, t.fg);
            r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, "Clear filter"));
            if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                app.ui.selected_goal_id = None;
            }
        }
    }

    if view == CalendarViewKind::Month {
        render_month_grid(app, ui, t, &dates, &current_date, &today, &filtered, week_start);
    } else {
        render_all_day_row(app, ui, t, &dates, view, &all_day_by_date);
        render_stack_row(app, ui, t, &dates, view, &stack_by_date);
        render_time_grid(app, ui, t, &dates, view, &blocks_by_date);
        process_drag(app, &dates);
    }

    // Coach bar
    let (rect, _) = ui.allocate_exact_size(vec2(ui.available_width(), 38.0), Sense::hover());
    ui.painter().rect_filled(rect, 0, t.surface2);
    ui.painter().line_segment(
        [pos2(rect.left(), rect.top()), pos2(rect.right(), rect.top())],
        Stroke::new(1.0, t.border),
    );
    let g = ui
        .painter()
        .layout_no_wrap("Chat with Coach".to_string(), font(13.0, W::S), t.fg);
    let kbd_w = 22.0;
    let total = 18.0 + 8.0 + g.size().x + 8.0 + kbd_w;
    let start_x = rect.center().x - total / 2.0;
    let btn_rect = Rect::from_min_size(pos2(start_x - 6.0, rect.center().y - 14.0), vec2(total + 12.0, 28.0));
    let resp = ui.interact(btn_rect, ui.id().with("coach-bar"), Sense::click());
    if resp.hovered() {
        ui.painter().rect_filled(btn_rect, 14, t.hover);
    }
    icon(ui.painter(), I::Spark, pos2(start_x + 9.0, rect.center().y), 18.0, t.coach);
    ui.painter().galley_with_override_text_color(
        pos2(start_x + 26.0, rect.center().y - g.size().y / 2.0),
        g,
        t.fg,
    );
    let kbd_rect = Rect::from_center_size(
        pos2(start_x + 26.0 + total - 26.0 - kbd_w / 2.0, rect.center().y),
        vec2(kbd_w, 18.0),
    );
    ui.painter().rect_filled(kbd_rect, 9, t.surface3);
    put(ui.painter(), kbd_rect.center(), Align2::CENTER_CENTER, "/", 11.0, W::M, t.muted);
    resp.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, "Chat with Coach /"));
    if resp.on_hover_cursor(CursorIcon::PointingHand).clicked() {
        app.ui.toast("Chat with Coach lands in a later Rust slice.");
    }
}

fn render_calendar_header(
    app: &mut SfApp,
    ui: &mut Ui,
    t: &Theme,
    dates: &[DateKey],
    today: &DateKey,
    week_start: WeekStart,
) {
    let view = app.ui.view;
    let current_date = app.ui.current_date.clone();
    let width = ui.available_width();
    let (rect, _) = ui.allocate_exact_size(vec2(width, 48.0), Sense::hover());
    ui.painter().line_segment(
        [pos2(rect.left(), rect.bottom()), pos2(rect.right(), rect.bottom())],
        Stroke::new(1.0, t.border),
    );
    let period = match view {
        CalendarViewKind::Day => "day",
        CalendarViewKind::Week => "week",
        CalendarViewKind::Month => "month",
    };
    let prev_rect = Rect::from_min_size(pos2(rect.left() + 8.0, rect.center().y - 14.0), vec2(28.0, 28.0));
    if icon_btn(
        ui,
        prev_rect,
        "cal-prev",
        I::Left,
        16.0,
        t,
        &format!("Previous {period}"),
    )
    .clicked()
    {
        app.ui.current_date = shift_date(view, &current_date, -1);
        app.ui.clear_selection();
    }
    let next_rect = Rect::from_min_size(pos2(rect.left() + 36.0, rect.center().y - 14.0), vec2(28.0, 28.0));
    if icon_btn(
        ui,
        next_rect,
        "cal-next",
        I::Right,
        16.0,
        t,
        &format!("Next {period}"),
    )
    .clicked()
    {
        app.ui.current_date = shift_date(view, &current_date, 1);
        app.ui.clear_selection();
    }
    let title = view_title(view, &current_date, week_start);
    let title_pos = pos2(rect.left() + 72.0, rect.center().y);
    let title_w = put_cut(ui.painter(), title_pos, &title, 13.0, W::S, t.fg, 220.0);
    if !dates.contains(today) {
        let today_rect = Rect::from_min_size(
            pos2(rect.left() + 82.0 + title_w, rect.center().y - 12.0),
            vec2(52.0, 24.0),
        );
        let r = ui.interact(today_rect, ui.id().with("cal-today"), Sense::click());
        ui.painter().rect(
            today_rect,
            12,
            t.card,
            Stroke::new(1.0, t.border),
            StrokeKind::Inside,
        );
        put(ui.painter(), today_rect.center(), Align2::CENTER_CENTER, "Today", 11.0, W::M, t.fg);
        r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, "Today"));
        if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
            app.ui.current_date = today.clone();
            app.ui.clear_selection();
        }
    }

    // Right-side controls
    let mut right_x = rect.right() - 8.0;
    let mut place = |ui: &mut Ui, label: &str, icon_id: I| -> Response {
        right_x -= 32.0;
        let r = Rect::from_min_size(pos2(right_x, rect.center().y - 15.0), vec2(30.0, 30.0));
        icon_btn(ui, r, ("cal-hdr", label), icon_id, 16.0, t, label)
    };
    let display_trigger = place(ui, "Display settings", I::Sliders);
    let reality_trigger = if view != CalendarViewKind::Month {
        Some(place(ui, "Reality Tracking", I::Bolt))
    } else {
        None
    };
    let protected_trigger = if view != CalendarViewKind::Month {
        Some(place(ui, "Protected time", I::Shield))
    } else {
        None
    };
    let sync_trigger = place(ui, "Sync calendars", I::Refresh);
    if sync_trigger.clicked() {
        app.ui.toast("Calendars are local in the clone — sample data is already in sync.");
    }

    if let Some(trigger) = protected_trigger {
        popup(ui, &trigger, "protected-pop", |ui| {
            ui.set_width(280.0);
            ui.label(rt("Protected time", 11.0, W::M, t.muted));
            let settings = app.ws.calendar_settings.clone();
            let mut next = settings.clone();
            if toggle_row(ui, t, "Show protected time", settings.protected_time_visible) {
                next.protected_time_visible = !settings.protected_time_visible;
            }
            if toggle_row(ui, t, "Move blocks with protected time", settings.protected_time_moves_blocks) {
                next.protected_time_moves_blocks = !settings.protected_time_moves_blocks;
            }
            ui.label(rt("Scope", 11.0, W::M, t.muted));
            ui.horizontal(|ui| {
                for (scope, label) in [
                    (ProtectedTimeScope::FullWeek, "Full week"),
                    (ProtectedTimeScope::RemainingWeek, "Remaining week"),
                    (ProtectedTimeScope::Today, "Today"),
                ] {
                    let active = settings.protected_time_scope == scope;
                    let r = button(
                        ui,
                        t,
                        None,
                        label,
                        if active { Look::Primary } else { Look::Outline },
                        vec2(0.0, 28.0),
                        true,
                    );
                    if r.clicked() {
                        next.protected_time_scope = scope;
                    }
                }
            });
            ui.label(rt(
                "Protected time is drawn behind other blocks. Choose whether it repeats across the full week, the rest of this week, or today only.",
                11.0,
                W::R,
                t.muted,
            ));
            if next != settings {
                app.ws.save_calendar_settings(next);
            }
        });
    }
    if let Some(trigger) = reality_trigger {
        popup(ui, &trigger, "reality-pop", |ui| {
            ui.set_width(280.0);
            ui.label(rt("Reality Tracking", 11.0, W::M, t.muted));
            let settings = app.ws.calendar_settings.clone();
            if toggle_row(ui, t, "Show reality lane in Day view", settings.show_reality_lane) {
                app.ws.save_calendar_settings(sf_core::CalendarSettings {
                    show_reality_lane: !settings.show_reality_lane,
                    ..settings
                });
            }
            ui.label(rt("Not tracking yet.", 11.0, W::R, t.muted));
            ui.label(rt(
                "Records what was on screen during focus sessions. Stored on this Mac only.",
                11.0,
                W::R,
                t.muted,
            ));
        });
    }
    popup(ui, &display_trigger, "display-pop", |ui| {
        ui.set_width(320.0);
        ui.label(rt("Display settings", 12.0, W::M, t.fg));
        ui.label(rt("Tasks", 11.0, W::M, t.muted));
        let settings = app.ws.calendar_settings.clone();
        let mut next = settings.clone();
        if toggle_row(ui, t, "Show scheduled tasks", settings.show_scheduled_tasks) {
            next.show_scheduled_tasks = !settings.show_scheduled_tasks;
        }
        if toggle_row(ui, t, "Show tasks finished today", settings.show_tasks_finished_today) {
            next.show_tasks_finished_today = !settings.show_tasks_finished_today;
        }
        if toggle_row(ui, t, "Show all finished tasks", settings.show_all_finished_tasks) {
            next.show_all_finished_tasks = !settings.show_all_finished_tasks;
        }
        ui.label(rt("Density", 11.0, W::M, t.muted));
        ui.horizontal(|ui| {
            for (_, label, value) in HOUR_HEIGHT_PRESETS {
                let active = settings.hour_height == value;
                if button(
                    ui,
                    t,
                    None,
                    label,
                    if active { Look::Primary } else { Look::Outline },
                    vec2(68.0, 28.0),
                    true,
                )
                .clicked()
                {
                    next.hour_height = value;
                }
            }
        });
        ui.label(rt("Clock", 11.0, W::M, t.muted));
        ui.horizontal(|ui| {
            for (value, label) in [
                (TimeFormat::TwentyFourHour, "24-hour"),
                (TimeFormat::TwelveHour, "12-hour"),
            ] {
                let active = settings.time_format == value;
                if button(
                    ui,
                    t,
                    None,
                    label,
                    if active { Look::Primary } else { Look::Outline },
                    vec2(88.0, 28.0),
                    true,
                )
                .clicked()
                {
                    next.time_format = value;
                }
            }
        });
        ui.label(rt("Sleep", 11.0, W::M, t.muted));
        ui.horizontal(|ui| {
            let wind_id = ui.id().with("sleep-wind");
            let wake_id = ui.id().with("sleep-wake");
            let mut wind = ui
                .data(|d| d.get_temp::<String>(wind_id))
                .unwrap_or_else(|| minutes_to_time_input(settings.sleep_wind_down_minutes));
            let mut wake = ui
                .data(|d| d.get_temp::<String>(wake_id))
                .unwrap_or_else(|| minutes_to_time_input(settings.sleep_wake_up_minutes));
            ui.label(rt("Wind down", 11.0, W::R, t.muted));
            let wind_resp = text_input(ui, t, "sleep-wind", "Sleep wind down", &mut wind, "23:00", 64.0, 28.0);
            ui.label(rt("Wake up", 11.0, W::R, t.muted));
            let wake_resp = text_input(ui, t, "sleep-wake", "Sleep wake up", &mut wake, "07:00", 64.0, 28.0);
            ui.data_mut(|d| {
                d.insert_temp(wind_id, wind.clone());
                d.insert_temp(wake_id, wake.clone());
            });
            if wind_resp.lost_focus() {
                if let Some(minutes) = time_input_to_minutes(&wind) {
                    next.sleep_wind_down_minutes = minutes;
                }
            }
            if wake_resp.lost_focus() {
                if let Some(minutes) = time_input_to_minutes(&wake) {
                    next.sleep_wake_up_minutes = minutes;
                }
            }
        });
        ui.label(rt(
            "Sleep shading is 3% in light mode and 25% in dark mode.",
            11.0,
            W::R,
            t.muted,
        ));
        if next != settings {
            app.ws.save_calendar_settings(next);
        }
    });
}

fn render_month_grid(
    app: &mut SfApp,
    ui: &mut Ui,
    t: &Theme,
    dates: &[DateKey],
    current_date: &DateKey,
    today: &DateKey,
    filtered: &[sf_core::BlockOccurrence],
    week_start: WeekStart,
) {
    let weekdays: [&str; 7] = if week_start == WeekStart::Sunday {
        ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    } else {
        ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    };
    let width = ui.available_width();
    let (header_rect, _) = ui.allocate_exact_size(vec2(width, 38.0), Sense::hover());
    ui.painter().line_segment(
        [pos2(header_rect.left(), header_rect.bottom()), pos2(header_rect.right(), header_rect.bottom())],
        Stroke::new(1.0, t.border),
    );
    let col_w = width / 7.0;
    for (index, day) in weekdays.iter().enumerate() {
        let x = header_rect.left() + index as f32 * col_w;
        put(
            ui.painter(),
            pos2(x + col_w / 2.0, header_rect.center().y),
            Align2::CENTER_CENTER,
            day,
            12.0,
            W::R,
            t.muted,
        );
        if index + 1 < 7 {
            ui.painter().line_segment(
                [
                    pos2(x + col_w, header_rect.top()),
                    pos2(x + col_w, header_rect.bottom()),
                ],
                Stroke::new(1.0, t.border_soft),
            );
        }
    }
    let mut counts: HashMap<DateKey, usize> = HashMap::new();
    for date_key in dates {
        let mut count = 0usize;
        for occurrence in filtered {
            if &occurrence.date_key == date_key {
                count += 1;
            } else if occurrence.block.is_all_day {
                let days = ((occurrence.end_minutes / 1440.0).ceil() as i64).max(1);
                if date_key >= &occurrence.date_key && date_key <= &add_days(&occurrence.date_key, days - 1) {
                    count += 1;
                }
            }
        }
        for entry in &app.ws.journal_entries {
            if entry.show_on_calendar && &entry.date == date_key {
                count += 1;
            }
        }
        counts.insert(date_key.clone(), count);
    }
    let weeks = (dates.len() + 6) / 7;
    let body_height = (ui.available_height() - 44.0).max(120.0);
    let row_h = body_height / weeks.max(1) as f32;
    let (body_rect, _) = ui.allocate_exact_size(vec2(width, body_height), Sense::hover());
    for (week_index, week) in dates.chunks(7).enumerate() {
        for (day_index, date_key) in week.iter().enumerate() {
            let cell = Rect::from_min_size(
                pos2(
                    body_rect.left() + day_index as f32 * col_w,
                    body_rect.top() + week_index as f32 * row_h,
                ),
                vec2(col_w, row_h),
            );
            let in_month = sf_core::is_same_month(date_key, current_date);
            let is_today = date_key == today;
            let count = counts.get(date_key).copied().unwrap_or(0);
            let r = ui.interact(cell, ui.id().with(("month-cell", date_key)), Sense::click());
            let bg = if is_today {
                t.today
            } else if in_month {
                t.card
            } else {
                t.bg
            };
            ui.painter().rect_filled(cell, 0, bg);
            if r.hovered() {
                ui.painter().rect_filled(cell, 0, crate::theme::alpha(t.hover, 0.6));
            }
            if day_index + 1 < 7 {
                ui.painter().line_segment(
                    [pos2(cell.right(), cell.top()), pos2(cell.right(), cell.bottom())],
                    Stroke::new(1.0, t.border_soft),
                );
            }
            if week_index + 1 < weeks {
                ui.painter().line_segment(
                    [pos2(cell.left(), cell.bottom()), pos2(cell.right(), cell.bottom())],
                    Stroke::new(1.0, t.border_soft),
                );
            }
            let day_circle = Rect::from_min_size(pos2(cell.left() + 8.0, cell.top() + 8.0), vec2(24.0, 24.0));
            if is_today {
                ui.painter().circle_filled(day_circle.center(), 12.0, t.red);
            }
            put(
                ui.painter(),
                day_circle.center(),
                Align2::CENTER_CENTER,
                &day_number(date_key).to_string(),
                12.0,
                if is_today { W::S } else if in_month { W::M } else { W::R },
                if is_today {
                    Color32::WHITE
                } else if in_month {
                    t.fg
                } else {
                    t.muted
                },
            );
            let count_text = format!("{} {}", count, if count == 1 { "block" } else { "blocks" });
            let y = cell.bottom() - 14.0;
            ui.painter()
                .circle_filled(pos2(cell.left() + 12.0, y), 2.5, t.border_strong);
            put(
                ui.painter(),
                pos2(cell.left() + 18.0, y),
                Align2::LEFT_CENTER,
                &count_text,
                11.0,
                W::R,
                t.muted,
            );
            let label = format!("{}, {count_text}", date_key.as_str());
            r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &label));
            if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                app.ui.current_date = date_key.clone();
                app.ui.view = CalendarViewKind::Day;
                app.ui.clear_selection();
            }
        }
    }
}

fn render_right_panel(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    ScrollArea::vertical()
        .id_salt("right-panel-scroll")
        .auto_shrink([false, false])
        .show(ui, |ui| {
            let score = app.ws.focus_score(&app.ui.current_date);
            let remaining = score.detail.total_blocks.saturating_sub(score.detail.completed_blocks);
            Frame::new()
                .fill(t.card)
                .stroke(Stroke::new(1.0, t.border))
                .corner_radius(12)
                .inner_margin(16)
                .show(ui, |ui| {
                    ui.set_width(330.0);
                    ui.label(rt(format!("{}%", score.score), 22.0, W::S, t.fg));
                    ui.add_space(4.0);
                    progress(ui, t, score.fraction, 330.0, 6.0);
                    ui.horizontal(|ui| {
                        if score.detail.total_blocks == 0 {
                            ui.label(rt("No tasks planned", 11.0, W::R, t.muted));
                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                ui.label(rt("Add tasks to your day", 11.0, W::R, t.muted));
                            });
                        } else if score.fraction >= 1.0 {
                            ui.label(rt("Day complete", 11.0, W::R, t.muted));
                        } else {
                            ui.label(rt(
                                format!(
                                    "{} {} completed",
                                    score.detail.completed_blocks,
                                    if score.detail.completed_blocks == 1 { "task" } else { "tasks" }
                                ),
                                11.0,
                                W::R,
                                t.muted,
                            ));
                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                ui.label(rt(format!("{remaining} remaining"), 11.0, W::R, t.muted));
                            });
                        }
                    });
                });
            let selected = app
                .ui
                .selected_block_id
                .and_then(|id| app.ws.block(id).cloned());
            if let Some(block) = selected {
                let occurrence_date = app
                    .ui
                    .selected_occurrence_date
                    .clone()
                    .unwrap_or_else(|| date_key_of_timestamp(&block.start_time));
                let occurrence = expand_block(&block, &occurrence_date, &occurrence_date)
                    .into_iter()
                    .find(|item| item.block.id == block.id);
                if let Some(occurrence) = occurrence {
                    ui.add_space(8.0);
                    render_block_detail(app, ui, t, &block, &occurrence);
                }
            }
        });
}

fn render_block_detail(
    app: &mut SfApp,
    ui: &mut Ui,
    t: &Theme,
    block: &Block,
    occurrence: &sf_core::BlockOccurrence,
) {
    let clock24 = app.ws.calendar_settings.time_format == TimeFormat::TwentyFourHour;
    app.ui
        .block_detail_sync(block, &occurrence.date_key, occurrence.start_minutes, occurrence.end_minutes);
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .inner_margin(16)
        .show(ui, |ui| {
            ui.set_width(330.0);
            ui.horizontal(|ui| {
                ui.label(rt("Block detail", 11.0, W::M, t.muted));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    let (rect, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                    if icon_btn(ui, rect, "close-block-detail", I::Close, 14.0, t, "Close block detail").clicked() {
                        app.ui.clear_selection();
                    }
                });
            });
            let title_resp = text_input(
                ui,
                t,
                "block-title",
                "Block title",
                &mut app.ui.block_title,
                "Block title",
                330.0,
                32.0,
            );
            if title_resp.lost_focus() {
                if ui.input(|i| i.key_pressed(Key::Escape)) {
                    app.ui.block_title = block.title.clone();
                } else {
                    let next = app.ui.block_title.trim().to_string();
                    if next.is_empty() {
                        app.ui.block_title = block.title.clone();
                    } else if next != block.title {
                        app.calendar_queue_block_edit(
                            block,
                            &occurrence.date_key,
                            BlockChanges::title(next),
                        );
                    }
                }
            }
            ui.add_space(4.0);
            let is_ritual = block.block_type == BlockType::Ritual && block.ritual.is_some();
            if is_ritual {
                let label = if block.ritual == Some(Ritual::DailySync) {
                    "Start daily sync"
                } else {
                    "Start weekly sync"
                };
                if button(ui, t, Some(I::Play), label, Look::Outline, vec2(330.0, 32.0), true).clicked() {
                    app.ui.toast("Coach syncs land in a later Rust slice.");
                }
            } else if !block.is_all_day && block.block_type != BlockType::Protected && !block.is_completed {
                if button(ui, t, Some(I::Play), "Start focus", Look::Outline, vec2(330.0, 32.0), true).clicked() {
                    app.ui.toast("Focus sessions land in a later Rust slice.");
                }
            }
            ui.add_space(4.0);
            ui.label(rt("Type", 11.0, W::R, t.muted));
            ui.horizontal(|ui| {
                for (value, label) in [
                    (BlockType::Task, "Task"),
                    (BlockType::Event, "Event"),
                    (BlockType::Protected, "Protected"),
                ] {
                    let active = block.block_type == value;
                    if button(
                        ui,
                        t,
                        None,
                        label,
                        if active { Look::Primary } else { Look::Outline },
                        vec2(102.0, 28.0),
                        true,
                    )
                    .clicked()
                        && !active
                    {
                        app.calendar_queue_block_edit(
                            block,
                            &occurrence.date_key,
                            BlockChanges {
                                block_type: Some(value),
                                ..Default::default()
                            },
                        );
                    }
                }
            });
            ui.add_space(4.0);
            ui.label(rt("Goal", 11.0, W::R, t.muted));
            let current_goal = block
                .goal_id
                .and_then(|goal_id| app.ws.goal(goal_id))
                .map(|goal| goal.name.clone())
                .unwrap_or_else(|| "No goal".to_string());
            let mut options: Vec<(String, String)> = vec![("".to_string(), "No goal".to_string())];
            for goal in app
                .ws
                .goals
                .iter()
                .filter(|goal| !goal.archived)
                .cloned()
                .collect::<Vec<_>>()
            {
                options.push((goal.id.to_string(), goal.name));
            }
            if let Some(selected) = dropdown(ui, t, "block-goal", "Block goal", &current_goal, &options, 330.0) {
                let goal_id = if selected.is_empty() {
                    None
                } else {
                    app.ws
                        .goals
                        .iter()
                        .find(|goal| goal.id.to_string() == selected)
                        .map(|goal| goal.id)
                };
                if goal_id != block.goal_id {
                    app.calendar_queue_block_edit(
                        block,
                        &occurrence.date_key,
                        BlockChanges {
                            goal_id: Some(goal_id),
                            ..Default::default()
                        },
                    );
                }
            }
            ui.add_space(4.0);
            if block.is_all_day {
                ui.label(rt(
                    format!("All-day · {}", occurrence.date_key),
                    11.0,
                    W::R,
                    t.muted,
                ));
            } else {
                ui.horizontal(|ui| {
                    ui.label(rt("Start", 11.0, W::R, t.muted));
                    let start_resp = text_input(
                        ui,
                        t,
                        "block-start",
                        "Start time",
                        &mut app.ui.block_start,
                        "09:00",
                        64.0,
                        28.0,
                    );
                    ui.label(rt("End", 11.0, W::R, t.muted));
                    let end_resp = text_input(
                        ui,
                        t,
                        "block-end",
                        "End time",
                        &mut app.ui.block_end,
                        "10:00",
                        64.0,
                        28.0,
                    );
                    let apply = |app: &mut SfApp, start: f64, end: f64| {
                        let start = start.clamp(0.0, 1439.0);
                        let mut end = end.clamp(0.0, 1440.0);
                        if end <= start {
                            end = (start + 15.0).min(1440.0);
                        }
                        let changes = BlockChanges {
                            start_time: Some(timestamp_for(&occurrence.date_key, start)),
                            end_time: Some(timestamp_for(&occurrence.date_key, end)),
                            ..Default::default()
                        };
                        app.calendar_queue_block_edit(block, &occurrence.date_key, changes);
                    };
                    if start_resp.changed() {
                        app.ui.block_start_dirty = true;
                    }
                    if end_resp.changed() {
                        app.ui.block_end_dirty = true;
                    }
                    let start_lost = start_resp.lost_focus();
                    let end_lost = end_resp.lost_focus();
                    if start_lost || end_lost {
                        if ui.input(|i| i.key_pressed(Key::Escape)) {
                            app.ui.block_start = minutes_to_input(occurrence.start_minutes);
                            app.ui.block_end = minutes_to_input(occurrence.end_minutes);
                        } else {
                            let start_display = minutes_to_input(occurrence.start_minutes);
                            let end_display = minutes_to_input(occurrence.end_minutes);
                            let parsed_start = if app.ui.block_start_dirty {
                                input_to_minutes(&app.ui.block_start)
                            } else {
                                Some(occurrence.start_minutes)
                            };
                            let parsed_end = if app.ui.block_end_dirty {
                                input_to_minutes(&app.ui.block_end)
                            } else {
                                Some(occurrence.end_minutes)
                            };
                            if let (Some(start), Some(end)) = (parsed_start, parsed_end) {
                                let start = start.clamp(0.0, 1439.0);
                                let mut end = end.clamp(0.0, 1440.0);
                                if end <= start {
                                    end = (start + 15.0).min(1440.0);
                                }
                                if (start - occurrence.start_minutes).abs() > 0.01
                                    || (end - occurrence.end_minutes).abs() > 0.01
                                {
                                    apply(app, start, end);
                                } else {
                                    app.ui.block_start = start_display;
                                    app.ui.block_end = end_display;
                                }
                            } else {
                                app.ui.block_start = start_display;
                                app.ui.block_end = end_display;
                            }
                        }
                        app.ui.block_start_dirty = false;
                        app.ui.block_end_dirty = false;
                    }
                });
            }
            let mut summary = if block.is_all_day {
                "All day".to_string()
            } else {
                format_time_range(occurrence.start_minutes, occurrence.end_minutes, clock24)
            };
            if let Some(label) = sf_core::describe_recurrence(block.recurrence.as_deref()) {
                summary.push_str(&format!(" · {label}"));
            } else if sf_core::has_recurrence(block) {
                summary.push_str(" · Repeats");
            }
            if is_ritual {
                summary.push_str(if block.ritual == Some(Ritual::DailySync) {
                    " · Daily sync"
                } else {
                    " · Weekly sync"
                });
            }
            ui.label(rt(summary, 11.0, W::R, t.muted));
            ui.add_space(4.0);
            if toggle_row(ui, t, "All-day", block.is_all_day) {
                app.request_scope_or_run(
                    ScopeMode::AllDay,
                    block,
                    &occurrence.date_key,
                    PendingScope::ConvertAllDay {
                        to_all_day: !block.is_all_day,
                    },
                );
            }
            if toggle_row(ui, t, "Completed", block.is_completed) {
                app.calendar_toggle_block_complete(block, &occurrence.date_key);
            }
            ui.label(rt("Notes", 11.0, W::R, t.muted));
            let notes_resp = text_area(
                ui,
                t,
                "block-notes",
                "Block notes",
                &mut app.ui.block_notes,
                "Add notes…",
                330.0,
                80.0,
            );
            if notes_resp.lost_focus() {
                if ui.input(|i| i.key_pressed(Key::Escape)) {
                    app.ui.block_notes = block.notes.clone();
                } else if app.ui.block_notes != block.notes {
                    app.calendar_queue_block_edit(
                        block,
                        &occurrence.date_key,
                        BlockChanges {
                            notes: Some(app.ui.block_notes.clone()),
                            ..Default::default()
                        },
                    );
                }
            }
            ui.add_space(4.0);
            if button(ui, t, Some(I::Trash), "Delete block", Look::Danger, vec2(330.0, 32.0), true).clicked() {
                app.calendar_request_delete(block, &occurrence.date_key);
            }
        });
}

#[derive(Clone, Debug)]
enum MenuAction {
    NewBlock(DateKey, f64, bool),
    NewTaskWithDeadline(DateKey),
    NewRitual(Ritual, DateKey, f64),
    Paste(DateKey, f64, bool),
    EditBlock(BlockId, DateKey),
    DuplicateNextDay(BlockId, DateKey),
    CopyBlock(BlockId),
    DuplicateHere(BlockId, DateKey),
    Unpin(BlockId, DateKey),
    DeleteBlock(BlockId, DateKey),
    ToggleTask(TaskId, DateKey),
    OpenTask(TaskId),
    PinTask(TaskId, DateKey),
    StartFocusTask(TaskId),
    RemoveStack(TaskId),
}

fn render_context_menu(app: &mut SfApp, ctx: &Context, t: &Theme) {
    let Some(menu) = app.ui.menu.clone() else {
        return;
    };
    let today = app.ws.today.clone();
    let mut items: Vec<(String, String, bool, bool, MenuAction)> = Vec::new();
    match &menu.target {
        ContextTarget::Slot {
            date_key,
            minutes,
            all_day,
        } => {
            let start = if *all_day { 9.0 * 60.0 } else { *minutes };
            items.push((
                if *all_day { "New all-day block" } else { "New block" }.to_string(),
                String::new(),
                false,
                true,
                MenuAction::NewBlock(date_key.clone(), start, *all_day),
            ));
            items.push((
                "New task with deadline".to_string(),
                String::new(),
                false,
                true,
                MenuAction::NewTaskWithDeadline(date_key.clone()),
            ));
            items.push((
                "New daily sync".to_string(),
                String::new(),
                false,
                true,
                MenuAction::NewRitual(Ritual::DailySync, date_key.clone(), start),
            ));
            items.push((
                "New weekly sync".to_string(),
                String::new(),
                false,
                true,
                MenuAction::NewRitual(Ritual::WeeklySync, date_key.clone(), start),
            ));
            if app.ui.block_clipboard.is_some() {
                items.push((
                    "Paste block".to_string(),
                    "⌘V".to_string(),
                    false,
                    true,
                    MenuAction::Paste(date_key.clone(), start, *all_day),
                ));
            }
        }
        ContextTarget::Block {
            block_id,
            occurrence_date,
        } => {
            if let Some(block) = app.ws.block(*block_id).cloned() {
                items.push((
                    "Edit block".to_string(),
                    String::new(),
                    false,
                    true,
                    MenuAction::EditBlock(block.id, occurrence_date.clone()),
                ));
                items.push((
                    "Duplicate to next day".to_string(),
                    "⌘D".to_string(),
                    false,
                    true,
                    MenuAction::DuplicateNextDay(block.id, occurrence_date.clone()),
                ));
                items.push((
                    "Copy block".to_string(),
                    "⌘C".to_string(),
                    false,
                    true,
                    MenuAction::CopyBlock(block.id),
                ));
                items.push((
                    "Duplicate".to_string(),
                    String::new(),
                    false,
                    true,
                    MenuAction::DuplicateHere(block.id, occurrence_date.clone()),
                ));
                if is_task_block(&block) {
                    items.push((
                        "Unpin to Stack".to_string(),
                        "U".to_string(),
                        false,
                        true,
                        MenuAction::Unpin(block.id, occurrence_date.clone()),
                    ));
                }
                items.push((
                    if sf_core::has_recurrence(&block) {
                        "Delete repeating block…"
                    } else {
                        "Delete block"
                    }
                    .to_string(),
                    "⌫".to_string(),
                    true,
                    true,
                    MenuAction::DeleteBlock(block.id, occurrence_date.clone()),
                ));
            }
        }
        ContextTarget::Deadline { task_id, date_key } => {
            if let Some(task) = app.ws.task(*task_id).cloned() {
                let completed = if task.is_habit {
                    is_task_completed_on(&task, date_key)
                } else {
                    task.completed_at.is_some()
                };
                items.push((
                    if completed { "Reopen task" } else { "Mark task done" }.to_string(),
                    "Enter".to_string(),
                    false,
                    true,
                    MenuAction::ToggleTask(task.id, date_key.clone()),
                ));
                items.push((
                    "Open task".to_string(),
                    String::new(),
                    false,
                    true,
                    MenuAction::OpenTask(task.id),
                ));
                items.push((
                    "Pin to calendar".to_string(),
                    "P".to_string(),
                    false,
                    true,
                    MenuAction::PinTask(task.id, date_key.clone()),
                ));
            }
        }
        ContextTarget::Stack { task_id } => {
            if let Some(task) = app.ws.task(*task_id).cloned() {
                let task_date = task.planned_for.clone().unwrap_or_else(|| today.clone());
                let completed = if task.is_habit {
                    is_task_completed_on(&task, &task_date)
                } else {
                    task.completed_at.is_some()
                };
                items.push((
                    "Pin to calendar".to_string(),
                    "P".to_string(),
                    false,
                    !completed,
                    MenuAction::PinTask(task.id, task.planned_for.clone().unwrap_or_else(|| app.ui.current_date.clone())),
                ));
                items.push((
                    "Start focus".to_string(),
                    "F".to_string(),
                    false,
                    !completed,
                    MenuAction::StartFocusTask(task.id),
                ));
                items.push((
                    if completed { "Reopen task" } else { "Mark done" }.to_string(),
                    "Enter".to_string(),
                    false,
                    true,
                    MenuAction::ToggleTask(task.id, task_date),
                ));
                items.push((
                    "Open task".to_string(),
                    String::new(),
                    false,
                    true,
                    MenuAction::OpenTask(task.id),
                ));
                items.push((
                    "Remove from Stack".to_string(),
                    "⌫".to_string(),
                    true,
                    true,
                    MenuAction::RemoveStack(task.id),
                ));
            }
        }
    }
    if items.is_empty() {
        app.ui.menu = None;
        return;
    }
    let screen = ctx.screen_rect();
    let height = items.len() as f32 * 28.0 + 16.0;
    let pos = pos2(
        menu.pos.x.min(screen.right() - 228.0).max(8.0),
        menu.pos.y.min(screen.bottom() - height - 8.0).max(8.0),
    );
    let mut chosen: Option<MenuAction> = None;
    let area = Area::new(Id::new("context-menu"))
        .fixed_pos(pos)
        .order(Order::Foreground)
        .show(ctx, |ui| {
            Frame::new()
                .fill(t.overlay)
                .stroke(Stroke::new(1.0, t.border_strong))
                .corner_radius(12)
                .inner_margin(6)
                .show(ui, |ui| {
                    ui.set_width(210.0);
                    for (label, shortcut, destructive, enabled, action) in &items {
                        if menu_item_full(ui, t, None, label, shortcut, *destructive, false, *enabled) {
                            chosen = Some(action.clone());
                        }
                    }
                });
        });
    if let Some(action) = chosen {
        app.ui.menu = None;
        apply_menu_action(app, action);
    } else if ctx.input(|i| {
        i.pointer.primary_clicked()
            && i.pointer
                .interact_pos()
                .is_some_and(|pointer| !area.response.rect.contains(pointer))
    }) {
        app.ui.menu = None;
    }
}

fn apply_menu_action(app: &mut SfApp, action: MenuAction) {
    match action {
        MenuAction::NewBlock(date, minutes, all_day) => app.calendar_create_block_at(&date, minutes, all_day),
        MenuAction::NewTaskWithDeadline(date) => app.calendar_create_task_with_deadline(&date),
        MenuAction::NewRitual(kind, date, minutes) => app.calendar_create_ritual(kind, &date, minutes),
        MenuAction::Paste(date, minutes, all_day) => app.calendar_paste_at(&date, minutes, all_day),
        MenuAction::EditBlock(id, date) => app.ui.select_block(id, date),
        MenuAction::DuplicateNextDay(id, date) => {
            if let Some(block) = app.ws.block(id).cloned() {
                app.calendar_duplicate_next_day(&block, &date);
            }
        }
        MenuAction::CopyBlock(id) => {
            if let Some(block) = app.ws.block(id).cloned() {
                app.calendar_copy_selected(&block);
            }
        }
        MenuAction::DuplicateHere(id, date) => {
            if let Some(block) = app.ws.block(id).cloned() {
                app.calendar_duplicate_here(&block, &date);
            }
        }
        MenuAction::Unpin(id, date) => {
            if let Some(block) = app.ws.block(id).cloned() {
                app.calendar_unpin(&block, &date);
            }
        }
        MenuAction::DeleteBlock(id, date) => {
            if let Some(block) = app.ws.block(id).cloned() {
                app.calendar_request_delete(&block, &date);
            }
        }
        MenuAction::ToggleTask(id, date) => {
            if let Some(task) = app.ws.task(id).cloned() {
                app.calendar_toggle_task_complete(&task, &date);
            }
        }
        MenuAction::OpenTask(id) => {
            app.ui.selected_task_id = Some(id);
            app.ui.route = crate::state::Route::Tasks;
        }
        MenuAction::PinTask(id, date) => {
            if let Some(task) = app.ws.task(id).cloned() {
                app.calendar_pin_task(&task, &date);
            }
        }
        MenuAction::StartFocusTask(id) => {
            let title = app.ws.task(id).map(|task| task.title.clone()).unwrap_or_default();
            app.ui.toast(format!("Focus sessions for {title} land in a later Rust slice."));
        }
        MenuAction::RemoveStack(id) => app.ws.remove_task_from_stack(id),
    }
}

pub(crate) fn render_scope_dialog(app: &mut SfApp, ctx: &Context, t: &Theme) {
    let Some(prompt) = app.ui.scope_prompt.clone() else {
        return;
    };
    let title = prompt.mode.title();
    let verb = prompt.mode.verb();
    let mut chosen: Option<RecurrenceScope> = None;
    let mut cancel = false;
    let modal = Modal::new(Id::new("recurrence-scope")).frame(modal_frame(t)).show(ctx, |ui| {
        ui.set_width(360.0);
        ui.label(rt(title, 18.0, W::S, t.fg));
        ui.label(rt(
            format!("“{}” repeats. {verb} which instances?", prompt.block.title),
            11.0,
            W::R,
            t.muted,
        ));
        ui.add_space(6.0);
        if button(
            ui,
            t,
            None,
            &format!("This occurrence   {}", prompt.occurrence_date),
            Look::Outline,
            vec2(360.0, 36.0),
            true,
        )
        .clicked()
        {
            chosen = Some(RecurrenceScope::Occurrence);
        }
        if button(ui, t, None, "This & following", Look::Outline, vec2(360.0, 36.0), true).clicked() {
            chosen = Some(RecurrenceScope::Following);
        }
        if button(ui, t, None, "All instances", Look::Outline, vec2(360.0, 36.0), true).clicked() {
            chosen = Some(RecurrenceScope::Series);
        }
        ui.add_space(4.0);
        if button(ui, t, None, "Cancel", Look::Outline, vec2(100.0, 32.0), true).clicked() {
            cancel = true;
        }
    });
    if modal.should_close() {
        cancel = true;
    }
    if let Some(scope) = chosen {
        app.ui.scope_prompt = None;
        app.ui.block_synced = None;
        app.ui.block_time_synced = None;
        app.execute_pending(&prompt.block, &prompt.occurrence_date, &prompt.pending, scope);
    } else if cancel {
        app.ui.scope_prompt = None;
        app.ui.block_synced = None;
        app.ui.block_time_synced = None;
    }
}

impl SfApp {
    pub fn request_scope_or_run(
        &mut self,
        mode: ScopeMode,
        block: &Block,
        occurrence_date: &DateKey,
        pending: PendingScope,
    ) {
        if sf_core::has_recurrence(block) {
            self.ui.scope_prompt = Some(ScopePrompt {
                mode,
                block: block.clone(),
                occurrence_date: occurrence_date.clone(),
                pending,
            });
            return;
        }
        self.execute_pending(block, occurrence_date, &pending, RecurrenceScope::Occurrence);
    }

    pub fn execute_pending(
        &mut self,
        block: &Block,
        occurrence_date: &DateKey,
        pending: &PendingScope,
        scope: RecurrenceScope,
    ) {
        match pending {
            PendingScope::Edit(changes) => {
                let mutation = self
                    .ws
                    .edit_block(block, occurrence_date, changes, scope, "Edited block");
                let updated = mutation
                    .save
                    .iter()
                    .find(|item| item.id != block.id)
                    .or_else(|| mutation.save.first())
                    .cloned();
                if let Some(updated) = updated {
                    if updated.id != block.id {
                        self.ui.select_block(updated.id, occurrence_date.clone());
                    } else {
                        self.ui.select_block(block.id, occurrence_date.clone());
                    }
                }
            }
            PendingScope::Delete => {
                let description = if !sf_core::has_recurrence(block) || scope == RecurrenceScope::Series {
                    "Deleted block."
                } else if scope == RecurrenceScope::Occurrence {
                    "Removed this occurrence."
                } else {
                    "Removed this & following."
                };
                self.ui.clear_selection();
                self.ws.delete_block(block, occurrence_date, scope, description);
            }
            PendingScope::Move { target, contained } => {
                self.calendar_execute_move(block, occurrence_date, target, scope, *contained);
            }
            PendingScope::AllDayMove { target_date } => {
                let mutation = apply_block_all_day_move(block, occurrence_date, target_date, scope);
                if mutation.save.is_empty() && mutation.delete.is_empty() {
                    return;
                }
                let moved = mutation
                    .save
                    .iter()
                    .find(|item| item.id != block.id)
                    .or_else(|| mutation.save.first())
                    .cloned();
                self.ws.apply_block_mutation(&mutation, "Moved block to all-day");
                if let Some(moved) = moved {
                    self.ui.select_block(moved.id, target_date.clone());
                }
            }
            PendingScope::ConvertAllDay { to_all_day } => {
                let mutation = self
                    .ws
                    .convert_block_all_day(block, occurrence_date, *to_all_day, scope);
                let updated = mutation
                    .save
                    .iter()
                    .find(|item| item.id != block.id)
                    .or_else(|| mutation.save.first())
                    .cloned();
                if let Some(updated) = updated {
                    if updated.id != block.id {
                        self.ui.select_block(updated.id, occurrence_date.clone());
                    } else {
                        self.ui.select_block(block.id, occurrence_date.clone());
                    }
                }
            }
            PendingScope::FromAllDay {
                target_date,
                start_minutes,
                duration_minutes,
            } => {
                let start = start_minutes.clamp(0.0, 1425.0).round();
                let end = (start + duration_minutes.max(15.0).round()).min(1440.0);
                let changes = BlockChanges {
                    is_all_day: Some(false),
                    start_time: Some(timestamp_for(target_date, start)),
                    end_time: Some(timestamp_for(target_date, end)),
                    ..Default::default()
                };
                let mutation = self
                    .ws
                    .edit_block(block, occurrence_date, &changes, scope, "Moved block to calendar");
                let moved = mutation
                    .save
                    .iter()
                    .find(|item| item.id != block.id)
                    .or_else(|| mutation.save.first())
                    .cloned();
                if let Some(moved) = moved {
                    self.ui.select_block(moved.id, target_date.clone());
                }
            }
        }
    }

    pub fn calendar_execute_move(
        &mut self,
        block: &Block,
        occurrence_date: &DateKey,
        target: &BlockMoveTarget,
        scope: RecurrenceScope,
        contained: bool,
    ) {
        let mut mutations: Vec<BlockMutation> = Vec::new();
        if block.block_type == BlockType::Protected && contained {
            mutations.push(apply_contained_block_moves(
                &self.ws.blocks,
                block,
                occurrence_date,
                target,
                scope,
            ));
        }
        let moved = apply_block_move(block, occurrence_date, target, scope);
        let moved_block = moved
            .save
            .iter()
            .find(|item| item.id != block.id)
            .or_else(|| moved.save.first())
            .cloned();
        mutations.push(moved);
        let merged = merge_block_mutations(&mutations);
        if merged.save.is_empty() && merged.delete.is_empty() {
            return;
        }
        self.ws.apply_block_mutation(&merged, "Moved block");
        if let Some(moved) = moved_block {
            self.ui.select_block(moved.id, target.date_key.clone());
        }
    }

    pub fn calendar_create_block_at(&mut self, date_key: &DateKey, start_minutes: f64, all_day: bool) {
        let start = start_minutes.clamp(0.0, 1425.0);
        let end = (start + 60.0).min(1440.0);
        let block = create_block(CreateBlockInput {
            title: "New block".to_string(),
            date_key: date_key.clone(),
            start_minutes: if all_day { 0.0 } else { start },
            end_minutes: if all_day { 1440.0 } else { end },
            goal_id: self.ui.selected_goal_id,
            is_all_day: all_day,
            ..Default::default()
        });
        let created = self.ws.create_block(block);
        self.ui.select_block(created.id, date_key.clone());
    }

    pub fn calendar_create_ritual(&mut self, kind: Ritual, date_key: &DateKey, start_minutes: f64) {
        let block = self.ws.create_ritual(kind, date_key, start_minutes);
        self.ui.select_block(block.id, date_key.clone());
    }

    pub fn calendar_create_task_with_deadline(&mut self, date_key: &DateKey) {
        let task = self
            .ws
            .create_task_with_deadline(date_key, self.ui.selected_goal_id);
        self.ui.selected_task_id = Some(task.id);
        self.ui.route = crate::state::Route::Tasks;
    }

    pub fn calendar_copy_selected(&mut self, block: &Block) {
        self.ui.block_clipboard = Some(block.clone());
        self.ui.toast(format!("Copied “{}”", block.title));
    }

    pub fn calendar_paste_at(&mut self, date_key: &DateKey, start_minutes: f64, all_day: bool) {
        let Some(source) = self.ui.block_clipboard.clone() else {
            return;
        };
        if all_day && !source.is_all_day {
            let copy = block_to_all_day(&paste_block_at(&source, date_key, 0.0, None), date_key);
            self.ws.apply_block_mutation(
                &BlockMutation {
                    save: vec![copy.clone()],
                    delete: Vec::new(),
                },
                "Pasted block",
            );
            self.ui.select_block(copy.id, date_key.clone());
            return;
        }
        let pasted = self.ws.paste_block(&source, date_key, start_minutes);
        self.ui.select_block(pasted.id, date_key.clone());
    }

    pub fn calendar_paste_at_hovered(&mut self) {
        let (date_key, minutes) = self
            .ui
            .hovered_slot
            .clone()
            .unwrap_or_else(|| (self.ui.current_date.clone(), 9.0 * 60.0));
        self.calendar_paste_at(&date_key, minutes, false);
    }

    pub fn calendar_duplicate_next_day(&mut self, block: &Block, occurrence_date: &DateKey) {
        let copy = self.ws.duplicate_block_to_next_day(block, occurrence_date);
        self.ui.select_block(copy.id, add_days(occurrence_date, 1));
    }

    pub fn calendar_duplicate_here(&mut self, block: &Block, occurrence_date: &DateKey) {
        let occurrence = expand_block(block, occurrence_date, occurrence_date)
            .into_iter()
            .find(|item| item.block.id == block.id);
        let target = BlockMoveTarget {
            date_key: occurrence_date.clone(),
            start_minutes: occurrence.as_ref().map(|item| item.start_minutes).unwrap_or(0.0),
            end_minutes: occurrence.as_ref().map(|item| item.end_minutes).unwrap_or(60.0),
        };
        let copy = self.ws.duplicate_block_at(block, &target);
        self.ui.select_block(copy.id, occurrence_date.clone());
    }

    pub fn calendar_pin_task(&mut self, task: &Task, date_key: &DateKey) {
        let block = self.ws.pin_task(task, date_key, None);
        self.ui.select_block(block.id, date_key.clone());
    }

    pub fn calendar_unpin(&mut self, block: &Block, occurrence_date: &DateKey) {
        self.ui.clear_selection();
        self.ws.unpin_block(block, occurrence_date);
    }

    pub fn calendar_remove_from_stack(&mut self, task_id: TaskId) {
        self.ws.remove_task_from_stack(task_id);
    }

    pub fn calendar_toggle_block_complete(&mut self, block: &Block, occurrence_date: &DateKey) {
        let task = block.task_id.and_then(|task_id| self.ws.task(task_id).cloned());
        let updated = self.ws.toggle_block_complete(block, occurrence_date, task.as_ref());
        if updated.id != block.id {
            self.ui.select_block(updated.id, occurrence_date.clone());
        }
    }

    pub fn calendar_toggle_task_complete(&mut self, task: &Task, date_key: &DateKey) {
        if !can_complete_task(task) {
            return;
        }
        let completed = if task.is_habit {
            !is_task_completed_on(task, date_key)
        } else {
            task.completed_at.is_none()
        };
        self.ws.toggle_task_complete(task, completed, date_key);
    }

    pub fn calendar_request_delete(&mut self, block: &Block, occurrence_date: &DateKey) {
        self.request_scope_or_run(
            ScopeMode::Delete,
            block,
            occurrence_date,
            PendingScope::Delete,
        );
    }

    pub fn calendar_queue_block_edit(&mut self, block: &Block, occurrence_date: &DateKey, changes: BlockChanges) {
        self.request_scope_or_run(
            ScopeMode::Edit,
            block,
            occurrence_date,
            PendingScope::Edit(changes),
        );
    }

    pub fn calendar_commit_all_day(
        &mut self,
        block: &Block,
        occurrence_date: &DateKey,
        target_date: &DateKey,
        options: crate::grid::DragCommit,
    ) {
        if let Some(target_task) = options.subtask_target_task_id {
            self.ws.add_block_as_subtask(block, occurrence_date, target_task);
            return;
        }
        if options.duplicate {
            let copy = block_to_all_day(&paste_block_at(block, target_date, 0.0, None), target_date);
            self.ws.apply_block_mutation(
                &BlockMutation {
                    save: vec![copy.clone()],
                    delete: Vec::new(),
                },
                "Duplicated block",
            );
            self.ui.select_block(copy.id, target_date.clone());
            return;
        }
        self.request_scope_or_run(
            ScopeMode::AllDay,
            block,
            occurrence_date,
            PendingScope::AllDayMove {
                target_date: target_date.clone(),
            },
        );
    }

    pub fn calendar_commit_from_all_day(
        &mut self,
        block: &Block,
        occurrence_date: &DateKey,
        target_date: &DateKey,
        start_minutes: f64,
        duration_minutes: f64,
        options: crate::grid::DragCommit,
    ) {
        if let Some(target_task) = options.subtask_target_task_id {
            self.ws.add_block_as_subtask(block, occurrence_date, target_task);
            return;
        }
        if options.duplicate {
            let copy = sf_core::block_from_all_day(
                &paste_block_at(block, target_date, start_minutes, None),
                target_date,
                start_minutes,
                duration_minutes,
            );
            self.ws.apply_block_mutation(
                &BlockMutation {
                    save: vec![copy.clone()],
                    delete: Vec::new(),
                },
                "Duplicated block",
            );
            self.ui.select_block(copy.id, target_date.clone());
            return;
        }
        self.request_scope_or_run(
            ScopeMode::AllDay,
            block,
            occurrence_date,
            PendingScope::FromAllDay {
                target_date: target_date.clone(),
                start_minutes,
                duration_minutes,
            },
        );
    }
}

pub fn handle_calendar_command_shortcuts(app: &mut SfApp, ctx: &Context, keys: &[Key], modifiers: Modifiers) {
    if modifiers.shift {
        return;
    }
    for key in keys {
        match key {
            Key::C => {
                if let Some(block) = app.ui.selected_block_id.and_then(|id| app.ws.block(id).cloned()) {
                    app.calendar_copy_selected(&block);
                }
            }
            Key::V => {
                if app.ui.block_clipboard.is_some() {
                    app.calendar_paste_at_hovered();
                }
            }
            Key::D => {
                if let Some(block) = app.ui.selected_block_id.and_then(|id| app.ws.block(id).cloned()) {
                    let occurrence_date = app
                        .ui
                        .selected_occurrence_date
                        .clone()
                        .unwrap_or_else(|| date_key_of_timestamp(&block.start_time));
                    app.calendar_duplicate_next_day(&block, &occurrence_date);
                }
            }
            _ => {}
        }
    }
    let _ = ctx;
}

pub fn handle_calendar_shortcuts(app: &mut SfApp, ctx: &Context, keys: &[Key]) {
    let _ = ctx;
    let today = app.ws.today.clone();
    for key in keys {
        let hovered_task = app
            .ui
            .hovered_stack_task_id
            .and_then(|id| app.ws.task(id).cloned());
        if let Some(task) = hovered_task {
            let task_date = task.planned_for.clone().unwrap_or_else(|| today.clone());
            let completed = if task.is_habit {
                is_task_completed_on(&task, &task_date)
            } else {
                task.completed_at.is_some()
            };
            match key {
                Key::P if !completed => {
                    app.calendar_pin_task(&task, &task.planned_for.clone().unwrap_or_else(|| app.ui.current_date.clone()));
                    continue;
                }
                Key::F if !completed => {
                    app.ui.toast("Focus sessions land in a later Rust slice.");
                    continue;
                }
                Key::Enter => {
                    app.calendar_toggle_task_complete(&task, &task_date);
                    continue;
                }
                Key::Backspace | Key::Delete => {
                    app.calendar_remove_from_stack(task.id);
                    continue;
                }
                _ => {}
            }
        }
        let hovered_block = app
            .ui
            .hovered_block
            .clone()
            .and_then(|(id, date)| app.ws.block(id).cloned().map(|block| (block, date)));
        if let Some((block, date)) = &hovered_block {
            if *key == Key::U && is_task_block(block) {
                app.calendar_unpin(block, date);
                continue;
            }
        }
        let selected = app
            .ui
            .selected_block_id
            .and_then(|id| app.ws.block(id).cloned());
        if let Some(block) = selected {
            let occurrence_date = app
                .ui
                .selected_occurrence_date
                .clone()
                .unwrap_or_else(|| date_key_of_timestamp(&block.start_time));
            match key {
                Key::Enter => {
                    app.calendar_toggle_block_complete(&block, &occurrence_date);
                    continue;
                }
                Key::Backspace | Key::Delete => {
                    if is_task_block(&block) {
                        app.calendar_unpin(&block, &occurrence_date);
                    } else {
                        app.calendar_request_delete(&block, &occurrence_date);
                    }
                    continue;
                }
                Key::U if is_task_block(&block) => {
                    app.calendar_unpin(&block, &occurrence_date);
                    continue;
                }
                _ => {}
            }
        }
    }
}

