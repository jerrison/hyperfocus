mod common;

use common::*;
use eframe::egui::{Key, Pos2};
use egui_kittest::kittest::Queryable;
use egui_kittest::Harness;
use sf_ui::SfApp;
use sf_core::{BlockType, Ritual};
use sf_ui::state::{Route, ScopeMode};
use sf_ui::widgets::CalendarViewKind;

#[test]
fn view_switching_and_navigation() {
    let mut h = harness_for(default_app());
    assert_eq!(h.state().ui.view, CalendarViewKind::Week);
    assert_eq!(h.state().ui.current_date.as_str(), "2026-12-29");

    click(&mut h, "Day");
    assert_eq!(h.state().ui.view, CalendarViewKind::Day);
    assert!(h.query_by_label("Previous day").is_some());

    click(&mut h, "Month");
    assert_eq!(h.state().ui.view, CalendarViewKind::Month);
    assert!(h.query_by_label("Previous month").is_some());
    assert!(h.query_by_label("Next month").is_some());

    click(&mut h, "Next month");
    assert_eq!(h.state().ui.current_date.as_str(), "2027-01-29");
    click(&mut h, "Next month");
    click(&mut h, "Today");
    assert_eq!(h.state().ui.current_date.as_str(), "2026-12-29");

    click(&mut h, "Week");
    assert_eq!(h.state().ui.view, CalendarViewKind::Week);
    click(&mut h, "Next week");
    assert_eq!(h.state().ui.current_date.as_str(), "2027-01-05");
    click(&mut h, "Previous week");
    assert_eq!(h.state().ui.current_date.as_str(), "2026-12-29");
    assert!(h.query_by_role_and_label(egui::accesskit::Role::Button, "Today").is_none());

    // Month cell click jumps to that day in Day view.
    click(&mut h, "Month");
    click(&mut h, "Next month");
    h.get_by_label_contains("2027-01-07,").click();
    h.run();
    assert_eq!(h.state().ui.view, CalendarViewKind::Day);
    assert_eq!(h.state().ui.current_date.as_str(), "2027-01-07");
}

#[test]
fn select_block_and_edit_recurring_scope() {
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    assert!(h.query_by_label("Block detail").is_none());

    click(&mut h, "Deep work, 09:00 - 11:00");
    assert!(h.state().ui.selected_block_id.is_some());
    assert!(h.query_by_label("Block detail").is_some());
    assert!(h.query_by_label("Block title").is_some());

    focus_and_replace(&mut h, "Block title", "Focus block");
    press(&mut h, Key::Enter);
    assert!(h.state().ui.scope_prompt.is_some());
    let prompt = h.state().ui.scope_prompt.clone().unwrap();
    assert_eq!(prompt.mode, ScopeMode::Edit);

    // Cancel keeps the original title.
    click(&mut h, "Cancel");
    assert!(h.state().ui.scope_prompt.is_none());
    let original = h
        .state()
        .ws
        .blocks
        .iter()
        .find(|b| b.title == "Deep work")
        .cloned()
        .expect("deep work block");
    assert_eq!(original.title, "Deep work");

    // Edit this occurrence.
    focus_and_replace(&mut h, "Block title", "Focus block");
    press(&mut h, Key::Enter);
    assert!(h.state().ui.scope_prompt.is_some());
    h.get_by_label_contains("This occurrence").click();
    h.run();
    assert!(h.state().ui.scope_prompt.is_none());
    let has_new = h.state().ws.blocks.iter().any(|b| b.title == "Focus block");
    assert!(has_new, "expected a block titled Focus block");
    let still_has_deep = h.state().ws.blocks.iter().any(|b| b.title == "Deep work");
    assert!(still_has_deep, "other occurrences should remain Deep work");

    // Undo reverts the edit; redo re-applies it.
    press_cmd(&mut h, Key::Z);
    assert!(!h.state().ws.blocks.iter().any(|b| b.title == "Focus block"));
    press_cmd_shift(&mut h, Key::Z);
    assert!(h.state().ws.blocks.iter().any(|b| b.title == "Focus block"));
}

#[test]
fn block_detail_type_goal_times_notes_all_day_completed_delete() {
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    click(&mut h, "Draft the season plan, 14:00 - 15:00");
    let block_id = h.state().ui.selected_block_id.unwrap();
    assert!(h.state().ws.block(block_id).unwrap().is_completed);

    // Reopen via Completed toggle.
    h.get_by_label("Completed").click();
    h.run();
    assert!(!h.state().ws.block(block_id).unwrap().is_completed);

    // Complete via the block button.
    click(&mut h, "Complete Draft the season plan");
    assert!(h.state().ws.block(block_id).unwrap().is_completed);

    // Edit notes.
    focus_and_replace(&mut h, "Block notes", "Ship the slice");
    // Click elsewhere to lose focus and commit.
    h.get_by_label("Block title").focus();
    h.run();
    assert_eq!(h.state().ws.block(block_id).unwrap().notes, "Ship the slice");

    // Change type to Event.
    click(&mut h, "Event");
    assert_eq!(h.state().ws.block(block_id).unwrap().block_type, BlockType::Event);

    // Change times.
    focus_and_replace(&mut h, "Start time", "15:00");
    press(&mut h, Key::Enter);
    assert_eq!(
        sf_core::timestamp_minutes_of_day(&h.state().ws.block(block_id).unwrap().start_time),
        15.0 * 60.0
    );
    focus_and_replace(&mut h, "End time", "16:30");
    press(&mut h, Key::Enter);
    assert_eq!(
        sf_core::timestamp_minutes_of_day(&h.state().ws.block(block_id).unwrap().end_time),
        16.5 * 60.0
    );

    // All-day toggle.
    h.get_by_label("All-day").click();
    h.run();
    assert!(h.state().ws.block(block_id).unwrap().is_all_day);
    h.get_by_label("All-day").click();
    h.run();
    assert!(!h.state().ws.block(block_id).unwrap().is_all_day);

    // Delete block.
    click(&mut h, "Delete block");
    assert!(h.state().ws.block(block_id).is_none());
    assert!(h.state().ui.selected_block_id.is_none());
}

#[test]
fn context_menu_slot_creates_blocks_rituals_and_deadline_task() {
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    let date_key = h.state().ui.current_date.clone();
    let rect = *h.state().ui.hit_columns.get(&date_key).expect("day column");
    let pos_at = |hour: f32| Pos2::new(rect.center().x, rect.top() + hour * 72.0 + 5.0);
    right_click_at(&mut h, pos_at(15.5));
    assert!(h.state().ui.menu.is_some());
    click(&mut h, "New block");
    assert!(h.state().ui.menu.is_none());
    let created = h.state().ws.blocks.iter().find(|b| b.title == "New block").cloned().expect("new block");
    assert_eq!(created.block_type, BlockType::Task);
    assert_eq!(h.state().ui.selected_block_id, Some(created.id));
    let _ = date_key;
    press_cmd(&mut h, Key::Z);
    assert!(!h.state().ws.blocks.iter().any(|b| b.title == "New block"));

    // New all-day block via right click on the all-day row.
    let all_day_rect = *h.state().ui.hit_all_day.get(&date_key).expect("all-day rect");
    right_click_at(&mut h, all_day_rect.center());
    click(&mut h, "New all-day block");
    let all_day = h
        .state()
        .ws
        .blocks
        .iter()
        .find(|b| b.title == "New block" && b.is_all_day)
        .cloned()
        .expect("new all-day block");
    assert!(all_day.is_all_day);
    press_cmd(&mut h, Key::Z);
    assert!(!h.state().ws.blocks.iter().any(|b| b.title == "New block"));

    // New task with deadline routes to Tasks and selects the task.
    right_click_at(&mut h, pos_at(15.5));
    click(&mut h, "New task with deadline");
    assert_eq!(h.state().ui.route, Route::Tasks);
    let task_id = h.state().ui.selected_task_id.expect("new task selected");
    let task = h.state().ws.task(task_id).unwrap();
    assert_eq!(task.deadline.as_ref().map(|d| d.as_str()), Some("2026-12-29"));

    // Back to calendar: New daily sync ritual.
    click(&mut h, "Day");
    right_click_at(&mut h, pos_at(15.5));
    click(&mut h, "New daily sync");
    let ritual = h
        .state()
        .ws
        .blocks
        .iter()
        .find(|b| b.block_type == BlockType::Ritual && b.ritual == Some(Ritual::DailySync))
        .cloned()
        .expect("daily sync");
    assert_eq!(h.state().ui.selected_block_id, Some(ritual.id));
    assert!(h.query_by_label("Start daily sync").is_some());
    press_cmd(&mut h, Key::Z);

    // New weekly sync.
    right_click_at(&mut h, pos_at(15.5));
    click(&mut h, "New weekly sync");
    assert!(h
        .state()
        .ws
        .blocks
        .iter()
        .any(|b| b.block_type == BlockType::Ritual && b.ritual == Some(Ritual::WeeklySync)));
}

#[test]
fn delete_recurring_scope_dialog_scopes() {
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    let deep = h.state().ws.blocks.iter().find(|b| b.title == "Deep work").cloned().unwrap();
    let date = sf_core::DateKey::new("2026-12-29").unwrap();
    let next_day = sf_core::DateKey::new("2026-12-30").unwrap();

    click(&mut h, "Deep work, 09:00 - 11:00");
    press(&mut h, Key::Backspace);
    assert!(h.state().ui.scope_prompt.is_some());
    assert_eq!(h.state().ui.scope_prompt.as_ref().unwrap().mode, ScopeMode::Delete);
    assert!(h.query_by_label("Delete repeating block").is_some());
    click(&mut h, "Cancel");
    assert!(h.state().ui.scope_prompt.is_none());
    assert!(!sf_core::expand_block(&deep, &date, &date).is_empty());

    // This occurrence only.
    click(&mut h, "Deep work, 09:00 - 11:00");
    press(&mut h, Key::Backspace);
    h.get_by_label_contains("This occurrence").click();
    h.run();
    let current = h.state().ws.block(deep.id).cloned().unwrap();
    assert!(sf_core::expand_block(&current, &date, &date).is_empty());
    assert!(!sf_core::expand_block(&current, &next_day, &next_day).is_empty());
    press_cmd(&mut h, Key::Z);
    let restored = h.state().ws.block(deep.id).cloned().unwrap();
    assert!(!sf_core::expand_block(&restored, &date, &date).is_empty());

    // This & following.
    click(&mut h, "Deep work, 09:00 - 11:00");
    press(&mut h, Key::Backspace);
    click(&mut h, "This & following");
    let updated = h.state().ws.blocks.iter().find(|b| b.title == "Deep work").cloned().unwrap();
    let prev = sf_core::DateKey::new("2026-12-28").unwrap();
    let far = sf_core::DateKey::new("2027-01-08").unwrap();
    assert!(!sf_core::expand_block(&updated, &prev, &prev).is_empty());
    assert!(sf_core::expand_block(&updated, &date, &date).is_empty());
    assert!(sf_core::expand_block(&updated, &far, &far).is_empty());
    press_cmd(&mut h, Key::Z);

    // All instances.
    click(&mut h, "Deep work, 09:00 - 11:00");
    press(&mut h, Key::Backspace);
    click(&mut h, "All instances");
    assert!(!h.state().ws.blocks.iter().any(|b| b.title == "Deep work"));
    press_cmd(&mut h, Key::Z);
    assert!(h.state().ws.blocks.iter().any(|b| b.title == "Deep work"));
}

#[test]
fn copy_paste_duplicate_and_shortcuts() {
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    let before = h.state().ws.blocks.len();
    click(&mut h, "Draft the season plan, 14:00 - 15:00");
    press_cmd(&mut h, Key::C);
    assert!(h.state().ui.block_clipboard.is_some());
    // Paste without a hovered slot goes to the current date at 9:00.
    h.input_mut().events.push(egui::Event::PointerMoved(Pos2::new(5.0, 5.0)));
    h.step();
    press_cmd(&mut h, Key::V);
    assert_eq!(h.state().ws.blocks.len(), before + 1);
    let pasted = h.state().ws.blocks.iter().find(|b| b.title == "Draft the season plan" && !b.is_completed).cloned().expect("pasted block");
    assert_eq!(sf_core::date_key_of_timestamp(&pasted.start_time).as_str(), "2026-12-29");
    assert_eq!(sf_core::timestamp_minutes_of_day(&pasted.start_time), 9.0 * 60.0);

    // Duplicate to next day with Cmd+D.
    let count = h.state().ws.blocks.len();
    press_cmd(&mut h, Key::D);
    assert_eq!(h.state().ws.blocks.len(), count + 1);
    let dup = h.state().ws.block(h.state().ui.selected_block_id.unwrap()).cloned().unwrap();
    assert_eq!(sf_core::date_key_of_timestamp(&dup.start_time).as_str(), "2026-12-30");

    // Undo and redo.
    press_cmd(&mut h, Key::Z);
    assert_eq!(h.state().ws.blocks.len(), count);
    press_cmd_shift(&mut h, Key::Z);
    assert_eq!(h.state().ws.blocks.len(), count + 1);
    press_cmd(&mut h, Key::Z);
    press_cmd(&mut h, Key::Z);
    assert_eq!(h.state().ws.blocks.len(), before);
}

#[test]
fn double_click_creates_block_and_drag_moves_resizes() {
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    let date_key = h.state().ui.current_date.clone();
    let rect = *h.state().ui.hit_columns.get(&date_key).unwrap();
    let pos = Pos2::new(rect.center().x, rect.top() + 15.5 * 72.0 + 5.0);
    // Move, click, click quickly.
    h.input_mut().events.push(egui::Event::PointerMoved(pos));
    h.step();
    for _ in 0..2 {
        h.input_mut().events.push(egui::Event::PointerButton {
            pos,
            button: egui::PointerButton::Primary,
            pressed: true,
            modifiers: eframe::egui::Modifiers::NONE,
        });
        h.input_mut().events.push(egui::Event::PointerButton {
            pos,
            button: egui::PointerButton::Primary,
            pressed: false,
            modifiers: eframe::egui::Modifiers::NONE,
        });
        h.step();
    }
    h.run();
    let created = h.state().ws.blocks.iter().find(|b| b.title == "New block").cloned().expect("double-click created block");
    let start = sf_core::timestamp_minutes_of_day(&created.start_time);
    assert!(start >= 15.0 * 60.0 && start <= 16.0 * 60.0, "start was {start}");
    assert_eq!(h.state().ui.selected_block_id, Some(created.id));

    // Drag Draft the season plan (non-recurring) down by half an hour.
    let draft = h.state().ws.blocks.iter().find(|b| b.title == "Draft the season plan").cloned().unwrap();
    let block_rect = h.state().ui.hit_blocks.iter().find(|(id, _, _)| *id == draft.id).map(|(_, _, r)| *r).unwrap();
    let from = block_rect.center();
    let to = Pos2::new(from.x, from.y + 46.0);
    h.input_mut().events.push(egui::Event::PointerMoved(from));
    h.step();
    h.input_mut().events.push(egui::Event::PointerButton {
        pos: from,
        button: egui::PointerButton::Primary,
        pressed: true,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.step();
    h.input_mut().events.push(egui::Event::PointerMoved(Pos2::new(from.x, from.y + 10.0)));
    h.step();
    h.input_mut().events.push(egui::Event::PointerMoved(to));
    h.step();
    h.input_mut().events.push(egui::Event::PointerButton {
        pos: to,
        button: egui::PointerButton::Primary,
        pressed: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.step();
    h.run();
    let moved = h.state().ws.block(draft.id).cloned().unwrap();
    assert_eq!(sf_core::timestamp_minutes_of_day(&moved.start_time), 14.5 * 60.0);
    assert_eq!(sf_core::timestamp_minutes_of_day(&moved.end_time), 15.5 * 60.0);

    // Resize end handle by +30 minutes.
    let block_rect = h.state().ui.hit_blocks.iter().find(|(id, _, _)| *id == draft.id).map(|(_, _, r)| *r).unwrap();
    let handle = Pos2::new(block_rect.center().x, block_rect.bottom() - 3.0);
    let end_to = Pos2::new(handle.x, handle.y + 46.0);
    h.input_mut().events.push(egui::Event::PointerMoved(handle));
    h.step();
    h.input_mut().events.push(egui::Event::PointerButton {
        pos: handle,
        button: egui::PointerButton::Primary,
        pressed: true,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.step();
    h.input_mut().events.push(egui::Event::PointerMoved(Pos2::new(handle.x, handle.y + 10.0)));
    h.step();
    h.input_mut().events.push(egui::Event::PointerMoved(end_to));
    h.step();
    h.input_mut().events.push(egui::Event::PointerButton {
        pos: end_to,
        button: egui::PointerButton::Primary,
        pressed: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.step();
    h.run();
    let resized = h.state().ws.block(draft.id).cloned().unwrap();
    assert_eq!(sf_core::timestamp_minutes_of_day(&resized.start_time), 14.5 * 60.0);
    assert_eq!(sf_core::timestamp_minutes_of_day(&resized.end_time), 16.0 * 60.0);
}

#[test]
fn all_day_and_stack_rows() {
    let mut h = harness_for(default_app());
    // Week view. Milestone chip toggles milestone completion.
    let milestone = h.state().ws.milestones.iter().find(|m| m.title == "Research milestone review").cloned().unwrap();
    click(&mut h, "Research milestone review");
    let updated = h.state().ws.milestones.iter().find(|m| m.id == milestone.id).unwrap();
    assert!(updated.completed_at.is_some());
    assert!(h.query_by_label("Research milestone review").is_none());
    h.state_mut().ws.toggle_milestone(milestone.id);
    h.run();
    assert!(h.state().ws.milestones.iter().find(|m| m.id == milestone.id).unwrap().completed_at.is_none());
    assert!(h.query_by_label("Research milestone review").is_some());

    // Deadline chip toggles the task.
    let paperwork = h.state().ws.tasks.iter().find(|t| t.title == "Submit PMT trial paperwork").cloned().unwrap();
    click(&mut h, "Submit PMT trial paperwork");
    assert!(h.state().ws.task(paperwork.id).unwrap().completed_at.is_some());
    click(&mut h, "Submit PMT trial paperwork");
    assert!(h.state().ws.task(paperwork.id).unwrap().completed_at.is_none());

    // Block chip selects the block.
    click(&mut h, "Winter break");
    let winter = h.state().ws.blocks.iter().find(|b| b.title == "Winter break").cloned().unwrap();
    assert_eq!(h.state().ui.selected_block_id, Some(winter.id));

    // Collapse and expand all-day row.
    click(&mut h, "Collapse all-day row");
    assert!(h.state().ui.all_day_collapsed);
    assert!(h.query_by_label("Winter break").is_none());
    click(&mut h, "Expand all-day row");
    assert!(!h.state().ui.all_day_collapsed);
    assert!(h.query_by_label("Winter break").is_some());

    // Collapse and expand stack row.
    click(&mut h, "Collapse Stack row");
    assert!(h.state().ui.stack_row_collapsed);
    assert!(h.query_by_label("Morning run — Stack").is_none());
    click(&mut h, "Expand Stack row");
    assert!(h.query_by_label("Morning run — Stack").is_some());

    // Clicking a stack chip selects the task and routes to Tasks.
    click(&mut h, "Morning run — Stack");
    assert_eq!(h.state().ui.route, Route::Tasks);
    let morning = h.state().ws.tasks.iter().find(|t| t.title == "Morning run").cloned().unwrap();
    assert_eq!(h.state().ui.selected_task_id, Some(morning.id));
    assert!(h.query_by_label("Task detail").is_some());

    // Back to calendar week.
    click(&mut h, "Week");
    assert_eq!(h.state().ui.route, Route::Calendar);

    // Stack context menu: pin to calendar then remove from stack.
    let config = h.state().ws.tasks.iter().find(|t| t.title == "Configuring GitHub Copilot and Stripe tax settings").cloned().unwrap();
    let chip_rect = h.state().ui.hit_stack.iter().find(|(id, _)| *id == config.id).map(|(_, r)| *r).unwrap();
    right_click_at(&mut h, chip_rect.center());
    assert!(h.state().ui.menu.is_some());
    click(&mut h, "Pin to calendar");
    let pinned = h.state().ws.blocks.iter().find(|b| b.task_id == Some(config.id)).cloned().expect("pinned block");
    assert_eq!(h.state().ui.selected_block_id, Some(pinned.id));

    assert!(h.state().ui.hit_stack.iter().all(|(id, _)| *id != config.id));

    // Stack context menu: remove another task from the Stack.
    let date_night = h.state().ws.tasks.iter().find(|t| t.title == "Plan date night").cloned().unwrap();
    let chip_rect = h.state().ui.hit_stack.iter().find(|(id, _)| *id == date_night.id).map(|(_, r)| *r).unwrap();
    right_click_at(&mut h, chip_rect.center());
    click(&mut h, "Remove from Stack");
    assert!(h.state().ws.task(date_night.id).unwrap().planned_for.is_none());

    // Deadline context menu: mark done + open task.
    let deadline_rect = h.state().ui.hit_all_day.values().next().copied().unwrap();
    let _ = deadline_rect;
    // Right-click the paperwork deadline chip via its node bounds.
    let node = h.get_by_label("Submit PMT trial paperwork");
    let bounds = node.raw_bounds().unwrap();
    let pos = Pos2::new(((bounds.x0 + bounds.x1) / 2.0) as f32, ((bounds.y0 + bounds.y1) / 2.0) as f32);
    right_click_at(&mut h, pos);
    assert!(h.state().ui.menu.is_some());
    click(&mut h, "Mark task done");
    assert!(h.state().ws.task(paperwork.id).unwrap().completed_at.is_some());

    let node = h.get_by_label("Submit PMT trial paperwork");
    let bounds = node.raw_bounds().unwrap();
    let pos = Pos2::new(((bounds.x0 + bounds.x1) / 2.0) as f32, ((bounds.y0 + bounds.y1) / 2.0) as f32);
    right_click_at(&mut h, pos);
    click(&mut h, "Open task");
    assert_eq!(h.state().ui.route, Route::Tasks);
    assert_eq!(h.state().ui.selected_task_id, Some(paperwork.id));

    // Journal chip shows when enabled and opens the Journal composer.
    click(&mut h, "Week");
    h.state_mut().ws.journal_entries[0].show_on_calendar = true;
    h.run();
    h.get_by_label_contains("Season kickoff").click();
    h.run();
    assert_eq!(h.state().ui.route, Route::Journal);
    assert!(h.query_by_label_contains("New journal entry").is_some());
}

#[test]
fn popovers_settings_and_goal_filter() {
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    assert!(h.query_by_label_contains("Deep work, 09:00").is_some());

    // Protected time popover.
    click(&mut h, "Protected time");
    h.get_by_label("Show protected time").click();
    h.run();
    assert!(!h.state().ws.calendar_settings.protected_time_visible);
    assert!(h.query_by_label_contains("Deep work, 09:00").is_none());
    h.get_by_label("Show protected time").click();
    h.run();
    assert!(h.state().ws.calendar_settings.protected_time_visible);
    h.get_by_label("Move blocks with protected time").click();
    h.run();
    assert!(!h.state().ws.calendar_settings.protected_time_moves_blocks);
    click(&mut h, "Remaining week");
    assert_eq!(h.state().ws.calendar_settings.protected_time_scope, sf_core::ProtectedTimeScope::RemainingWeek);
    click(&mut h, "Today");
    assert_eq!(h.state().ws.calendar_settings.protected_time_scope, sf_core::ProtectedTimeScope::Today);
    click(&mut h, "Protected time");
    assert!(h.query_by_label("Show protected time").is_none());

    // Display settings popover.
    click(&mut h, "Display settings");
    click(&mut h, "Compact");
    assert_eq!(h.state().ws.calendar_settings.hour_height, 48);
    click(&mut h, "Spacious");
    assert_eq!(h.state().ws.calendar_settings.hour_height, 96);
    click(&mut h, "Expanded");
    assert_eq!(h.state().ws.calendar_settings.hour_height, 144);
    click(&mut h, "Default");
    assert_eq!(h.state().ws.calendar_settings.hour_height, 72);
    click(&mut h, "12-hour");
    assert_eq!(h.state().ws.calendar_settings.time_format, sf_core::TimeFormat::TwelveHour);
    assert!(h.query_by_label_contains("Deep work, 9:00 AM - 11:00 AM").is_some());
    click(&mut h, "24-hour");
    assert_eq!(h.state().ws.calendar_settings.time_format, sf_core::TimeFormat::TwentyFourHour);
    h.get_by_label("Show scheduled tasks").click();
    h.run();
    assert!(!h.state().ws.calendar_settings.show_scheduled_tasks);
    h.get_by_label("Show tasks finished today").click();
    h.run();
    assert!(!h.state().ws.calendar_settings.show_tasks_finished_today);
    h.get_by_label("Show all finished tasks").click();
    h.run();
    assert!(h.state().ws.calendar_settings.show_all_finished_tasks);
    focus_and_replace(&mut h, "Sleep wind down", "22:30");
    h.get_by_label("Sleep wake up").focus();
    h.run();
    assert_eq!(h.state().ws.calendar_settings.sleep_wind_down_minutes, 22 * 60 + 30);
    focus_and_replace(&mut h, "Sleep wake up", "06:30");
    h.get_by_label("Sleep wind down").focus();
    h.run();
    assert_eq!(h.state().ws.calendar_settings.sleep_wake_up_minutes, 6 * 60 + 30);
    click(&mut h, "Display settings");
    assert!(h.query_by_label("Show scheduled tasks").is_none());

    // Reality tracking popover.
    click(&mut h, "Reality Tracking");
    let was_reality = h.state().ws.calendar_settings.show_reality_lane;
    h.get_by_label("Show reality lane in Day view").click();
    h.run();
    assert_eq!(h.state().ws.calendar_settings.show_reality_lane, !was_reality);
    click(&mut h, "Reality Tracking");

    // Goal filter from rail.
    let backtest = h.state().ws.goals.iter().find(|g| g.name == "Fully backtest 5 PMT strategies").cloned().unwrap();
    click(&mut h, "Fully backtest 5 PMT strategies");
    assert_eq!(h.state().ui.selected_goal_id, Some(backtest.id));
    assert!(h.query_by_label("Clear filter").is_some());
    assert!(h.query_by_label_contains("Deep work, 09:00").is_none());
    assert!(h.query_by_label_contains("Draft the season plan").is_none());
    click(&mut h, "Clear filter");
    assert!(h.state().ui.selected_goal_id.is_none());
    assert!(h.query_by_label_contains("Deep work, 09:00").is_some());
}

#[test]
fn keyboard_shortcuts_and_help() {
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    // D/W/M switch views.
    press(&mut h, Key::W);
    assert_eq!(h.state().ui.view, CalendarViewKind::Week);
    press(&mut h, Key::M);
    assert_eq!(h.state().ui.view, CalendarViewKind::Month);
    press(&mut h, Key::D);
    assert_eq!(h.state().ui.view, CalendarViewKind::Day);
    // Arrow keys shift date.
    press(&mut h, Key::ArrowRight);
    assert_eq!(h.state().ui.current_date.as_str(), "2026-12-30");
    press(&mut h, Key::ArrowLeft);
    assert_eq!(h.state().ui.current_date.as_str(), "2026-12-29");
    press(&mut h, Key::ArrowRight);
    press(&mut h, Key::T);
    assert_eq!(h.state().ui.current_date.as_str(), "2026-12-29");
    // C and J route.
    press(&mut h, Key::C);
    assert_eq!(h.state().ui.route, Route::Season);
    press(&mut h, Key::J);
    assert_eq!(h.state().ui.route, Route::Journal);
    press(&mut h, Key::T);
    assert_eq!(h.state().ui.route, Route::Calendar);
    // Slash routes to the Coach screen.
    press(&mut h, Key::Slash);
    assert_eq!(h.state().ui.route, Route::Coach);
    press(&mut h, Key::T);
    assert_eq!(h.state().ui.route, Route::Calendar);

    // Cmd+B toggles the right panel.
    assert!(h.state().ui.right_panel_visible);
    press_cmd(&mut h, Key::B);
    assert!(!h.state().ui.right_panel_visible);
    press_cmd(&mut h, Key::B);
    assert!(h.state().ui.right_panel_visible);

    // Help modal via ?.
    press(&mut h, Key::Questionmark);
    assert!(h.state().ui.shortcuts_help_open);
    assert!(h.query_by_label("Keyboard shortcuts").is_some());
    press(&mut h, Key::Escape);
    assert!(!h.state().ui.shortcuts_help_open);

    // Escape clears selection.
    click(&mut h, "Draft the season plan, 14:00 - 15:00");
    assert!(h.state().ui.selected_block_id.is_some());
    press(&mut h, Key::Escape);
    assert!(h.state().ui.selected_block_id.is_none());

    // Typing guard: shortcuts do nothing while a text input has focus.
    click(&mut h, "Draft the season plan, 14:00 - 15:00");
    h.get_by_label("Block title").focus();
    h.run();
    press(&mut h, Key::M);
    press(&mut h, Key::T);
    assert_eq!(h.state().ui.view, CalendarViewKind::Day);
    assert_eq!(h.state().ui.route, Route::Calendar);

    // Enter toggles completion of the selected task block, Backspace deletes non-task block.
    click(&mut h, "Draft the season plan, 14:00 - 15:00");
    let draft = h.state().ws.blocks.iter().find(|b| b.title == "Draft the season plan").cloned().unwrap();
    let was_completed = draft.is_completed;
    press(&mut h, Key::Enter);
    assert_eq!(h.state().ws.block(draft.id).unwrap().is_completed, !was_completed);
    press(&mut h, Key::Enter);

    click(&mut h, "Dinner at Aziza (4 people), 18:15 - 20:15");
    let dinner = h.state().ws.blocks.iter().find(|b| b.title == "Dinner at Aziza (4 people)").cloned().unwrap();
    press(&mut h, Key::Backspace);
    assert!(h.state().ws.block(dinner.id).is_none());
}

#[test]
fn context_menu_dismissal_and_block_items() {
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    let date_key = h.state().ui.current_date.clone();
    let rect = *h.state().ui.hit_columns.get(&date_key).expect("day column");
    let pos = Pos2::new(rect.center().x, rect.top() + 15.5 * 72.0 + 5.0);
    right_click_at(&mut h, pos);
    assert!(h.state().ui.menu.is_some());
    press(&mut h, Key::Escape);
    assert!(h.state().ui.menu.is_none());

    right_click_at(&mut h, pos);
    assert!(h.state().ui.menu.is_some());
    // Primary click outside the menu closes it.
    let outside = Pos2::new(1100.0, 500.0);
    h.input_mut().events.push(egui::Event::PointerMoved(outside));
    h.step();
    h.input_mut().events.push(egui::Event::PointerButton {
        pos: outside,
        button: egui::PointerButton::Primary,
        pressed: true,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.input_mut().events.push(egui::Event::PointerButton {
        pos: outside,
        button: egui::PointerButton::Primary,
        pressed: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.step();
    h.run();
    assert!(h.state().ui.menu.is_none());

    // Right-click a recurring block: menu items and scope dialog on delete.
    let deep = h.state().ws.blocks.iter().find(|b| b.title == "Deep work").cloned().unwrap();
    let block_rect = h.state().ui.hit_blocks.iter().find(|(id, _, _)| *id == deep.id).map(|(_, _, r)| *r).unwrap();
    right_click_at(&mut h, block_rect.center());
    for item in ["Edit block", "Duplicate to next day", "Copy block", "Duplicate", "Delete repeating block…"] {
        assert!(h.query_by_role_and_label(egui::accesskit::Role::Button, item).is_some(), "missing block menu item {item}");
    }
    click(&mut h, "Copy block");
    assert!(h.state().ui.block_clipboard.is_some());
    assert!(h.state().ui.menu.is_none());

    right_click_at(&mut h, block_rect.center());
    click(&mut h, "Delete repeating block…");
    assert!(h.state().ui.scope_prompt.is_some());
    click(&mut h, "Cancel");

    right_click_at(&mut h, block_rect.center());
    click(&mut h, "Edit block");
    assert_eq!(h.state().ui.selected_block_id, Some(deep.id));
    assert!(h.query_by_label("Block detail").is_some());
}

fn drag_raw(h: &mut Harness<'_, SfApp>, from: Pos2, to: Pos2, modifiers: eframe::egui::Modifiers) {
    h.input_mut().modifiers = modifiers;
    h.input_mut().events.push(egui::Event::PointerMoved(from));
    h.step();
    h.input_mut().events.push(egui::Event::PointerButton {
        pos: from,
        button: egui::PointerButton::Primary,
        pressed: true,
        modifiers,
    });
    h.step();
    let mid_y = if (to.x - from.x).abs() > 10.0 { from.y } else { from.y + 10.0 };
    let mid = Pos2::new(from.x + (to.x - from.x) * 0.2, mid_y);
    h.input_mut().events.push(egui::Event::PointerMoved(mid));
    h.step();
    h.input_mut().events.push(egui::Event::PointerMoved(to));
    h.step();
    h.input_mut().events.push(egui::Event::PointerButton {
        pos: to,
        button: egui::PointerButton::Primary,
        pressed: false,
        modifiers,
    });
    h.step();
    h.input_mut().modifiers = eframe::egui::Modifiers::NONE;
    h.run();
}

#[test]
fn drag_duplicate_cross_day_and_all_day_drag() {
    // Alt-drag duplicates a block.
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    let draft = h.state().ws.blocks.iter().find(|b| b.title == "Draft the season plan").cloned().unwrap();
    let before = h.state().ws.blocks.len();
    let rect = h.state().ui.hit_blocks.iter().find(|(id, _, _)| *id == draft.id).map(|(_, _, r)| *r).unwrap();
    let from = rect.center();
    let to = Pos2::new(from.x, from.y + 46.0);
    drag_raw(&mut h, from, to, eframe::egui::Modifiers::ALT);
    assert_eq!(h.state().ws.blocks.len(), before + 1);
    let copies: Vec<_> = h.state().ws.blocks.iter().filter(|b| b.title == "Draft the season plan").cloned().collect();
    assert_eq!(copies.len(), 2);
    let original = h.state().ws.block(draft.id).cloned().unwrap();
    assert_eq!(sf_core::timestamp_minutes_of_day(&original.start_time), 14.0 * 60.0);
    let copy = copies.iter().find(|b| b.id != draft.id).cloned().unwrap();
    assert_eq!(sf_core::timestamp_minutes_of_day(&copy.start_time), 14.5 * 60.0);
    assert_eq!(sf_core::timestamp_minutes_of_day(&copy.end_time), 15.5 * 60.0);

    // Drag a block across days in the week view.
    let mut h = harness_for(default_app());
    let draft = h.state().ws.blocks.iter().find(|b| b.title == "Draft the season plan").cloned().unwrap();
    let rect = h.state().ui.hit_blocks.iter().find(|(id, _, _)| *id == draft.id).map(|(_, _, r)| *r).unwrap();
    let tue = sf_core::DateKey::new("2026-12-29").unwrap();
    let wed = sf_core::DateKey::new("2026-12-30").unwrap();
    let wed_col = *h.state().ui.hit_columns.get(&wed).unwrap();
    let _ = tue;
    let from = rect.center();
    let to = Pos2::new(wed_col.center().x, from.y);
    drag_raw(&mut h, from, to, eframe::egui::Modifiers::NONE);
    let moved = h.state().ws.block(draft.id).cloned().unwrap();
    assert_eq!(sf_core::date_key_of_timestamp(&moved.start_time), wed);
    assert_eq!(sf_core::timestamp_minutes_of_day(&moved.start_time), 14.0 * 60.0);

    // Drag an all-day block to another all-day cell.
    let mut h = harness_for(default_app());
    let winter = h.state().ws.blocks.iter().find(|b| b.title == "Winter break").cloned().unwrap();
    let chip = h.get_by_label("Winter break");
    let bounds = chip.raw_bounds().unwrap();
    let chip_center = Pos2::new(((bounds.x0 + bounds.x1) / 2.0) as f32, ((bounds.y0 + bounds.y1) / 2.0) as f32);
    let thu = sf_core::DateKey::new("2026-12-31").unwrap();
    let thu_cell = *h.state().ui.hit_all_day.get(&thu).unwrap();
    drag_raw(&mut h, chip_center, thu_cell.center(), eframe::egui::Modifiers::NONE);
    let moved = h.state().ws.block(winter.id).cloned().unwrap();
    assert_eq!(sf_core::date_key_of_timestamp(&moved.start_time), thu);
    assert!(moved.is_all_day);
}

fn pointer_click_at(h: &mut Harness<'_, SfApp>, pos: Pos2) {
    h.input_mut().events.push(egui::Event::PointerMoved(pos));
    h.step();
    h.input_mut().events.push(egui::Event::PointerButton {
        pos,
        button: egui::PointerButton::Primary,
        pressed: true,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.step();
    h.input_mut().events.push(egui::Event::PointerButton {
        pos,
        button: egui::PointerButton::Primary,
        pressed: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.step();
    h.run();
}

#[test]
fn raw_pointer_clicks_select_all_day_and_timed_blocks() {
    let mut h = harness_for(default_app());
    let winter = h.state().ws.blocks.iter().find(|b| b.title == "Winter break").cloned().unwrap();
    let bounds = h.get_by_label("Winter break").raw_bounds().expect("all-day chip bounds");
    let center = Pos2::new(((bounds.x0 + bounds.x1) / 2.0) as f32, ((bounds.y0 + bounds.y1) / 2.0) as f32);
    pointer_click_at(&mut h, center);
    assert_eq!(h.state().ui.selected_block_id, Some(winter.id));

    let draft = h.state().ws.blocks.iter().find(|b| b.title == "Draft the season plan").cloned().unwrap();
    let rect = h.state().ui.hit_blocks.iter().find(|(id, _, _)| *id == draft.id).map(|(_, _, r)| *r).unwrap();
    pointer_click_at(&mut h, rect.center());
    assert_eq!(h.state().ui.selected_block_id, Some(draft.id));
}

#[test]
fn coach_bar_is_visible_and_clickable_in_day_and_week_views() {
    for view in ["Week", "Day"] {
        let mut h = harness_for(default_app());
        if view == "Day" {
            click(&mut h, "Day");
        }
        let bounds = h
            .get_by_label("Chat with Coach /")
            .raw_bounds()
            .expect("coach bar bounds");
        assert!(
            bounds.y0 >= 0.0 && bounds.y1 <= 900.0,
            "{view} coach bar must sit inside the 900px window, got {bounds:?}"
        );
        let center = Pos2::new(((bounds.x0 + bounds.x1) / 2.0) as f32, ((bounds.y0 + bounds.y1) / 2.0) as f32);
        pointer_click_at(&mut h, center);
        assert_eq!(
            h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
            Some("Chat with Coach lands in a later Rust slice."),
            "{view} coach bar should react to a real pointer click"
        );
    }
}

#[test]
fn hover_shortcuts_clear_between_frames_and_work_on_all_day_chips() {
    let mut app = default_app();
    let friday = sf_core::DateKey::new("2027-01-01").unwrap();
    let all_day_task = sf_core::create_block(sf_core::CreateBlockInput {
        title: "All-day task".into(),
        date_key: friday.clone(),
        start_minutes: 0.0,
        end_minutes: 1440.0,
        block_type: Some(BlockType::Task),
        is_all_day: true,
        ..Default::default()
    });
    let all_day_task_id = all_day_task.id;
    app.ws.create_block(all_day_task);
    let mut h = harness_for(app);
    // Hovering an all-day task block chip lets U unpin it to the Stack.
    let bounds = h.get_by_label("All-day task").raw_bounds().expect("all-day task bounds");
    let center = Pos2::new(((bounds.x0 + bounds.x1) / 2.0) as f32, ((bounds.y0 + bounds.y1) / 2.0) as f32);
    h.input_mut().events.push(egui::Event::PointerMoved(center));
    h.step();
    press(&mut h, Key::U);
    assert!(h.state().ws.block(all_day_task_id).is_none(), "U should unpin the hovered all-day block");
    assert!(h
        .state()
        .ws
        .tasks
        .iter()
        .any(|task| task.title == "All-day task" && task.planned_for.as_ref().map(|d| d.as_str()) == Some("2027-01-01")));

    // Hovering a Stack chip then moving away must not leave a stale hover target.
    let mut h = harness_for(default_app());
    let chip = h
        .get_by_label("Configuring GitHub Copilot and Stripe tax settings — Stack")
        .raw_bounds()
        .expect("stack chip bounds");
    let chip_center = Pos2::new(((chip.x0 + chip.x1) / 2.0) as f32, ((chip.y0 + chip.y1) / 2.0) as f32);
    h.input_mut().events.push(egui::Event::PointerMoved(chip_center));
    h.step();
    h.input_mut().events.push(egui::Event::PointerMoved(Pos2::new(1200.0, 500.0)));
    h.step();
    let blocks_before = h.state().ws.blocks.len();
    press(&mut h, Key::P);
    assert_eq!(h.state().ws.blocks.len(), blocks_before, "stale stack hover must not pin after moving away");

    // Hovering the chip and pressing P twice only pins once.
    let mut h = harness_for(default_app());
    let chip = h
        .get_by_label("Configuring GitHub Copilot and Stripe tax settings — Stack")
        .raw_bounds()
        .expect("stack chip bounds");
    let chip_center = Pos2::new(((chip.x0 + chip.x1) / 2.0) as f32, ((chip.y0 + chip.y1) / 2.0) as f32);
    h.input_mut().events.push(egui::Event::PointerMoved(chip_center));
    h.step();
    press(&mut h, Key::P);
    let pinned_task = h
        .state()
        .ws
        .tasks
        .iter()
        .find(|task| task.title == "Configuring GitHub Copilot and Stripe tax settings")
        .cloned()
        .unwrap();
    let count_after_first = h
        .state()
        .ws
        .blocks
        .iter()
        .filter(|block| block.task_id == Some(pinned_task.id))
        .count();
    assert_eq!(count_after_first, 1);
    press(&mut h, Key::P);
    let count_after_second = h
        .state()
        .ws
        .blocks
        .iter()
        .filter(|block| block.task_id == Some(pinned_task.id))
        .count();
    assert_eq!(count_after_second, 1, "second P must not pin a duplicate block");
}

#[test]
fn same_frame_pointer_move_and_p_uses_the_current_hover() {
    let mut h = harness_for(default_app());
    let chip = h
        .get_by_label("Configuring GitHub Copilot and Stripe tax settings — Stack")
        .raw_bounds()
        .expect("stack chip bounds");
    let chip_center = Pos2::new(
        ((chip.x0 + chip.x1) / 2.0) as f32,
        ((chip.y0 + chip.y1) / 2.0) as f32,
    );
    h.input_mut().events.push(egui::Event::PointerMoved(chip_center));
    h.step();
    assert_eq!(h.state().ui.hovered_stack_task_id.is_some(), true);
    let blocks_before = h.state().ws.blocks.len();

    h.input_mut().events.push(egui::Event::PointerMoved(Pos2::new(1200.0, 500.0)));
    h.input_mut().events.push(egui::Event::Key {
        key: Key::P,
        physical_key: None,
        pressed: true,
        repeat: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.input_mut().events.push(egui::Event::Key {
        key: Key::P,
        physical_key: None,
        pressed: false,
        repeat: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.step();
    assert_eq!(
        h.state().ws.blocks.len(),
        blocks_before,
        "moving away and pressing P in the same frame must not pin the stale hover"
    );

    h.input_mut().events.push(egui::Event::PointerMoved(chip_center));
    h.input_mut().events.push(egui::Event::Key {
        key: Key::P,
        physical_key: None,
        pressed: true,
        repeat: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.input_mut().events.push(egui::Event::Key {
        key: Key::P,
        physical_key: None,
        pressed: false,
        repeat: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.step();
    assert_eq!(
        h.state().ws.blocks.len(),
        blocks_before + 1,
        "moving onto a stack chip and pressing P in the same frame must pin it"
    );
}

#[test]
fn hover_shortcuts_ignore_scrolled_off_timed_blocks_and_prefer_all_day_chips() {
    let mut app = default_app();
    let today = app.ws.today.clone();
    let task = app
        .ws
        .tasks
        .iter()
        .find(|task| task.title == "Configuring GitHub Copilot and Stripe tax settings")
        .cloned()
        .unwrap();
    let pinned = app.ws.pin_task(&task, &today, Some(9.0 * 60.0));
    let all_day_task = sf_core::create_block(sf_core::CreateBlockInput {
        title: "All-day today".into(),
        date_key: today.clone(),
        start_minutes: 0.0,
        end_minutes: 1440.0,
        block_type: Some(BlockType::Task),
        is_all_day: true,
        ..Default::default()
    });
    let all_day_id = all_day_task.id;
    app.ws.create_block(all_day_task);
    let mut h = harness_for(app);
    let clip = h.state().ui.grid_clip.expect("grid clip");
    let grid_center = Pos2::new(clip.center().x, clip.center().y);
    h.input_mut().events.push(egui::Event::PointerMoved(grid_center));
    h.step();
    for _ in 0..5 {
        h.input_mut().events.push(egui::Event::MouseWheel {
            unit: egui::MouseWheelUnit::Point,
            delta: egui::vec2(0.0, -100.0),
            modifiers: eframe::egui::Modifiers::NONE,
        });
        h.step();
    }
    h.run();
    let block_rect = h
        .state()
        .ui
        .hit_blocks
        .iter()
        .find(|(id, _, _)| *id == pinned.id)
        .map(|(_, _, rect)| *rect)
        .expect("pinned block rect");
    assert!(
        block_rect.bottom() <= clip.top() + 1.0,
        "pinned block should be scrolled above the grid clip: {block_rect:?} vs clip {clip:?}"
    );
    let all_day_cell = *h.state().ui.hit_all_day.get(&today).expect("all-day cell");
    let pointer = Pos2::new(block_rect.right() - 4.0, all_day_cell.center().y);
    assert!(
        all_day_cell.contains(pointer),
        "test pointer should land in the all-day cell: {pointer:?} vs {all_day_cell:?}"
    );
    h.input_mut().events.push(egui::Event::PointerMoved(pointer));
    h.step();
    h.input_mut().events.push(egui::Event::Key {
        key: Key::U,
        physical_key: None,
        pressed: true,
        repeat: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.input_mut().events.push(egui::Event::Key {
        key: Key::U,
        physical_key: None,
        pressed: false,
        repeat: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.step();
    assert!(
        h.state().ws.block(pinned.id).is_some(),
        "U over the all-day row must not unpin a scrolled-off timed block"
    );
    assert!(h.state().ws.block(all_day_id).is_some());

    let chip = h
        .get_by_label("All-day today")
        .raw_bounds()
        .expect("all-day chip bounds");
    let chip_center = Pos2::new(
        ((chip.x0 + chip.x1) / 2.0) as f32,
        ((chip.y0 + chip.y1) / 2.0) as f32,
    );
    h.input_mut().events.push(egui::Event::PointerMoved(chip_center));
    h.step();
    h.input_mut().events.push(egui::Event::Key {
        key: Key::U,
        physical_key: None,
        pressed: true,
        repeat: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.input_mut().events.push(egui::Event::Key {
        key: Key::U,
        physical_key: None,
        pressed: false,
        repeat: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.step();
    assert!(h.state().ws.block(all_day_id).is_none(), "visible all-day chip should win");
    assert!(
        h.state().ws.block(pinned.id).is_some(),
        "hidden timed block must stay pinned when all-day chip is hovered"
    );
}

#[test]
fn midnight_ending_block_keeps_end_time_when_fields_blur() {
    let mut app = default_app();
    let today = app.ws.today.clone();
    let block = sf_core::create_block(sf_core::CreateBlockInput {
        title: "Late block".into(),
        date_key: today.clone(),
        start_minutes: 23.0 * 60.0,
        end_minutes: 24.0 * 60.0,
        ..Default::default()
    });
    let block_id = block.id;
    app.ws.create_block(block);
    let mut h = harness_for(app);
    click(&mut h, "Day");
    click(&mut h, "Late block, 23:00 - 00:00");
    let original = h.state().ws.block(block_id).cloned().unwrap();
    assert_eq!(h.state().ui.block_end, "23:59");
    let undo_before = h.state().ws.undo.undo_size();

    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "End time")
        .focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Start time")
        .focus();
    h.run();
    let after_end_blur = h.state().ws.block(block_id).cloned().unwrap();
    assert_eq!(after_end_blur.end_time, original.end_time, "end must stay midnight");
    assert_eq!(
        h.state().ws.undo.undo_size(),
        undo_before,
        "unchanged end blur must not queue an edit"
    );

    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "End time")
        .focus();
    h.run();
    let after_start_blur = h.state().ws.block(block_id).cloned().unwrap();
    assert_eq!(after_start_blur.start_time, original.start_time);
    assert_eq!(after_start_blur.end_time, original.end_time);
    assert_eq!(h.state().ws.undo.undo_size(), undo_before);

    focus_and_replace(&mut h, "Start time", "22:30");
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "End time")
        .focus();
    h.run();
    let edited = h.state().ws.block(block_id).cloned().unwrap();
    assert_eq!(
        sf_core::timestamp_minutes_of_day(&edited.start_time),
        22.5 * 60.0
    );
    assert_eq!(sf_core::timestamp_minutes_of_day(&edited.end_time), 0.0);
    assert_eq!(
        sf_core::date_key_of_timestamp(&edited.end_time).as_str(),
        "2026-12-30"
    );

    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "End time")
        .focus();
    h.run();
    h.press_key_modifiers(eframe::egui::Modifiers::COMMAND, Key::A);
    h.run();
    h.press_key(Key::Backspace);
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "End time")
        .type_text("23:59");
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Start time")
        .focus();
    h.run();
    let shortened = h.state().ws.block(block_id).cloned().unwrap();
    assert_eq!(
        sf_core::timestamp_minutes_of_day(&shortened.end_time),
        23.0 * 60.0 + 59.0,
        "typing 23:59 must shorten a midnight-ending block"
    );
    assert_eq!(
        sf_core::date_key_of_timestamp(&shortened.end_time).as_str(),
        "2026-12-29"
    );
}

#[test]
fn block_detail_blur_escape_and_scope_cancel_resync_buffers() {
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    click(&mut h, "Draft the season plan, 14:00 - 15:00");
    let draft = h.state().ws.blocks.iter().find(|b| b.title == "Draft the season plan").cloned().unwrap();

    // Start/end commit on blur, not only Enter.
    focus_and_replace(&mut h, "Start time", "15:00");
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Block title").simulate_click();
    h.run();
    assert_eq!(
        sf_core::timestamp_minutes_of_day(&h.state().ws.block(draft.id).unwrap().start_time),
        15.0 * 60.0
    );
    focus_and_replace(&mut h, "End time", "16:30");
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Block title").simulate_click();
    h.run();
    assert_eq!(
        sf_core::timestamp_minutes_of_day(&h.state().ws.block(draft.id).unwrap().end_time),
        16.5 * 60.0
    );

    // Escape while editing notes discards the edit and keeps the block selected.
    focus_and_replace(&mut h, "Block notes", "Discard this note");
    press(&mut h, Key::Escape);
    assert_eq!(h.state().ws.block(draft.id).unwrap().notes, "");
    assert_eq!(h.state().ui.selected_block_id, Some(draft.id), "Escape on a field should not clear selection");
    assert_eq!(h.state().ui.block_notes, "");

    // Scope cancel resets the title buffer.
    click(&mut h, "Deep work, 09:00 - 11:00");
    focus_and_replace(&mut h, "Block title", "Focus block");
    press(&mut h, Key::Enter);
    assert!(h.state().ui.scope_prompt.is_some());
    click(&mut h, "Cancel");
    assert!(h.state().ui.scope_prompt.is_none());
    let deep = h.state().ws.blocks.iter().find(|b| b.title == "Deep work").cloned().unwrap();
    assert_eq!(h.state().ws.block(deep.id).unwrap().title, "Deep work");
    assert_eq!(h.state().ui.block_title, "Deep work", "cancelled edit must resync the title buffer");
}

#[test]
fn context_menu_width_and_secondary_clicks_on_block_controls() {
    let mut h = harness_for(default_app());
    click(&mut h, "Day");
    let draft = h.state().ws.blocks.iter().find(|b| b.title == "Draft the season plan").cloned().unwrap();

    // Right-click the complete button opens the block menu.
    let complete = h
        .get_by_role_and_label(egui::accesskit::Role::Button, "Reopen Draft the season plan")
        .raw_bounds()
        .expect("complete button bounds");
    let complete_center = Pos2::new(
        ((complete.x0 + complete.x1) / 2.0) as f32,
        ((complete.y0 + complete.y1) / 2.0) as f32,
    );
    right_click_at(&mut h, complete_center);
    assert!(h.state().ui.menu.is_some(), "right-click on complete button should open the block menu");
    assert!(h.query_by_role_and_label(egui::accesskit::Role::Button, "Edit block").is_some());
    let edit_bounds = h
        .get_by_role_and_label(egui::accesskit::Role::Button, "Edit block")
        .raw_bounds()
        .expect("edit item bounds");
    assert!(
        edit_bounds.x1 - edit_bounds.x0 <= 240.0,
        "context menu should be compact, got width {}",
        edit_bounds.x1 - edit_bounds.x0
    );
    press(&mut h, Key::Escape);
    assert!(h.state().ui.menu.is_none());

    // Right-click the top resize handle opens the menu too.
    let rect = h
        .state()
        .ui
        .hit_blocks
        .iter()
        .find(|(id, _, _)| *id == draft.id)
        .map(|(_, _, rect)| *rect)
        .expect("draft block rect");
    right_click_at(&mut h, Pos2::new(rect.center().x, rect.top() + 2.0));
    assert!(h.state().ui.menu.is_some(), "right-click on resize handle should open the block menu");
    assert!(h.query_by_role_and_label(egui::accesskit::Role::Button, "Edit block").is_some());
}

#[test]
fn command_shortcuts_do_not_fall_through_and_ignore_shift() {
    let mut h = harness_for(default_app());
    assert_eq!(h.state().ui.view, CalendarViewKind::Week);
    click(&mut h, "Draft the season plan, 14:00 - 15:00");
    let draft = h.state().ws.blocks.iter().find(|b| b.title == "Draft the season plan").cloned().unwrap();
    let before = h.state().ws.blocks.len();

    // Cmd+Shift+D must not duplicate or switch views.
    h.press_key_modifiers(eframe::egui::Modifiers::COMMAND | eframe::egui::Modifiers::SHIFT, Key::D);
    h.run();
    assert_eq!(h.state().ws.blocks.len(), before, "Cmd+Shift+D must not duplicate a block");
    assert_eq!(h.state().ui.view, CalendarViewKind::Week, "Cmd+Shift+D must not switch to Day view");

    // Cmd+D duplicates to the next day without switching to Day view.
    press_cmd(&mut h, Key::D);
    assert_eq!(h.state().ws.blocks.len(), before + 1);
    assert_eq!(h.state().ui.view, CalendarViewKind::Week, "Cmd+D must not fall through to the Day shortcut");
    let _ = draft;

    // Cmd+J opens the Journal route.
    press_cmd(&mut h, Key::J);
    assert_eq!(h.state().ui.route, Route::Journal);
}
