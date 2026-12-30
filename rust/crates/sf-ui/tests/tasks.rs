mod common;

use common::*;
use eframe::egui::{Key, Pos2};
use egui_kittest::kittest::Queryable;
use sf_core::{GoalKind, RecurrenceFrequency};


#[test]
fn tasks_page_sections_and_show_completed() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    assert!(h.query_by_label("Stack").is_some());
    assert!(h.query_all_by_label("Season goals").count() >= 2);
    assert!(h.query_all_by_label("Support areas").count() >= 2);
    for title in [
        "Backtest PMT strategy v2",
        "Backtest PMT strategy v3",
        "Weekly review",
        "Morning run",
        "Submit PMT trial paperwork",
    ] {
        assert!(h.query_by_label(title).is_some(), "missing task row {title}");
    }
    assert!(h.query_by_label("Draft the season plan").is_none());
    assert!(!h.state().ui.tasks_show_completed);
    click(&mut h, "Show completed");
    assert!(h.state().ui.tasks_show_completed);
    assert!(h.query_by_label("Draft the season plan").is_some());
    click(&mut h, "Show completed");
    assert!(h.query_by_label("Draft the season plan").is_none());
}

#[test]
fn stack_section_actions_and_reorder() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    let config = h.state().ws.tasks.iter().find(|t| t.title == "Configuring GitHub Copilot and Stripe tax settings").cloned().unwrap();
    assert!(h.query_by_label_contains("1 task").is_some());
    // Start focus toast.
    click(&mut h, "Start focus on Configuring GitHub Copilot and Stripe tax settings");
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("Focus")));

    // Add v2 to Stack via bulk selection.
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v2").click();
    h.run();
    assert!(h.state().ui.selected_task_ids.len() == 1);
    click(&mut h, "Add to Stack");
    let v2 = h.state().ws.tasks.iter().find(|t| t.title == "Backtest PMT strategy v2").cloned().unwrap();
    assert_eq!(h.state().ws.task(v2.id).unwrap().planned_for.as_ref().map(|d| d.as_str()), Some("2026-12-29"));
    assert!(h.state().ui.selected_task_ids.is_empty());
    assert!(h.query_by_label_contains("2 tasks").is_some());

    // Reorder down/up via the stack rows.
    click(&mut h, "Move stack task down: Configuring GitHub Copilot and Stripe tax settings");
    let order_config = h.state().ws.task(config.id).unwrap().planned_order.unwrap();
    let order_v2 = h.state().ws.task(v2.id).unwrap().planned_order.unwrap();
    assert!(order_config > order_v2);
    click(&mut h, "Move stack task up: Configuring GitHub Copilot and Stripe tax settings");
    let order_config = h.state().ws.task(config.id).unwrap().planned_order.unwrap();
    let order_v2 = h.state().ws.task(v2.id).unwrap().planned_order.unwrap();
    assert!(order_config < order_v2);

    // Complete stack task.
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Complete stack task Backtest PMT strategy v2").click();
    h.run();
    assert!(h.state().ws.task(v2.id).unwrap().completed_at.is_some());
    assert!(h.query_by_label("Backtest PMT strategy v2 — Stack").is_none());

    // Remove from Stack.
    click(&mut h, "Remove Configuring GitHub Copilot and Stripe tax settings from Stack");
    assert!(h.state().ws.task(config.id).unwrap().planned_for.is_none());
    assert!(h.query_by_label("Configuring GitHub Copilot and Stripe tax settings — Stack").is_none());

    // Habit stack task complete/reopen.
    let morning = h.state().ws.tasks.iter().find(|t| t.title == "Morning run").cloned().unwrap();
    let today = h.state().ws.today.clone();
    h.state_mut().ws.add_tasks_to_stack_bulk(&[morning.id].into_iter().collect(), &today);
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Complete stack task Morning run").click();
    h.run();
    assert!(sf_core::is_task_completed_on(h.state().ws.task(morning.id).unwrap(), &h.state().ws.today));
    assert!(h.query_by_label("Morning run — Stack").is_none());
}

#[test]
fn goal_dialogs_and_menu_actions() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    let goals_before = h.state().ws.goals.len();

    // Create a season goal from the Tasks page section header.
    click_last_button(&mut h, "New goal");
    assert!(h.query_by_label("Goal name").is_some());
    h.get_by_label("Goal name").type_text("Test season goal");
    h.run();
    click(&mut h, "Color purple");
    click(&mut h, "Icon rocket");
    click(&mut h, "Save");
    assert_eq!(h.state().ws.goals.len(), goals_before + 1);
    let created = h.state().ws.goals.iter().find(|g| g.name == "Test season goal").cloned().expect("created goal");
    assert_eq!(created.kind, GoalKind::Season);
    assert_eq!(created.color, "purple");
    assert_eq!(created.icon, "rocket");
    assert!(h.query_by_label("Goal name").is_none());

    // Edit the goal.
    click(&mut h, "Goal actions: Test season goal");
    click(&mut h, "Edit goal");
    assert!(h.query_by_label("Goal name").is_some());
    focus_and_replace(&mut h, "Goal name", "Renamed season goal");
    click(&mut h, "Save");
    assert!(h.state().ws.goal(created.id).unwrap().name == "Renamed season goal");

    // Duplicate the goal without tasks/milestones.
    click(&mut h, "Goal actions: Renamed season goal");
    click(&mut h, "Duplicate goal");
    assert!(h.query_by_label("Duplicate goal?").is_some());
    h.get_by_label("Include milestones").click();
    h.run();
    h.get_by_label("Include tasks").click();
    h.run();
    click(&mut h, "Duplicate");
    assert!(h.state().ws.goals.iter().any(|g| g.name == "Renamed season goal copy"));
    assert!(h.query_all_by_label("Renamed season goal copy").count() >= 2);

    // Complete then reopen via menu (show completed goals so it stays visible).
    click(&mut h, "Goal actions: Renamed season goal");
    click(&mut h, "Complete goal");
    assert!(h.state().ws.goal(created.id).unwrap().completed_at.is_some());
    assert!(h.query_by_label("Renamed season goal").is_none());
    h.state_mut().ui.show_completed_goals = true;
    h.run();
    click(&mut h, "Goal actions: Renamed season goal");
    click(&mut h, "Reopen goal");
    assert!(h.state().ws.goal(created.id).unwrap().completed_at.is_none());
    h.state_mut().ui.show_completed_goals = false;
    h.run();

    // Move down then up.
    let backtest = h.state().ws.goals.iter().find(|g| g.name == "Fully backtest 5 PMT strategies").cloned().unwrap();
    click(&mut h, "Goal actions: Fully backtest 5 PMT strategies");
    click(&mut h, "Move down");
    let order_after = h.state().ws.goal(backtest.id).unwrap().order;
    assert!(order_after > backtest.order);
    click(&mut h, "Goal actions: Fully backtest 5 PMT strategies");
    click(&mut h, "Move up");
    assert!(h.state().ws.goal(backtest.id).unwrap().order < order_after);

    // Duplicate a goal with tasks/milestones: unchecking tasks copies milestones only.
    let tasks_for_backtest = h.state().ws.tasks.iter().filter(|t| t.goal_id == Some(backtest.id)).count();
    let milestones_for_backtest = h.state().ws.milestones.iter().filter(|m| m.goal_id == backtest.id).count();
    click(&mut h, "Goal actions: Fully backtest 5 PMT strategies");
    click(&mut h, "Duplicate goal");
    h.get_by_label("Include tasks").click();
    h.run();
    click(&mut h, "Duplicate");
    let dup = h.state().ws.goals.iter().find(|g| g.name == "Fully backtest 5 PMT strategies copy").cloned().expect("goal copy");
    let dup_tasks = h.state().ws.tasks.iter().filter(|t| t.goal_id == Some(dup.id)).count();
    let dup_milestones = h.state().ws.milestones.iter().filter(|m| m.goal_id == dup.id).count();
    assert_eq!(dup_tasks, 0);
    assert_eq!(dup_milestones, milestones_for_backtest);
    let _ = tasks_for_backtest;

    // Archive the copy.
    click(&mut h, "Goal actions: Fully backtest 5 PMT strategies copy");
    click(&mut h, "Archive goal");
    assert!(h.state().ws.goal(dup.id).unwrap().archived);
    assert!(h.query_by_label("Fully backtest 5 PMT strategies copy").is_none());

    // Delete a goal with children: its tasks move to Inbox.
    let parents = h.state().ws.goals.iter().find(|g| g.name == "Get parents' OK for a limited PMT trial").cloned().unwrap();
    let inbox = h.state().ws.goals.iter().find(|g| g.name == "Inbox").cloned().unwrap();
    let parents_task = h.state().ws.tasks.iter().find(|t| t.goal_id == Some(parents.id)).cloned().unwrap();
    click(&mut h, "Goal actions: Get parents' OK for a limited PMT trial");
    click(&mut h, "Delete goal");
    assert!(h.query_by_label("Delete goal?").is_some());
    click(&mut h, "Delete anyway");
    assert!(h.state().ws.goal(parents.id).is_none());
    assert_eq!(h.state().ws.task(parents_task.id).unwrap().goal_id, Some(inbox.id));

    // New support area from the rail.
    click_last_button(&mut h, "New support area");
    assert!(h.query_by_label("Goal name").is_some());
    h.get_by_label("Goal name").type_text("Test support area");
    h.run();
    click(&mut h, "Save");
    let support = h.state().ws.goals.iter().find(|g| g.name == "Test support area").cloned().expect("support area");
    assert_eq!(support.kind, GoalKind::Support);

    // Cancel closes a dialog without changes.
    click(&mut h, "Goal actions: Test support area");
    click(&mut h, "Edit support area");
    click(&mut h, "Cancel");
    assert!(h.query_by_label("Goal name").is_none());

    // Delete without children via Archive/Cancel path: create a childless goal and delete it.
    click_last_button(&mut h, "New support area");
    h.get_by_label("Goal name").type_text("Empty area");
    h.run();
    click(&mut h, "Save");
    click(&mut h, "Goal actions: Empty area");
    click(&mut h, "Delete support area");
    assert!(h.query_by_label("Delete support area?").is_some());
    click(&mut h, "Delete");
    assert!(!h.state().ws.goals.iter().any(|g| g.name == "Empty area"));
}

#[test]
fn milestones_crud() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    let goal = h.state().ws.goals.iter().find(|g| g.name == "Get parents' OK for a limited PMT trial").cloned().unwrap();
    let milestone = h.state().ws.milestones.iter().find(|m| m.title == "PMT trial approved").cloned().unwrap();

    // Toggle complete and reopen.
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Complete milestone: PMT trial approved").click();
    h.run();
    assert!(h.state().ws.milestone(milestone.id).unwrap().completed_at.is_some());
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Reopen milestone: PMT trial approved").click();
    h.run();
    assert!(h.state().ws.milestone(milestone.id).unwrap().completed_at.is_none());

    // Rename title.
    focus_and_replace(&mut h, "Milestone title: PMT trial approved", "PMT trial approved v2");
    press(&mut h, Key::Enter);
    assert_eq!(h.state().ws.milestone(milestone.id).unwrap().title, "PMT trial approved v2");

    // Change due date.
    focus_and_replace(&mut h, "Milestone due date: PMT trial approved v2", "2027-01-05");
    press(&mut h, Key::Enter);
    assert_eq!(
        h.state().ws.milestone(milestone.id).unwrap().due_date.as_ref().map(|d| d.as_str()),
        Some("2027-01-05")
    );

    // Add a milestone.
    let add_label = format!("Add milestone for {}", goal.name);
    h.get_by_label(&add_label).focus();
    h.run();
    h.get_by_label(&add_label).type_text("Second milestone");
    h.run();
    press(&mut h, Key::Enter);
    let second = h.state().ws.milestones.iter().find(|m| m.title == "Second milestone").cloned().expect("new milestone");
    assert_eq!(second.goal_id, goal.id);

    // Move up then down.
    click(&mut h, "Move milestone up: Second milestone");
    assert!(
        h.state().ws.milestone(second.id).unwrap().order
            < h.state().ws.milestone(milestone.id).unwrap().order
    );
    click(&mut h, "Move milestone down: Second milestone");
    assert!(
        h.state().ws.milestone(second.id).unwrap().order
            > h.state().ws.milestone(milestone.id).unwrap().order
    );

    // Delete.
    click(&mut h, "Delete milestone: Second milestone");
    assert!(h.state().ws.milestone(second.id).is_none());
}

#[test]
fn task_detail_fields() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    h.get_by_label("Backtest PMT strategy v2").click();
    h.run();
    assert!(h.query_by_label("Task detail").is_some());
    let v2 = h.state().ws.tasks.iter().find(|t| t.title == "Backtest PMT strategy v2").cloned().unwrap();
    assert_eq!(h.state().ui.selected_task_id, Some(v2.id));

    // Title commit on Enter.
    focus_and_replace(&mut h, "Task title", "Backtest PMT strategy v2 updated");
    press(&mut h, Key::Enter);
    assert_eq!(h.state().ws.task(v2.id).unwrap().title, "Backtest PMT strategy v2 updated");

    // Mark done and reopen.
    click(&mut h, "Mark as done");
    assert!(h.state().ws.task(v2.id).unwrap().completed_at.is_some());
    click(&mut h, "Reopen task");
    assert!(h.state().ws.task(v2.id).unwrap().completed_at.is_none());

    // Estimate and deadline.
    focus_and_replace(&mut h, "Estimate (minutes)", "120");
    press(&mut h, Key::Enter);
    assert_eq!(h.state().ws.task(v2.id).unwrap().estimated_minutes, Some(120));
    focus_and_replace(&mut h, "Deadline", "2027-02-01");
    press(&mut h, Key::Enter);
    assert_eq!(h.state().ws.task(v2.id).unwrap().deadline.as_ref().map(|d| d.as_str()), Some("2027-02-01"));
    assert!(h.query_by_label("Estimated 2h").is_some());
    click(&mut h, "Clear deadline");
    assert!(h.state().ws.task(v2.id).unwrap().deadline.is_none());

    // Goal dropdown moves task and clears milestone from another goal.
    pick_dropdown(&mut h, "Task goal: Fully backtest 5 PMT strategies", "Inbox");
    let inbox = h.state().ws.goals.iter().find(|g| g.name == "Inbox").cloned().unwrap();
    assert_eq!(h.state().ws.task(v2.id).unwrap().goal_id, Some(inbox.id));
    assert!(h.query_by_role_and_label(egui::accesskit::Role::ComboBox, "Task goal: Inbox").is_some());

    // Move it back to backtest so milestone options exist.
    pick_dropdown(&mut h, "Task goal: Inbox", "Fully backtest 5 PMT strategies");
    assert_eq!(h.state().ws.task(v2.id).unwrap().goal_id, Some(v2.goal_id.unwrap()));

    // Milestone dropdown.
    pick_dropdown(&mut h, "Milestone: No milestone", "Backtest report v1");
    let report = h.state().ws.milestones.iter().find(|m| m.title == "Backtest report v1").cloned().unwrap();
    assert_eq!(h.state().ws.task(v2.id).unwrap().milestone_id, Some(report.id));

    // Habit toggle.
    h.get_by_label("Habit").click();
    h.run();
    assert!(h.state().ws.task(v2.id).unwrap().is_habit);
    assert!(h.query_by_label("Mark habit done today").is_some());
    h.get_by_label("Habit").click();
    h.run();
    assert!(!h.state().ws.task(v2.id).unwrap().is_habit);

    // Add/remove stack for today.
    click(&mut h, "Add to Stack");
    assert_eq!(h.state().ws.task(v2.id).unwrap().planned_for.as_ref().map(|d| d.as_str()), Some("2026-12-29"));
    assert!(h.query_by_label("In Stack for December 29, 2026").is_some());
    click(&mut h, "Remove from Stack");
    assert!(h.state().ws.task(v2.id).unwrap().planned_for.is_none());

    // Notes commit on blur.
    focus_and_replace(&mut h, "Task notes", "Notes for the backtest");
    h.get_by_label("Task title").simulate_click();
    h.run();
    assert_eq!(h.state().ws.task(v2.id).unwrap().notes, "Notes for the backtest");

    // Start focus toast.
    click(&mut h, "Start focus");
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("Focus")));

    // Close detail.
    click(&mut h, "Close task detail");
    assert!(h.state().ui.selected_task_id.is_none());
    assert!(h.query_by_label("Task detail").is_none());
}

#[test]
fn task_recurrence_custom_and_subtasks() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    h.get_by_label("Backtest PMT strategy v2").click();
    h.run();
    let v2 = h.state().ws.tasks.iter().find(|t| t.title == "Backtest PMT strategy v2").cloned().unwrap();

    // Preset recurrence.
    pick_dropdown(&mut h, "Recurrence: None", "Every day");
    assert_eq!(h.state().ws.task(v2.id).unwrap().recurrence.as_deref(), Some("FREQ=DAILY"));

    // Custom recurrence editor.
    pick_dropdown(&mut h, "Recurrence: Every day", "Custom…");
    assert!(h.query_by_role_and_label(egui::accesskit::Role::TextInput, "Repeat interval").is_some());
    assert!(h.query_by_role_and_label(egui::accesskit::Role::ComboBox, "Repeat unit: Days").is_some());
    focus_and_replace(&mut h, "Repeat interval", "2");
    press(&mut h, Key::Enter);
    let rule = sf_core::parse_recurrence(h.state().ws.task(v2.id).unwrap().recurrence.as_deref()).unwrap();
    assert_eq!(rule.interval, 2);
    assert_eq!(rule.frequency, RecurrenceFrequency::Daily);

    // Switch to weeks; weekday toggles appear.
    pick_dropdown(&mut h, "Repeat unit: Days", "Weeks");
    let rule = sf_core::parse_recurrence(h.state().ws.task(v2.id).unwrap().recurrence.as_deref()).unwrap();
    assert_eq!(rule.frequency, RecurrenceFrequency::Weekly);
    click(&mut h, "Repeat on Wednesday");
    let rule = sf_core::parse_recurrence(h.state().ws.task(v2.id).unwrap().recurrence.as_deref()).unwrap();
    assert!(rule.weekdays.as_ref().is_some_and(|days| days.contains(&3)));

    // Occurrence count.
    focus_and_replace(&mut h, "Number of occurrences", "5");
    press(&mut h, Key::Enter);
    assert_eq!(sf_core::recurrence_count(h.state().ws.task(v2.id).unwrap().recurrence.as_deref()), Some(5));

    // Back to None.
    pick_dropdown(&mut h, "Recurrence: Custom…", "None");
    assert!(h.state().ws.task(v2.id).unwrap().recurrence.is_none());

    // Subtasks: toggle, rename, move, delete, add.
    let subtasks: Vec<_> = h.state().ws.subtasks.iter().filter(|s| s.task_id == v2.id).cloned().collect();
    let first = subtasks.iter().find(|s| s.title == "Collect historical price data").cloned().unwrap();
    let second = subtasks.iter().find(|s| s.title == "Run the backtest grid").cloned().unwrap();
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Complete subtask: Collect historical price data").click();
    h.run();
    assert!(h.state().ws.subtasks.iter().find(|s| s.id == first.id).unwrap().completed_at.is_some());
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Reopen subtask: Collect historical price data").click();
    h.run();
    assert!(h.state().ws.subtasks.iter().find(|s| s.id == first.id).unwrap().completed_at.is_none());

    focus_and_replace(&mut h, "Subtask title: Run the backtest grid", "Run the grid");
    press(&mut h, Key::Enter);
    assert_eq!(h.state().ws.subtasks.iter().find(|s| s.id == second.id).unwrap().title, "Run the grid");

    click(&mut h, "Move subtask down: Collect historical price data");
    assert!(h.state().ws.subtasks.iter().find(|s| s.id == first.id).unwrap().order > h.state().ws.subtasks.iter().find(|s| s.id == second.id).unwrap().order);
    click(&mut h, "Move subtask up: Collect historical price data");
    assert!(h.state().ws.subtasks.iter().find(|s| s.id == first.id).unwrap().order < h.state().ws.subtasks.iter().find(|s| s.id == second.id).unwrap().order);

    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Add subtask").focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Add subtask").type_text("New subtask");
    h.run();
    press(&mut h, Key::Enter);
    assert!(h.state().ws.subtasks.iter().any(|s| s.task_id == v2.id && s.title == "New subtask"));
    let new_sub = h.state().ws.subtasks.iter().find(|s| s.title == "New subtask").cloned().unwrap();
    click(&mut h, "Delete subtask: New subtask");
    assert!(h.state().ws.subtasks.iter().all(|s| s.id != new_sub.id));

    // Delete the task itself.
    click(&mut h, "Delete task");
    assert!(h.state().ws.task(v2.id).is_none());
    assert!(h.state().ui.selected_task_id.is_none());
}

#[test]
fn bulk_actions() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    let v2 = h.state().ws.tasks.iter().find(|t| t.title == "Backtest PMT strategy v2").cloned().unwrap();
    let v3 = h.state().ws.tasks.iter().find(|t| t.title == "Backtest PMT strategy v3").cloned().unwrap();
    let backtest = h.state().ws.goals.iter().find(|g| g.name == "Fully backtest 5 PMT strategies").cloned().unwrap();
    let inbox = h.state().ws.goals.iter().find(|g| g.name == "Inbox").cloned().unwrap();

    // Select two tasks.
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v2").click();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v3").click();
    h.run();
    assert_eq!(h.state().ui.selected_task_ids.len(), 2);

    // Complete both.
    click(&mut h, "Complete");
    assert!(h.state().ws.task(v2.id).unwrap().completed_at.is_some());
    assert!(h.state().ws.task(v3.id).unwrap().completed_at.is_some());
    assert!(h.state().ui.selected_task_ids.is_empty());

    // Show completed, select both, reopen.
    click(&mut h, "Show completed");
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v2").click();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v3").click();
    h.run();
    click(&mut h, "Reopen");
    assert!(h.state().ws.task(v2.id).unwrap().completed_at.is_none());
    assert!(h.state().ws.task(v3.id).unwrap().completed_at.is_none());
    click(&mut h, "Show completed");

    // Add to Stack then remove from Stack.
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v2").click();
    h.run();
    click(&mut h, "Add to Stack");
    assert!(h.state().ws.task(v2.id).unwrap().planned_for.is_some());
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v2").click();
    h.run();
    click(&mut h, "Remove from Stack");
    assert!(h.state().ws.task(v2.id).unwrap().planned_for.is_none());

    // Move to goal dropdown.
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v2").click();
    h.run();
    pick_dropdown(&mut h, "Move to goal: Move to…", "Inbox");
    assert_eq!(h.state().ws.task(v2.id).unwrap().goal_id, Some(inbox.id));
    assert!(h.state().ui.selected_task_ids.is_empty());

    // Move back to backtest then delete.
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v2").click();
    h.run();
    pick_dropdown(&mut h, "Move to goal: Move to…", "Fully backtest 5 PMT strategies");
    assert_eq!(h.state().ws.task(v2.id).unwrap().goal_id, Some(backtest.id));
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v2").click();
    h.run();
    click(&mut h, "Delete");
    assert!(h.state().ws.task(v2.id).is_none());
    assert_eq!(
        h.state().ui.toast.as_ref().map(|toast| toast.text.as_str()),
        Some("Deleted 1 task.")
    );

    // Clear selection.
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v3").click();
    h.run();
    assert_eq!(h.state().ui.selected_task_ids.len(), 1);
    click(&mut h, "Clear selection");
    assert!(h.state().ui.selected_task_ids.is_empty());
}

#[test]
fn task_detail_blur_commits_resyncs_and_custom_does_not_mutate() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    h.get_by_label("Backtest PMT strategy v2").click();
    h.run();
    let v2 = h.state().ws.tasks.iter().find(|t| t.title == "Backtest PMT strategy v2").cloned().unwrap();

    // Selecting Custom… on a non-recurring task must not make it recurring.
    pick_dropdown(&mut h, "Recurrence: None", "Custom…");
    assert!(h.state().ws.task(v2.id).unwrap().recurrence.is_none());
    assert!(h.state().ui.custom_recurrence_open);
    assert!(h.query_by_role_and_label(egui::accesskit::Role::TextInput, "Repeat interval").is_some());

    // Editing a custom field creates the rule; blur commits.
    focus_and_replace(&mut h, "Repeat interval", "2");
    h.get_by_label("Task title").focus();
    h.run();
    let rule = sf_core::parse_recurrence(h.state().ws.task(v2.id).unwrap().recurrence.as_deref()).unwrap();
    assert_eq!(rule.interval, 2);
    assert_eq!(rule.frequency, RecurrenceFrequency::Weekly);

    // Preset change resyncs the custom buffers.
    pick_dropdown(&mut h, "Recurrence: Custom…", "Every day");
    assert_eq!(h.state().ui.task_interval, "1");
    assert_eq!(h.state().ui.task_count, "");

    // Estimate commits on blur, not only Enter.
    focus_and_replace(&mut h, "Estimate (minutes)", "120");
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Task title").simulate_click();
    h.run();
    assert_eq!(h.state().ws.task(v2.id).unwrap().estimated_minutes, Some(120));

    // Deadline commits on blur, and Clear deadline clears the buffer.
    focus_and_replace(&mut h, "Deadline", "2027-02-01");
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Task title").simulate_click();
    h.run();
    assert_eq!(h.state().ws.task(v2.id).unwrap().deadline.as_ref().map(|d| d.as_str()), Some("2027-02-01"));
    click(&mut h, "Clear deadline");
    assert!(h.state().ws.task(v2.id).unwrap().deadline.is_none());
    assert_eq!(h.state().ui.task_deadline, "");

    // Undo resyncs the title buffer.
    focus_and_replace(&mut h, "Task title", "Renamed v2");
    press(&mut h, Key::Enter);
    assert_eq!(h.state().ws.task(v2.id).unwrap().title, "Renamed v2");
    press_cmd(&mut h, Key::Z);
    assert_eq!(h.state().ws.task(v2.id).unwrap().title, "Backtest PMT strategy v2");
    assert_eq!(h.state().ui.task_title, "Backtest PMT strategy v2");
}

#[test]
fn custom_recurrence_blur_without_editing_does_not_create_a_rule() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    h.get_by_label("Backtest PMT strategy v2").click();
    h.run();
    let v2 = h
        .state()
        .ws
        .tasks
        .iter()
        .find(|t| t.title == "Backtest PMT strategy v2")
        .cloned()
        .unwrap();
    pick_dropdown(&mut h, "Recurrence: None", "Custom…");
    assert!(h.state().ws.task(v2.id).unwrap().recurrence.is_none());

    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Repeat interval")
        .focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Task title")
        .focus();
    h.run();
    assert!(
        h.state().ws.task(v2.id).unwrap().recurrence.is_none(),
        "blurring an unchanged interval must not create a recurrence"
    );

    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Number of occurrences")
        .focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Task title")
        .focus();
    h.run();
    assert!(
        h.state().ws.task(v2.id).unwrap().recurrence.is_none(),
        "blurring an empty count must not create a recurrence"
    );

    focus_and_replace(&mut h, "Repeat interval", "2");
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Task title")
        .focus();
    h.run();
    let rule = sf_core::parse_recurrence(h.state().ws.task(v2.id).unwrap().recurrence.as_deref())
        .expect("rule created by editing interval");
    assert_eq!(rule.frequency, RecurrenceFrequency::Weekly);
    assert_eq!(rule.interval, 2);

    let before = h.state().ws.task(v2.id).unwrap().recurrence.clone();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Number of occurrences")
        .focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Task title")
        .focus();
    h.run();
    assert_eq!(h.state().ws.task(v2.id).unwrap().recurrence, before);
}

#[test]
fn recurrence_interval_rejects_zero_and_rounds_decimals() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    h.get_by_label("Backtest PMT strategy v2").click();
    h.run();
    let v2 = h
        .state()
        .ws
        .tasks
        .iter()
        .find(|t| t.title == "Backtest PMT strategy v2")
        .cloned()
        .unwrap();
    pick_dropdown(&mut h, "Recurrence: None", "Every 2 weeks");
    let rule = sf_core::parse_recurrence(h.state().ws.task(v2.id).unwrap().recurrence.as_deref())
        .expect("preset rule");
    assert_eq!(rule.interval, 2);
    pick_dropdown(&mut h, "Recurrence: Every 2 weeks", "Custom…");
    focus_and_replace(&mut h, "Repeat interval", "0");
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Task title")
        .focus();
    h.run();
    let rule = sf_core::parse_recurrence(h.state().ws.task(v2.id).unwrap().recurrence.as_deref())
        .expect("rule stays");
    assert_eq!(rule.interval, 2, "zero must be rejected instead of overwriting interval 2");
    assert_eq!(h.state().ui.task_interval, "2");
    focus_and_replace(&mut h, "Repeat interval", "1.5");
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Task title")
        .focus();
    h.run();
    let rule = sf_core::parse_recurrence(h.state().ws.task(v2.id).unwrap().recurrence.as_deref())
        .expect("rounded rule");
    assert_eq!(rule.interval, 2);
}

#[test]
fn batched_recurrence_interval_edit_and_weekday_click_keep_both_changes() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    h.get_by_label("Backtest PMT strategy v2").click();
    h.run();
    let v2 = h
        .state()
        .ws
        .tasks
        .iter()
        .find(|t| t.title == "Backtest PMT strategy v2")
        .cloned()
        .unwrap();
    pick_dropdown(&mut h, "Recurrence: None", "Custom…");
    focus_and_replace(&mut h, "Repeat interval", "2");

    let bounds = h
        .get_by_role_and_label(egui::accesskit::Role::Button, "Repeat on Wednesday")
        .raw_bounds()
        .expect("wednesday bounds");
    let pos = Pos2::new(
        ((bounds.x0 + bounds.x1) / 2.0) as f32,
        ((bounds.y0 + bounds.y1) / 2.0) as f32,
    );
    h.input_mut().events.push(eframe::egui::Event::PointerMoved(pos));
    h.input_mut().events.push(eframe::egui::Event::PointerButton {
        pos,
        button: eframe::egui::PointerButton::Primary,
        pressed: true,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.input_mut().events.push(eframe::egui::Event::PointerButton {
        pos,
        button: eframe::egui::PointerButton::Primary,
        pressed: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.step();
    h.run();
    let rule = sf_core::parse_recurrence(h.state().ws.task(v2.id).unwrap().recurrence.as_deref())
        .expect("rule after batched edit");
    assert_eq!(
        rule.interval, 2,
        "the interval edit and weekday click in one frame must both apply"
    );
    assert!(rule.weekdays.as_ref().is_some_and(|days| days.contains(&3)));
}

#[test]
fn pending_task_detail_edits_do_not_survive_close_or_route_switch() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    h.get_by_label("Backtest PMT strategy v2").click();
    h.run();
    let v2 = h
        .state()
        .ws
        .tasks
        .iter()
        .find(|t| t.title == "Backtest PMT strategy v2")
        .cloned()
        .unwrap();
    pick_dropdown(&mut h, "Recurrence: None", "Custom…");
    focus_and_replace(&mut h, "Repeat interval", "2");
    click(&mut h, "Close task detail");
    h.get_by_label("Backtest PMT strategy v2").click();
    h.run();
    assert_eq!(h.state().ui.task_interval, "1", "reopening must resync buffers");
    assert!(!h.state().ui.custom_recurrence_open);
    pick_dropdown(&mut h, "Recurrence: None", "Custom…");
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Repeat interval")
        .focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Task title")
        .focus();
    h.run();
    assert!(
        h.state().ws.task(v2.id).unwrap().recurrence.is_none(),
        "closing and reopening must discard the pending interval edit"
    );

    focus_and_replace(&mut h, "Repeat interval", "3");
    click(&mut h, "Week");
    click(&mut h, "Tasks");
    if h.query_by_label("Task detail").is_none() {
        h.get_by_label("Backtest PMT strategy v2").click();
        h.run();
    }
    assert_eq!(h.state().ui.task_interval, "1", "route switch must resync buffers");
    assert!(!h.state().ui.custom_recurrence_open);
    pick_dropdown(&mut h, "Recurrence: None", "Custom…");
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Repeat interval")
        .focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Task title")
        .focus();
    h.run();
    assert!(
        h.state().ws.task(v2.id).unwrap().recurrence.is_none(),
        "route switch must discard the pending interval edit"
    );
}

#[test]
fn task_detail_title_and_completion_saves_in_one_frame_do_not_clobber() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    h.get_by_label("Backtest PMT strategy v2").click();
    h.run();
    let v2 = h.state().ws.tasks.iter().find(|t| t.title == "Backtest PMT strategy v2").cloned().unwrap();
    focus_and_replace(&mut h, "Task title", "Same frame title");

    let bounds = h
        .get_by_role_and_label(egui::accesskit::Role::Button, "Mark as done")
        .raw_bounds()
        .expect("done button bounds");
    let pos = eframe::egui::Pos2::new(
        ((bounds.x0 + bounds.x1) / 2.0) as f32,
        ((bounds.y0 + bounds.y1) / 2.0) as f32,
    );
    h.input_mut().events.push(eframe::egui::Event::PointerMoved(pos));
    h.step();
    h.input_mut().events.push(eframe::egui::Event::PointerButton {
        pos,
        button: eframe::egui::PointerButton::Primary,
        pressed: true,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.input_mut().events.push(eframe::egui::Event::PointerButton {
        pos,
        button: eframe::egui::PointerButton::Primary,
        pressed: false,
        modifiers: eframe::egui::Modifiers::NONE,
    });
    h.step();
    h.run();

    let saved = h.state().ws.task(v2.id).unwrap();
    assert_eq!(saved.title, "Same frame title", "title save must survive the completion save");
    assert!(saved.completed_at.is_some(), "completion must survive the title save");
}

#[test]
fn bulk_bar_controls_stay_inside_the_bar() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v2").click();
    h.run();
    let complete = h
        .get_by_role_and_label(egui::accesskit::Role::Button, "Complete")
        .raw_bounds()
        .expect("complete bounds");
    for label in ["Reopen", "Add to Stack", "Remove from Stack", "Delete", "Clear selection"] {
        let bounds = h
            .get_by_role_and_label(egui::accesskit::Role::Button, label)
            .raw_bounds()
            .unwrap_or_else(|| panic!("missing {label}"));
        assert!(
            (bounds.y0 - complete.y0).abs() < 12.0 && (bounds.y1 - complete.y1).abs() < 12.0,
            "{label} should sit in the same 42px bar as Complete: {bounds:?} vs {complete:?}"
        );
    }
    let combo = h
        .get_by_role_and_label(egui::accesskit::Role::ComboBox, "Move to goal: Move to…")
        .raw_bounds()
        .expect("move combo");
    assert!(
        combo.y0 >= complete.y0 - 12.0 && combo.y1 <= complete.y1 + 12.0,
        "Move to dropdown should sit in the bar: {combo:?} vs {complete:?}"
    );
}

#[test]
fn bulk_bar_wraps_within_panel_at_narrow_widths_with_detail_open() {
    for width in [960.0_f32, 1280.0] {
        let mut h = egui_kittest::Harness::builder()
            .with_size(eframe::egui::vec2(width, 700.0))
            .with_max_steps(64)
            .build_state(|ctx, app: &mut sf_ui::SfApp| app.show(ctx), default_app());
        h.run();
        click(&mut h, "Tasks");
        h.get_by_label("Backtest PMT strategy v3").click();
        h.run();
        h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v2")
            .click();
        h.run();
        let width_limit = width as f64;
        let detail_x0 = h
            .get_by_label("Task detail")
            .raw_bounds()
            .expect("task detail label bounds")
            .x0
            - 16.0;
        for label in [
            "Complete",
            "Reopen",
            "Add to Stack",
            "Remove from Stack",
            "Delete",
            "Clear selection",
        ] {
            let nodes: Vec<_> = h
                .get_all_by_role_and_label(egui::accesskit::Role::Button, label)
                .collect();
            assert!(!nodes.is_empty(), "{width}: missing {label}");
            let mut in_tasks_panel = false;
            for node in nodes {
                let bounds = node
                    .raw_bounds()
                    .unwrap_or_else(|| panic!("{width}: missing bounds for {label}"));
                assert!(
                    bounds.x0 >= 0.0 && bounds.x1 <= width_limit,
                    "{width}: {label} outside window: {bounds:?}"
                );
                assert!(
                    bounds.x1 <= detail_x0 - 4.0 || bounds.x0 >= detail_x0 - 1.0,
                    "{width}: {label} overlaps detail panel: {bounds:?} vs detail {detail_x0}"
                );
                if bounds.x1 <= detail_x0 - 4.0 {
                    in_tasks_panel = true;
                }
            }
            assert!(
                in_tasks_panel,
                "{width}: {label} should have a bulk-bar control in the tasks panel"
            );
        }
        let combo = h
            .get_by_role_and_label(egui::accesskit::Role::ComboBox, "Move to goal: Move to…")
            .raw_bounds()
            .expect("move combo");
        assert!(
            combo.x0 >= 0.0 && combo.x1 <= width_limit,
            "{width}: combo outside window: {combo:?}"
        );
        assert!(
            combo.x1 <= detail_x0 - 4.0,
            "{width}: combo overlaps detail panel: {combo:?} vs detail {detail_x0}"
        );
    }
}

#[test]
fn inline_add_inputs_focus_automatically_and_close_after_add() {
    let mut h = harness_for(default_app());
    // Rail inline goal input receives focus and consumes typed shortcut letters.
    let view_before = h.state().ui.view;
    h.get_all_by_role_and_label(egui::accesskit::Role::Button, "New goal")
        .next()
        .expect("rail new goal button")
        .click();
    h.run();
    assert_eq!(h.state().ui.adding_goal_kind, Some(GoalKind::Season));
    let input = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "New goal");
    assert!(input.is_focused(), "rail inline goal input should autofocus");
    input.type_text("Workout m");
    h.run();
    assert_eq!(h.state().ui.view, view_before, "typing in inline input must not trigger shortcuts");
    assert_eq!(h.state().ui.new_goal_name, "Workout m");
    h.press_key(Key::Enter);
    h.run();
    assert!(h.state().ws.goals.iter().any(|goal| goal.name == "Workout m"));
    assert!(h.query_by_role_and_label(egui::accesskit::Role::TextInput, "New goal").is_none());

    // Tasks inline task input autofocuses and closes after adding.
    click(&mut h, "Tasks");
    click_last_button(&mut h, "Add task");
    let input = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "New task for Health & Habits");
    assert!(input.is_focused(), "inline task input should autofocus");
    input.type_text("Inline task m");
    h.run();
    assert_eq!(h.state().ui.route, sf_ui::state::Route::Tasks);
    h.press_key(Key::Enter);
    h.run();
    assert!(h.state().ws.tasks.iter().any(|task| task.title == "Inline task m"));
    assert!(
        h.query_by_role_and_label(egui::accesskit::Role::TextInput, "New task for Health & Habits").is_none(),
        "inline task input should close after adding"
    );
}

#[test]
fn task_rows_fit_at_minimum_window_width_with_detail_open() {
    let mut h = egui_kittest::Harness::builder()
        .with_size(eframe::egui::vec2(960.0, 640.0))
        .with_max_steps(64)
        .build_state(|ctx, app: &mut sf_ui::SfApp| app.show(ctx), default_app());
    h.run();
    click(&mut h, "Tasks");
    h.get_by_label("Backtest PMT strategy v3").click();
    h.run();
    assert!(h.query_by_label("Task detail").is_some());
    let title = h.get_by_label("Backtest PMT strategy v3").raw_bounds().expect("row title bounds");
    assert!(title.x0 >= 240.0, "title should start inside the tasks panel, got {title:?}");
    assert!(title.x1 <= 600.0, "title should end before the detail panel, got {title:?}");
    assert!(title.x1 - title.x0 >= 40.0, "title should keep readable width, got {title:?}");
    // Milestone row controls stay inside the tasks panel too.
    let due = h
        .get_by_role_and_label(egui::accesskit::Role::TextInput, "Milestone due date: Backtest report v1")
        .raw_bounds()
        .expect("milestone due bounds");
    assert!(due.x1 <= 600.0, "milestone due field should fit in the tasks panel, got {due:?}");
}

#[test]
fn milestone_dropdown_is_disabled_when_the_goal_has_no_milestones() {
    let mut h = harness_for(default_app());
    click(&mut h, "Tasks");
    // Inbox has no milestones.
    h.get_by_label("Weekly review").click();
    h.run();
    let combo = h.get_by_role_and_label(egui::accesskit::Role::ComboBox, "Milestone: No milestone");
    assert!(combo.is_disabled(), "milestone dropdown should be disabled without milestones");
    combo.click();
    h.run();
    assert!(
        h.query_by_role_and_label(egui::accesskit::Role::Button, "No milestone").is_none(),
        "disabled milestone dropdown must not open"
    );
}

#[test]
fn narrow_tasks_layout_keeps_stack_controls_and_detail_inside_the_window() {
    let mut h = egui_kittest::Harness::builder()
        .with_size(eframe::egui::vec2(960.0, 640.0))
        .with_max_steps(64)
        .build_state(|ctx, app: &mut sf_ui::SfApp| app.show(ctx), default_app());
    h.run();
    click(&mut h, "Tasks");
    h.get_by_label("Backtest PMT strategy v3").click();
    h.run();
    let detail_close = h
        .get_by_role_and_label(egui::accesskit::Role::Button, "Close task detail")
        .raw_bounds()
        .expect("close detail bounds");
    assert!(detail_close.x1 <= 960.0, "detail close button should stay inside the 960px window, got {detail_close:?}");
    let stack_title = h
        .get_by_role_and_label(
            egui::accesskit::Role::Button,
            "Configuring GitHub Copilot and Stripe tax settings",
        )
        .raw_bounds()
        .expect("stack title bounds");
    let stack_focus = h
        .get_by_role_and_label(
            egui::accesskit::Role::Button,
            "Start focus on Configuring GitHub Copilot and Stripe tax settings",
        )
        .raw_bounds()
        .expect("stack focus bounds");
    assert!(
        stack_title.x1 <= stack_focus.x0,
        "stack title should truncate before its controls: title {stack_title:?}, focus {stack_focus:?}"
    );
    let remove = h
        .get_by_role_and_label(
            egui::accesskit::Role::Button,
            "Remove Configuring GitHub Copilot and Stripe tax settings from Stack",
        )
        .raw_bounds()
        .expect("stack remove bounds");
    assert!(remove.x1 <= 612.0, "stack controls should stay inside the tasks panel, got {remove:?}");
}
