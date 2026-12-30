mod common;

use common::*;
use eframe::egui::Key;
use egui_kittest::kittest::Queryable;
use egui_kittest::Harness;
use sf_core::{
    create_local_store, seed_sample_data, CollectionName, GoalKind, MemoryStorageAdapter,
    Clock, SeasonPlanStep, SeasonStatus, StorageAdapter, Workspace,
};
use sf_ui::state::{Route, SeasonFlow};
use sf_ui::SfApp;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;

fn click_nth(h: &mut Harness<'_, SfApp>, label: &str, index: usize) {
    let nodes: Vec<_> = h
        .get_all_by_role_and_label(egui::accesskit::Role::Button, label)
        .collect();
    nodes.get(index).unwrap_or_else(|| panic!("no button {label} at {index}")).click();
    h.run();
}

fn text_inputs_with_prefix(h: &Harness<'_, SfApp>, prefix: &str) -> Vec<String> {
    h.query_all_by_role(egui::accesskit::Role::TextInput)
        .filter_map(|node| node.label())
        .filter(|label| label.starts_with(prefix))
        .collect()
}

#[test]
fn season_page_active_completed_and_archived_goals() {
    let mut h = harness_for(default_app());
    click(&mut h, "Season");
    assert_eq!(h.state().ui.route, Route::Season);
    assert!(h.query_by_label("Day 2 of 90").is_some());
    assert!(h.query_by_label("88 days left").is_some());
    assert!(h.query_by_label("Finish what matters. Protect the time that makes it real.").is_some());
    assert!(h.query_by_label_contains("Signed by Jerrison Li").is_some());
    assert!(h.query_all_by_label("Season goals").count() >= 2);
    assert!(h.query_all_by_label("Support areas").count() >= 2);

    // Complete a goal -> Show completed button -> reopen.
    let backtest = h.state().ws.goals.iter().find(|g| g.name == "Fully backtest 5 PMT strategies").cloned().unwrap();
    click(&mut h, "Goal actions: Fully backtest 5 PMT strategies");
    click(&mut h, "Complete goal");
    assert!(h.state().ws.goal(backtest.id).unwrap().completed_at.is_some());
    assert!(h.query_by_label("Show completed (1)").is_some());
    click(&mut h, "Show completed (1)");
    assert!(h.state().ui.show_completed_goals);
    assert!(h.query_by_label("Hide completed").is_some());
    assert!(h.query_all_by_label("Fully backtest 5 PMT strategies").count() >= 2);
    click(&mut h, "Goal actions: Fully backtest 5 PMT strategies");
    click(&mut h, "Reopen goal");
    assert!(h.state().ws.goal(backtest.id).unwrap().completed_at.is_none());
    assert!(h.query_by_label("Hide completed").is_none());

    // Archive a goal, show archived, restore.
    let parents = h.state().ws.goals.iter().find(|g| g.name == "Get parents' OK for a limited PMT trial").cloned().unwrap();
    click(&mut h, "Goal actions: Get parents' OK for a limited PMT trial");
    click(&mut h, "Archive goal");
    assert!(h.state().ws.goal(parents.id).unwrap().archived);
    assert!(h.query_by_label("Show archived (1)").is_some());
    click(&mut h, "Show archived (1)");
    assert!(h.query_by_label("Archived").is_some());
    click(&mut h, "Restore Get parents' OK for a limited PMT trial");
    assert!(!h.state().ws.goal(parents.id).unwrap().archived);
    assert!(h.query_by_label("Show archived (1)").is_none());

    // Archive again and delete from the archived list (still expanded).
    click(&mut h, "Goal actions: Get parents' OK for a limited PMT trial");
    click(&mut h, "Archive goal");
    assert!(h.state().ui.show_archived_goals);
    click(&mut h, "Delete archived Get parents' OK for a limited PMT trial");
    assert!(h.query_by_label("Delete goal?").is_some());
    click(&mut h, "Delete anyway");
    assert!(h.state().ws.goal(parents.id).is_none());
    assert!(h.query_by_label_contains("Show archived").is_none());
}

#[test]
fn kickoff_and_plan_flow_signs_new_season() {
    let mut h = harness_for(default_app());
    h.state_mut().ws.seasons.clear();
    h.state_mut().ws.season_plans.clear();
    click(&mut h, "Season");
    assert!(h.query_by_label("Let's kick off your Season").is_some());
    click(&mut h, "Schedule for later");
    assert!(h.state().ui.toast.as_ref().is_some_and(|toast| toast.text.contains("anytime")));

    // Kick off from the kickoff card (last button with that label).
    click_last_button(&mut h, "Kick off your Season");
    assert_eq!(h.state().ui.season_flow, Some(SeasonFlow::Plan));
    assert!(h.query_by_label("Step 1 of 7").is_some());

    // Intro -> Duration.
    click(&mut h, "Continue");
    assert!(h.query_by_label("Step 2 of 7").is_some());
    assert!(h.query_by_label_contains("How long should your first season be?").is_some());
    click(&mut h, "4 weeks");
    assert_eq!(h.state().ws.season_plans[0].duration_weeks, 4);
    click(&mut h, "Set your own");
    assert!(h.query_by_role_and_label(egui::accesskit::Role::TextInput, "Season length in weeks").is_some());
    focus_and_replace(&mut h, "Season length in weeks", "6");
    assert_eq!(h.state().ws.season_plans[0].duration_weeks, 6);
    // Back returns to Intro, then Continue forward again.
    click(&mut h, "Back");
    assert!(h.query_by_label("Step 1 of 7").is_some());
    click(&mut h, "Continue");
    click(&mut h, "Continue");

    // Select goals.
    assert!(h.query_by_label("Step 3 of 7").is_some());
    assert!(h.query_by_label_contains("Which of your existing goals").is_some());
    let plan_selected = h.state().ws.season_plans[0].selected_goal_ids.len();
    h.get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select goal Be in a relationship with someone I see regularly").click();
    h.run();
    assert_ne!(h.state().ws.season_plans[0].selected_goal_ids.len(), plan_selected);
    // Add a new draft goal.
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Add goal").focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Add goal").type_text("Launch newsletter");
    h.run();
    click(&mut h, "Add goal");
    assert!(h.state().ws.season_plans[0].draft_goals.iter().any(|d| d.name == "Launch newsletter"));
    assert!(h.query_by_label("Remove new goal Launch newsletter").is_some());
    click(&mut h, "Continue");

    // Ramble -> shape goals -> followups.
    assert!(h.query_by_label("Step 4 of 7").is_some());
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Season ramble").focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Season ramble")
        .type_text("Ship the calendar, launch a newsletter, and run three times a week.");
    h.run();
    click(&mut h, "Shape my goals");
    assert!(h.query_by_label("Step 5 of 7").is_some());
    assert!(h.query_by_label("Follow up questions").is_some());
    let answer_labels = text_inputs_with_prefix(&h, "Answer: ");
    assert!(!answer_labels.is_empty());
    // Skip the questions -> Review.
    click(&mut h, "Skip the questions");
    assert!(h.query_by_label("Step 6 of 7").is_some());
    assert!(h.query_by_label("Your plan for this season").is_some());

    // Edit draft goal name and kind.
    let draft_names: Vec<String> = h.state().ws.season_plans[0].draft_goals.iter().map(|d| d.name.clone()).collect();
    assert!(draft_names.iter().any(|name| name == "Launch newsletter"));
    let draft_index = draft_names.iter().position(|name| name == "Launch newsletter").unwrap() + 1;
    let name_label = format!("Draft goal {draft_index} name");
    focus_and_replace(&mut h, &name_label, "Launch weekly newsletter");
    press(&mut h, Key::Enter);
    assert!(h.state().ws.season_plans[0].draft_goals.iter().any(|d| d.name == "Launch weekly newsletter"));
    let kind_label = format!("Draft goal {draft_index} kind: Season goal");
    pick_dropdown(&mut h, &kind_label, "Support area");
    assert_eq!(
        h.state().ws.season_plans[0].draft_goals[draft_index - 1].kind,
        sf_core::SeasonPlanDraftGoalKind::Support
    );
    // Add another goal in Review.
    let inputs: Vec<_> = h
        .get_all_by_role_and_label(egui::accesskit::Role::TextInput, "Add goal")
        .collect();
    inputs.last().unwrap().focus();
    h.run();
    let inputs: Vec<_> = h
        .get_all_by_role_and_label(egui::accesskit::Role::TextInput, "Add goal")
        .collect();
    inputs.last().unwrap().type_text("Read 12 books");
    h.run();
    click_last_button(&mut h, "Add goal");
    assert!(h.state().ws.season_plans[0].draft_goals.iter().any(|d| d.name == "Read 12 books"));
    click(&mut h, "Continue");

    // Manifesto.
    assert!(h.query_by_label("Step 7 of 7").is_some());
    assert!(h.query_by_label("A commitment to yourself").is_some());
    let manifesto = h.state().ui.plan_ui.manifesto.clone();
    assert!(!manifesto.trim().is_empty());
    assert_eq!(h.state().ui.plan_ui.signer, "Jerrison Li");
    focus_and_replace(&mut h, "Signer name", "Jerrison");
    press(&mut h, Key::Enter);
    assert_eq!(h.state().ui.plan_ui.signer, "Jerrison");
    click(&mut h, "Sign my commitment");

    // Signed state.
    assert!(h.query_by_label("Your season is live").is_some());
    let new_season = h
        .state()
        .ws
        .seasons
        .iter()
        .find(|season| season.status == SeasonStatus::Active)
        .cloned()
        .expect("new active season");
    assert_eq!(new_season.number, 1);
    assert_eq!(new_season.manifesto_signer_name.as_deref(), Some("Jerrison"));
    let draft_season = h.state().ws.goals.iter().find(|g| g.name == "Launch weekly newsletter").cloned().expect("draft goal created");
    assert_eq!(draft_season.kind, GoalKind::Support);
    let draft_books = h.state().ws.goals.iter().find(|g| g.name == "Read 12 books").cloned().expect("draft goal created");
    assert_eq!(draft_books.kind, GoalKind::Season);
    let relationship = h.state().ws.goals.iter().find(|g| g.name == "Be in a relationship with someone I see regularly").cloned().unwrap();
    assert_eq!(relationship.kind, GoalKind::Season);

    click(&mut h, "Open calendar");
    assert_eq!(h.state().ui.route, Route::Calendar);
    assert_eq!(h.state().ui.season_flow, None);
    assert!(h.state().ws.season_plans.is_empty());
    click(&mut h, "Season");
    assert!(h.query_by_label("Day 1 of 42").is_some());
    assert!(h.query_by_label_contains("Signed by Jerrison").is_some());
}

#[test]
fn plan_flow_exit_button_closes() {
    let mut h = harness_for(default_app());
    h.state_mut().ws.seasons.clear();
    h.state_mut().ws.season_plans.clear();
    click(&mut h, "Season");
    click_last_button(&mut h, "Kick off your Season");
    assert_eq!(h.state().ui.season_flow, Some(SeasonFlow::Plan));
    click(&mut h, "Exit season planning");
    assert_eq!(h.state().ui.season_flow, None);
    assert!(h.query_by_label("Step 1 of 7").is_none());
}

#[test]
fn wrap_flow_cards_close_and_past_seasons() {
    let mut h = harness_for(default_app());
    click(&mut h, "Season");
    let season = h.state().ws.seasons.iter().find(|s| s.status == SeasonStatus::Active).cloned().unwrap();
    click(&mut h, "Wrap season");
    assert_eq!(h.state().ui.season_flow, Some(SeasonFlow::Wrap));
    assert!(h.query_by_label("Season 1 · Wrapped · Card 1 of 5").is_some());
    assert!(h.query_all_by_label("Your manifesto, signed").count() >= 1);
    click(&mut h, "Next card");
    assert!(h.query_by_label("Season 1 · Wrapped · Card 2 of 5").is_some());
    assert!(h.query_by_label("Where your time went.").is_some());
    click(&mut h, "Next card");
    assert!(h.query_by_label("Season 1 · Wrapped · Card 3 of 5").is_some());
    assert!(h.query_by_label("You closed 1 task.").is_some());
    click(&mut h, "Next card");
    assert!(h.query_by_label("Focus is saying no to everything else.").is_some());
    click(&mut h, "Next card");
    assert!(h.query_by_label("Every one of them moved something forward.").is_some());
    click(&mut h, "Previous card");
    assert!(h.query_by_label("Focus is saying no to everything else.").is_some());
    click(&mut h, "Next card");
    click(&mut h, "Close");
    assert_eq!(h.state().ui.season_flow, None);
    let wrapped = h.state().ws.seasons.iter().find(|s| s.id == season.id).cloned().unwrap();
    assert_eq!(wrapped.status, SeasonStatus::Completed);
    assert!(wrapped.wrapped_at.is_some());
    // No active season: kickoff card + past seasons list.
    assert!(h.query_by_label("Let's kick off your Season").is_some());
    assert!(h.query_by_label("Past seasons").is_some());
    assert!(h.query_by_label("Winter 2026").is_some());
    assert!(h.query_by_label_contains("Wrapped ").is_some());
}

#[test]
fn wrap_flow_plan_my_next_season_opens_plan() {
    let mut h = harness_for(default_app());
    click(&mut h, "Season");
    let season = h.state().ws.seasons.iter().find(|s| s.status == SeasonStatus::Active).cloned().unwrap();
    click(&mut h, "Wrap season");
    for _ in 0..4 {
        click(&mut h, "Next card");
    }
    assert!(h.query_by_label("Season 1 · Wrapped · Card 5 of 5").is_some());
    click(&mut h, "Plan my next season");
    assert_eq!(h.state().ui.season_flow, Some(SeasonFlow::Plan));
    let plan = h.state().ws.season_plans.first().cloned().expect("plan created");
    assert_eq!(plan.step, SeasonPlanStep::Duration);
    let season_goal_ids: Vec<_> = h
        .state()
        .ws
        .goals
        .iter()
        .filter(|g| g.kind == GoalKind::Season && !g.archived)
        .map(|g| g.id)
        .collect();
    assert_eq!(plan.selected_goal_ids.len(), season_goal_ids.len());
    assert!(h.query_by_label("Step 2 of 7").is_some());
    assert!(h.query_by_label_contains("How long should your next season be?").is_some());
    let wrapped = h.state().ws.seasons.iter().find(|s| s.id == season.id).cloned().unwrap();
    assert_eq!(wrapped.status, SeasonStatus::Completed);
    click(&mut h, "Exit season planning");
    assert_eq!(h.state().ui.season_flow, None);
}

#[test]
fn restart_flow_handoff_and_cancel() {
    let mut h = harness_for(default_app());
    click(&mut h, "Season");
    let season = h.state().ws.seasons.iter().find(|s| s.status == SeasonStatus::Active).cloned().unwrap();
    let season_goals = sf_core::sort_goals(
        &h.state()
            .ws
            .goals
            .iter()
            .filter(|g| g.kind == GoalKind::Season && !g.archived)
            .cloned()
            .collect::<Vec<_>>(),
    );
    assert!(season_goals.len() >= 3);

    // Open and cancel.
    click(&mut h, "Restart season");
    assert_eq!(h.state().ui.season_flow, Some(SeasonFlow::Restart));
    assert!(h.query_by_label("Restart season?").is_some());
    click(&mut h, "Cancel");
    assert_eq!(h.state().ui.season_flow, None);
    assert_eq!(h.state().ws.seasons.iter().find(|s| s.id == season.id).unwrap().status, SeasonStatus::Active);

    // Open and choose per-goal status/actions.
    click(&mut h, "Restart season");
    let first = &season_goals[0];
    let last = &season_goals[season_goals.len() - 1];
    // Mark the first goal Completed (kept next season) and retarget the second.
    click_nth(&mut h, "Completed", 0);
    click_nth(&mut h, "New target", 1);
    // Archive the last goal.
    let last_index = season_goals.len() - 1;
    click_nth(&mut h, "Archive", last_index);
    // Toggle coach memory off.
    h.get_by_label("Coach keeps what it knows about you").click();
    h.run();
    assert!(!h.state().ui.restart_ui.keep_memory);
    click(&mut h, "Continue to season planning");
    // Old season wrapped, plan flow opened at Duration.
    let wrapped = h.state().ws.seasons.iter().find(|s| s.id == season.id).cloned().unwrap();
    assert_eq!(wrapped.status, SeasonStatus::Completed);
    assert_eq!(h.state().ui.season_flow, Some(SeasonFlow::Plan));
    assert!(h.query_by_label("Step 2 of 7").is_some());
    let plan = h.state().ws.season_plans.first().cloned().expect("plan");
    assert_eq!(plan.step, SeasonPlanStep::Duration);
    assert!(!plan.keep_coach_memory);
    assert!(!plan.selected_goal_ids.contains(&last.id));
    assert!(plan.selected_goal_ids.contains(&first.id));
    // Handoff applied to goals.
    let updated_first = h.state().ws.goal(first.id).unwrap().clone();
    assert!(updated_first.completed_at.is_some());
    assert!(!updated_first.archived);
    let second = &season_goals[1];
    let updated_second = h.state().ws.goal(second.id).unwrap().clone();
    assert!(!updated_second.archived);
    assert!(updated_second.completed_at.is_none());
    assert!(h.state().ws.goal(last.id).unwrap().archived);
    // Exit plan: Season page shows kickoff + past season.
    click(&mut h, "Exit season planning");
    assert!(h.query_by_label("Let's kick off your Season").is_some());
    assert!(h.query_by_label("Past seasons").is_some());
}

struct FailingAdapter {
    inner: Arc<MemoryStorageAdapter>,
    fail: Arc<AtomicBool>,
    calls: Arc<AtomicUsize>,
}

impl StorageAdapter for FailingAdapter {
    fn get(
        &self,
        collection: CollectionName,
        id: &str,
    ) -> sf_core::Result<Option<serde_json::Value>> {
        self.inner.get(collection, id)
    }

    fn put(
        &self,
        collection: CollectionName,
        id: &str,
        value: &serde_json::Value,
    ) -> sf_core::Result<()> {
        self.inner.put(collection, id, value)
    }

    fn delete(&self, collection: CollectionName, id: &str) -> sf_core::Result<()> {
        self.inner.delete(collection, id)
    }

    fn list(&self, collection: CollectionName) -> sf_core::Result<Vec<serde_json::Value>> {
        self.inner.list(collection)
    }

    fn clear(&self, collection: CollectionName) -> sf_core::Result<()> {
        self.inner.clear(collection)
    }

    fn replace_all(
        &self,
        collections: &BTreeMap<CollectionName, Vec<serde_json::Value>>,
    ) -> sf_core::Result<()> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        if self.fail.load(Ordering::SeqCst) {
            return Err(sf_core::CoreError::Io("disk full".into()));
        }
        self.inner.replace_all(collections)
    }
}

#[test]
fn wrap_plan_failure_keeps_flow_open_and_retries_atomically() {
    let fail = Arc::new(AtomicBool::new(false));
    let adapter = FailingAdapter {
        inner: Arc::new(MemoryStorageAdapter::new()),
        fail: fail.clone(),
        calls: Arc::new(AtomicUsize::new(0)),
    };
    let store = create_local_store(adapter);
    let clock = fixed_clock(TODAY);
    seed_sample_data(&store, &clock.today(), &clock.now()).unwrap();
    let ws = Workspace::open_at(store, std::sync::Arc::new(clock)).unwrap();
    let mut h = harness_for(SfApp::new(ws));
    click(&mut h, "Season");
    let season = h
        .state()
        .ws
        .seasons
        .iter()
        .find(|season| season.status == SeasonStatus::Active)
        .cloned()
        .unwrap();
    click(&mut h, "Wrap season");
    for _ in 0..4 {
        click(&mut h, "Next card");
    }
    fail.store(true, Ordering::SeqCst);
    click(&mut h, "Plan my next season");
    assert_eq!(
        h.state().ui.season_flow,
        Some(SeasonFlow::Wrap),
        "failed wrap+plan must keep the wrap flow open"
    );
    assert_eq!(
        h.state()
            .ws
            .seasons
            .iter()
            .find(|item| item.id == season.id)
            .unwrap()
            .status,
        SeasonStatus::Active
    );
    assert!(h.state().ws.season_plans.is_empty());
    assert!(h.state().ws.store.season_plans.list().unwrap().is_empty());
    assert_eq!(
        h.state()
            .ws
            .store
            .seasons
            .list()
            .unwrap()
            .iter()
            .find(|item| item.id == season.id)
            .unwrap()
            .status,
        SeasonStatus::Active
    );
    let toast = h
        .state()
        .ui
        .toast
        .as_ref()
        .map(|toast| toast.text.clone())
        .unwrap_or_default();
    assert!(
        toast.contains("Couldn't wrap the season"),
        "expected wrap failure toast, got {toast:?}"
    );

    fail.store(false, Ordering::SeqCst);
    click(&mut h, "Plan my next season");
    assert_eq!(h.state().ui.season_flow, Some(SeasonFlow::Plan));
    let plan = h.state().ws.season_plans.first().cloned().expect("plan created");
    assert_eq!(plan.step, SeasonPlanStep::Duration);
    assert_eq!(
        h.state()
            .ws
            .seasons
            .iter()
            .find(|item| item.id == season.id)
            .unwrap()
            .status,
        SeasonStatus::Completed
    );
    assert_eq!(h.state().ws.store.season_plans.list().unwrap().len(), 1);
    assert_eq!(
        h.state()
            .ws
            .store
            .seasons
            .list()
            .unwrap()
            .iter()
            .find(|item| item.id == season.id)
            .unwrap()
            .status,
        SeasonStatus::Completed
    );
}

#[test]
fn failed_initial_plan_flow_does_not_retry_every_frame() {
    let fail = Arc::new(AtomicBool::new(true));
    let calls = Arc::new(AtomicUsize::new(0));
    let adapter = FailingAdapter {
        inner: Arc::new(MemoryStorageAdapter::new()),
        fail: fail.clone(),
        calls: calls.clone(),
    };
    let store = create_local_store(adapter);
    let clock = fixed_clock(TODAY);
    seed_sample_data(&store, &clock.today(), &clock.now()).unwrap();
    let ws = Workspace::open_at(store, std::sync::Arc::new(clock)).unwrap();
    let mut app = SfApp::new(ws);
    app.ui.route = Route::Season;
    app.ui.season_flow = Some(SeasonFlow::Plan);
    let mut h = harness_for(app);
    let calls_after_open = calls.load(Ordering::SeqCst);
    assert_eq!(calls_after_open, 1, "opening the plan flow should attempt one persist");
    assert_eq!(h.state().ws.season_plans.len(), 1);
    assert!(h.state().ws.store.season_plans.list().unwrap().is_empty());
    for _ in 0..5 {
        h.step();
    }
    assert_eq!(
        calls.load(Ordering::SeqCst),
        calls_after_open,
        "idle plan-flow frames must not retry the failed persist"
    );
    fail.store(false, Ordering::SeqCst);
    let plan = h.state_mut().ws.ensure_season_plan();
    assert_eq!(plan.id, h.state().ws.season_plans[0].id);
    assert_eq!(h.state().ws.store.season_plans.list().unwrap().len(), 1);
}

#[test]
fn wrap_header_close_cancels_without_completing_the_season() {
    let mut h = harness_for(default_app());
    click(&mut h, "Season");
    let season = h.state().ws.seasons.iter().find(|s| s.status == SeasonStatus::Active).cloned().unwrap();
    click(&mut h, "Wrap season");
    assert_eq!(h.state().ui.season_flow, Some(SeasonFlow::Wrap));
    click(&mut h, "Close season wrap");
    assert_eq!(h.state().ui.season_flow, None);
    let still_active = h.state().ws.seasons.iter().find(|s| s.id == season.id).cloned().unwrap();
    assert_eq!(still_active.status, SeasonStatus::Active, "closing the wrap dialog must not wrap the season");
    assert!(still_active.wrapped_at.is_none());
}
