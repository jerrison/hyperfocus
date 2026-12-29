use crate::date::{add_days, add_months, start_of_week, timestamp_for};
use crate::domain::{
    Block, BlockSource, BlockType, DateKey, FocusSession, FocusSessionStatus, Goal, GoalKind, JournalEntry,
    JournalEntryFormat, JournalEntryKind, JournalEntrySource, Milestone, Season, SeasonStatus, Subtask, Task,
    Timestamp,
};
use crate::error::Result;
use crate::ids::{
    BlockId, FocusSessionId, GoalId, JournalEntryId, MilestoneId, SeasonId, SubtaskId, TaskId,
};
use crate::seasons::season_name_for;
use crate::store::LocalStore;

#[derive(Debug)]
pub struct SampleData {
    pub season: Season,
    pub goals: Vec<Goal>,
    pub milestones: Vec<Milestone>,
    pub tasks: Vec<Task>,
    pub subtasks: Vec<Subtask>,
    pub blocks: Vec<Block>,
    pub focus_sessions: Vec<FocusSession>,
    pub journal_entries: Vec<JournalEntry>,
}

fn sample_task(created_at: &Timestamp, title: &str, goal_id: GoalId) -> Task {
    Task {
        id: TaskId::new(),
        title: title.to_string(),
        notes: String::new(),
        goal_id: Some(goal_id),
        milestone_id: None,
        estimated_minutes: None,
        deadline: None,
        planned_for: None,
        planned_order: None,
        is_habit: false,
        recurrence: None,
        completed_at: None,
        completion_dates: Vec::new(),
        order: 0,
        created_at: created_at.clone(),
    }
}

fn base_block(title: &str, block_type: BlockType, start: Timestamp, end: Timestamp) -> Block {
    Block {
        id: BlockId::new(),
        title: title.to_string(),
        notes: String::new(),
        block_type,
        start_time: start,
        end_time: end,
        goal_id: None,
        task_id: None,
        is_completed: false,
        is_all_day: false,
        ritual: None,
        recurrence: None,
        recurrence_exceptions: Vec::new(),
        excluded_from_focus_score: false,
        energy_rating: None,
        reflection: None,
        source: BlockSource::Local,
        external_id: None,
    }
}

pub fn create_sample_data(today_key: &DateKey, now: &Timestamp) -> SampleData {
    let created_at = now.clone();
    let week_start = start_of_week(today_key);
    let monday = week_start.clone();
    let tuesday = add_days(&week_start, 1);
    let wednesday = add_days(&week_start, 2);
    let thursday = add_days(&week_start, 3);
    let friday = add_days(&week_start, 4);
    let saturday = add_days(&week_start, 5);
    let sunday = add_days(&week_start, 6);

    let season_start = week_start.clone();
    let season = Season {
        id: SeasonId::new(),
        name: season_name_for(&season_start),
        number: 1,
        start_date: season_start.clone(),
        end_date: add_days(&add_months(&season_start, 3), -1),
        status: SeasonStatus::Active,
        manifesto: Some("Finish what matters. Protect the time that makes it real.".to_string()),
        manifesto_signer_name: Some("Jerrison Li".to_string()),
        manifesto_signed_at: Some(created_at.clone()),
        wrapped_at: None,
        keep_coach_memory: true,
        created_at: created_at.clone(),
    };

    let goal = |name: &str, kind: GoalKind, color: &str, icon: &str, order: u32| Goal {
        id: GoalId::new(),
        name: name.to_string(),
        kind,
        color: color.to_string(),
        icon: icon.to_string(),
        archived: false,
        completed_at: None,
        order,
        created_at: created_at.clone(),
    };

    let parents_ok = goal("Get parents' OK for a limited PMT trial", GoalKind::Season, "green", "users", 0);
    let backtest = goal("Fully backtest 5 PMT strategies", GoalKind::Season, "teal", "chart", 1);
    let research = goal("Hit all planned research engineering milestones", GoalKind::Season, "blue", "code", 2);
    let relationship = goal(
        "Be in a relationship with someone I see regularly",
        GoalKind::Season,
        "pink",
        "heart",
        3,
    );
    let inbox = goal("Inbox", GoalKind::Inbox, "gray", "inbox", 0);
    let finance = goal("Finance & Admin", GoalKind::Support, "gray", "dollar", 1);
    let health = goal("Health & Habits", GoalKind::Support, "orange", "activity", 2);
    let goals = vec![
        parents_ok.clone(),
        backtest.clone(),
        research.clone(),
        relationship.clone(),
        inbox.clone(),
        finance.clone(),
        health.clone(),
    ];

    let milestone = |goal_id: GoalId, title: &str, due_date: DateKey, order: u32, completed_at: Option<Timestamp>| Milestone {
        id: MilestoneId::new(),
        goal_id,
        title: title.to_string(),
        due_date: Some(due_date),
        completed_at,
        order,
        created_at: created_at.clone(),
    };

    let pmt_approved = milestone(parents_ok.id, "PMT trial approved", friday.clone(), 0, None);
    let backtest_report = milestone(backtest.id, "Backtest report v1", thursday.clone(), 0, None);
    let research_review = milestone(research.id, "Research milestone review", wednesday.clone(), 0, None);
    let weekend_away = milestone(
        relationship.id,
        "Plan a weekend away",
        saturday.clone(),
        0,
        Some(timestamp_for(&saturday, 10.0 * 60.0)),
    );
    let milestones = vec![pmt_approved.clone(), backtest_report.clone(), research_review, weekend_away];

    let mut configure_billing = sample_task(
        &created_at,
        "Configuring GitHub Copilot and Stripe tax settings",
        finance.id,
    );
    configure_billing.estimated_minutes = Some(60);
    configure_billing.planned_for = Some(today_key.clone());
    configure_billing.planned_order = Some(0);

    let mut backtest_v2 = sample_task(&created_at, "Backtest PMT strategy v2", backtest.id);
    backtest_v2.estimated_minutes = Some(90);
    backtest_v2.planned_for = Some(monday.clone());
    backtest_v2.planned_order = Some(0);
    backtest_v2.order = 0;

    let mut draft_plan = sample_task(&created_at, "Draft the season plan", research.id);
    draft_plan.estimated_minutes = Some(60);
    draft_plan.planned_for = Some(tuesday.clone());
    draft_plan.planned_order = Some(0);
    draft_plan.completed_at = Some(timestamp_for(&tuesday, 15.0 * 60.0));
    draft_plan.order = 0;

    let mut backtest_v3 = sample_task(&created_at, "Backtest PMT strategy v3", backtest.id);
    backtest_v3.milestone_id = Some(backtest_report.id);
    backtest_v3.estimated_minutes = Some(60);
    backtest_v3.planned_for = Some(wednesday.clone());
    backtest_v3.planned_order = Some(0);
    backtest_v3.order = 1;

    let mut review_milestones = sample_task(&created_at, "Review research milestones", research.id);
    review_milestones.estimated_minutes = Some(60);
    review_milestones.planned_for = Some(thursday.clone());
    review_milestones.planned_order = Some(0);
    review_milestones.order = 1;

    let mut weekly_review = sample_task(&created_at, "Weekly review", inbox.id);
    weekly_review.estimated_minutes = Some(45);
    weekly_review.planned_for = Some(friday.clone());
    weekly_review.planned_order = Some(0);

    let mut morning_run = sample_task(&created_at, "Morning run", health.id);
    morning_run.estimated_minutes = Some(30);
    morning_run.planned_for = Some(monday.clone());
    morning_run.planned_order = Some(1);
    morning_run.is_habit = true;

    let mut date_night = sample_task(&created_at, "Plan date night", relationship.id);
    date_night.estimated_minutes = Some(30);
    date_night.planned_for = Some(sunday.clone());
    date_night.planned_order = Some(0);

    let mut paperwork = sample_task(&created_at, "Submit PMT trial paperwork", parents_ok.id);
    paperwork.milestone_id = Some(pmt_approved.id);
    paperwork.estimated_minutes = Some(30);
    paperwork.deadline = Some(friday.clone());

    let tasks = vec![
        configure_billing.clone(),
        backtest_v2.clone(),
        draft_plan.clone(),
        backtest_v3.clone(),
        review_milestones.clone(),
        weekly_review.clone(),
        morning_run,
        date_night,
        paperwork,
    ];

    let subtask = |task_id: TaskId, title: &str, order: u32| Subtask {
        id: SubtaskId::new(),
        task_id,
        title: title.to_string(),
        completed_at: None,
        block_id: None,
        order,
    };
    let subtasks = vec![
        subtask(configure_billing.id, "Enable Copilot billing", 0),
        subtask(configure_billing.id, "Add Stripe tax rates", 1),
        subtask(backtest_v2.id, "Collect historical price data", 0),
        subtask(backtest_v2.id, "Run the backtest grid", 1),
    ];

    let mut deep_work = base_block(
        "Deep work",
        BlockType::Protected,
        timestamp_for(&monday, 9.0 * 60.0),
        timestamp_for(&monday, 11.0 * 60.0),
    );
    deep_work.notes = "Protected mornings for the work that moves the season forward.".to_string();
    deep_work.goal_id = Some(research.id);
    deep_work.recurrence = Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR".to_string());

    let mut lunch = base_block(
        "lunch",
        BlockType::Event,
        timestamp_for(&monday, 11.0 * 60.0 + 15.0),
        timestamp_for(&monday, 12.0 * 60.0 + 30.0),
    );
    lunch.goal_id = Some(health.id);
    lunch.recurrence = Some("FREQ=DAILY".to_string());
    lunch.excluded_from_focus_score = true;

    let mut backtest_block = base_block(
        "Backtest PMT strategy v2",
        BlockType::Task,
        timestamp_for(&monday, 13.0 * 60.0),
        timestamp_for(&monday, 14.0 * 60.0 + 30.0),
    );
    backtest_block.goal_id = Some(backtest.id);
    backtest_block.task_id = Some(backtest_v2.id);

    let mut draft_block = base_block(
        "Draft the season plan",
        BlockType::Task,
        timestamp_for(&tuesday, 14.0 * 60.0),
        timestamp_for(&tuesday, 15.0 * 60.0),
    );
    draft_block.goal_id = Some(research.id);
    draft_block.task_id = Some(draft_plan.id);
    draft_block.is_completed = true;

    let mut dinner = base_block(
        "Dinner at Aziza (4 people)",
        BlockType::Event,
        timestamp_for(&tuesday, 18.0 * 60.0 + 15.0),
        timestamp_for(&tuesday, 20.0 * 60.0 + 15.0),
    );
    dinner.excluded_from_focus_score = true;

    let mut reservation = base_block(
        "Reservation at Aziza",
        BlockType::Event,
        timestamp_for(&tuesday, 18.0 * 60.0 + 15.0),
        timestamp_for(&tuesday, 19.0 * 60.0 + 15.0),
    );
    reservation.excluded_from_focus_score = true;

    let mut fantasy = base_block(
        "check fantasy waivers",
        BlockType::Task,
        timestamp_for(&tuesday, 20.0 * 60.0 + 15.0),
        timestamp_for(&tuesday, 21.0 * 60.0 + 15.0),
    );
    fantasy.goal_id = Some(health.id);

    let mut backtest_v3_block = base_block(
        "Backtest PMT strategy v3",
        BlockType::Task,
        timestamp_for(&wednesday, 13.0 * 60.0),
        timestamp_for(&wednesday, 14.0 * 60.0),
    );
    backtest_v3_block.goal_id = Some(backtest.id);
    backtest_v3_block.task_id = Some(backtest_v3.id);

    let mut review_block = base_block(
        "Review research milestones",
        BlockType::Task,
        timestamp_for(&thursday, 13.0 * 60.0),
        timestamp_for(&thursday, 14.0 * 60.0),
    );
    review_block.goal_id = Some(research.id);
    review_block.task_id = Some(review_milestones.id);

    let mut weekly_review_block = base_block(
        "Weekly review",
        BlockType::Task,
        timestamp_for(&friday, 15.0 * 60.0),
        timestamp_for(&friday, 15.0 * 60.0 + 45.0),
    );
    weekly_review_block.goal_id = Some(inbox.id);
    weekly_review_block.task_id = Some(weekly_review.id);

    let mut winter_break = base_block(
        "Winter break",
        BlockType::Event,
        timestamp_for(&friday, 0.0),
        timestamp_for(&add_days(&friday, 1), 0.0),
    );
    winter_break.is_all_day = true;
    winter_break.excluded_from_focus_score = true;

    let draft_block_id = draft_block.id;
    let blocks = vec![
        deep_work,
        lunch,
        backtest_block,
        draft_block,
        dinner,
        reservation,
        fantasy,
        backtest_v3_block,
        review_block,
        weekly_review_block,
        winter_break,
    ];

    let focus_sessions = vec![FocusSession {
        id: FocusSessionId::new(),
        block_id: Some(draft_block_id),
        task_id: Some(draft_plan.id),
        status: FocusSessionStatus::Ended,
        started_at: timestamp_for(&tuesday, 14.0 * 60.0),
        planned_duration_ms: Some(60 * 60_000),
        pauses: Vec::new(),
        ended_at: Some(timestamp_for(&tuesday, 14.0 * 60.0 + 50.0)),
        actual_focus_duration_ms: Some(50 * 60_000),
        pomodoro: None,
        duration_offset_ms: 0,
        focus_quality: Some(83),
        label: Some("Draft the season plan".to_string()),
        assessment: None,
        energy_rating: None,
        reflection: None,
        task_finished: None,
        summary_dismissed_at: Some(timestamp_for(&tuesday, 14.0 * 60.0 + 50.0)),
        block_end_dismissed: false,
        occurrence_date: None,
    }];

    let journal_entries = vec![JournalEntry {
        id: JournalEntryId::new(),
        body: "Season kickoff: protect the mornings and ship the calendar.".to_string(),
        date: today_key.clone(),
        kind: JournalEntryKind::Note,
        created_at: created_at.clone(),
        updated_at: None,
        title: None,
        format: JournalEntryFormat::Plain,
        show_on_calendar: false,
        tags: Vec::new(),
        attachments: Vec::new(),
        source: JournalEntrySource::Local,
        external_id: None,
    }];

    SampleData {
        season,
        goals,
        milestones,
        tasks,
        subtasks,
        blocks,
        focus_sessions,
        journal_entries,
    }
}

pub fn seed_sample_data(store: &LocalStore, today_key: &DateKey, now: &Timestamp) -> Result<SampleData> {
    let data = create_sample_data(today_key, now);
    let result = (|| -> Result<()> {
        store.seasons.save(&data.season)?;
        for goal in &data.goals {
            store.goals.save(goal)?;
        }
        for milestone in &data.milestones {
            store.milestones.save(milestone)?;
        }
        for task in &data.tasks {
            store.tasks.save(task)?;
        }
        for subtask in &data.subtasks {
            store.subtasks.save(subtask)?;
        }
        for block in &data.blocks {
            store.blocks.save(block)?;
        }
        for session in &data.focus_sessions {
            store.focus_sessions.save(session)?;
        }
        for entry in &data.journal_entries {
            store.journal_entries.save(entry)?;
        }
        Ok(())
    })();
    if let Err(error) = result {
        let _ = store.seasons.clear();
        let _ = store.goals.clear();
        let _ = store.milestones.clear();
        let _ = store.tasks.clear();
        let _ = store.subtasks.clear();
        let _ = store.blocks.clear();
        let _ = store.focus_sessions.clear();
        let _ = store.journal_entries.clear();
        return Err(error);
    }
    Ok(data)
}

pub fn ensure_sample_data(store: &LocalStore, today_key: &DateKey, now: &Timestamp) -> Result<bool> {
    let _guard = store.lock_seeding();
    let has_data = !store.seasons.list()?.is_empty()
        || !store.goals.list()?.is_empty()
        || !store.milestones.list()?.is_empty()
        || !store.tasks.list()?.is_empty()
        || !store.subtasks.list()?.is_empty()
        || !store.blocks.list()?.is_empty()
        || !store.focus_sessions.list()?.is_empty()
        || !store.journal_entries.list()?.is_empty();
    if has_data {
        return Ok(false);
    }
    seed_sample_data(store, today_key, now)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::date::to_date_key;
    use crate::domain::Timestamp;
    use crate::storage::{CollectionName, MemoryStorageAdapter, StorageAdapter};
    use crate::store::{create_local_store, LocalStore};
    use serde_json::Value;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    fn today() -> DateKey {
        DateKey::new("2026-12-26").unwrap()
    }

    fn now() -> Timestamp {
        Timestamp::new("2026-12-26T15:00:00.000Z").unwrap()
    }

    #[test]
    fn creates_the_sample_season_matching_the_typescript_seed() {
        let data = create_sample_data(&today(), &now());
        let created_at = now();

        assert_eq!(data.season.name, "Winter 2026");
        assert_eq!(data.season.number, 1);
        assert_eq!(data.season.start_date.as_str(), "2026-12-21");
        assert_eq!(data.season.end_date.as_str(), "2027-03-20");
        assert_eq!(data.season.status, SeasonStatus::Active);
        assert_eq!(
            data.season.manifesto.as_deref(),
            Some("Finish what matters. Protect the time that makes it real.")
        );
        assert_eq!(data.season.manifesto_signer_name.as_deref(), Some("Jerrison Li"));
        assert_eq!(data.season.manifesto_signed_at.as_ref(), Some(&created_at));
        assert_eq!(data.season.wrapped_at, None);
        assert!(data.season.keep_coach_memory);
        assert_eq!(data.season.created_at, created_at);

        assert_eq!(data.goals.len(), 7);
        let goal_summary: Vec<(&str, GoalKind, &str, &str, u32)> = data
            .goals
            .iter()
            .map(|goal| (goal.name.as_str(), goal.kind, goal.color.as_str(), goal.icon.as_str(), goal.order))
            .collect();
        assert_eq!(
            goal_summary,
            vec![
                ("Get parents' OK for a limited PMT trial", GoalKind::Season, "green", "users", 0),
                ("Fully backtest 5 PMT strategies", GoalKind::Season, "teal", "chart", 1),
                ("Hit all planned research engineering milestones", GoalKind::Season, "blue", "code", 2),
                ("Be in a relationship with someone I see regularly", GoalKind::Season, "pink", "heart", 3),
                ("Inbox", GoalKind::Inbox, "gray", "inbox", 0),
                ("Finance & Admin", GoalKind::Support, "gray", "dollar", 1),
                ("Health & Habits", GoalKind::Support, "orange", "activity", 2),
            ]
        );
        assert!(data.goals.iter().all(|goal| !goal.archived && goal.completed_at.is_none()));

        assert_eq!(data.milestones.len(), 4);
        let parents_ok = &data.goals[0];
        let backtest = &data.goals[1];
        let research = &data.goals[2];
        let relationship = &data.goals[3];
        assert_eq!(data.milestones[0].title, "PMT trial approved");
        assert_eq!(data.milestones[0].goal_id, parents_ok.id);
        assert_eq!(data.milestones[0].due_date.as_ref().unwrap().as_str(), "2026-12-25");
        assert_eq!(data.milestones[1].title, "Backtest report v1");
        assert_eq!(data.milestones[1].goal_id, backtest.id);
        assert_eq!(data.milestones[1].due_date.as_ref().unwrap().as_str(), "2026-12-24");
        assert_eq!(data.milestones[2].title, "Research milestone review");
        assert_eq!(data.milestones[2].goal_id, research.id);
        assert_eq!(data.milestones[2].due_date.as_ref().unwrap().as_str(), "2026-12-23");
        assert_eq!(data.milestones[3].title, "Plan a weekend away");
        assert_eq!(data.milestones[3].goal_id, relationship.id);
        assert_eq!(data.milestones[3].due_date.as_ref().unwrap().as_str(), "2026-12-26");
        assert_eq!(
            data.milestones[3].completed_at,
            Some(timestamp_for(&DateKey::new("2026-12-26").unwrap(), 600.0))
        );
        assert!(data.milestones[..3].iter().all(|milestone| milestone.completed_at.is_none()));

        assert_eq!(data.tasks.len(), 9);
        let task_titles: Vec<&str> = data.tasks.iter().map(|task| task.title.as_str()).collect();
        assert_eq!(
            task_titles,
            vec![
                "Configuring GitHub Copilot and Stripe tax settings",
                "Backtest PMT strategy v2",
                "Draft the season plan",
                "Backtest PMT strategy v3",
                "Review research milestones",
                "Weekly review",
                "Morning run",
                "Plan date night",
                "Submit PMT trial paperwork",
            ]
        );
        let configure = &data.tasks[0];
        assert_eq!(configure.goal_id, Some(data.goals[5].id));
        assert_eq!(configure.estimated_minutes, Some(60));
        assert_eq!(configure.planned_for.as_ref(), Some(&today()));
        assert_eq!(configure.planned_order, Some(0));

        let backtest_v2 = &data.tasks[1];
        assert_eq!(backtest_v2.goal_id, Some(backtest.id));
        assert_eq!(backtest_v2.estimated_minutes, Some(90));
        assert_eq!(backtest_v2.planned_for.as_ref().unwrap().as_str(), "2026-12-21");
        assert_eq!(backtest_v2.planned_order, Some(0));

        let draft_plan = &data.tasks[2];
        assert_eq!(draft_plan.goal_id, Some(research.id));
        assert_eq!(draft_plan.estimated_minutes, Some(60));
        assert_eq!(draft_plan.planned_for.as_ref().unwrap().as_str(), "2026-12-22");
        assert_eq!(draft_plan.completed_at, Some(timestamp_for(&DateKey::new("2026-12-22").unwrap(), 900.0)));

        let backtest_v3 = &data.tasks[3];
        assert_eq!(backtest_v3.milestone_id, Some(data.milestones[1].id));
        assert_eq!(backtest_v3.order, 1);
        assert_eq!(backtest_v3.planned_for.as_ref().unwrap().as_str(), "2026-12-23");

        let review = &data.tasks[4];
        assert_eq!(review.goal_id, Some(research.id));
        assert_eq!(review.order, 1);
        assert_eq!(review.planned_for.as_ref().unwrap().as_str(), "2026-12-24");

        let weekly_review = &data.tasks[5];
        assert_eq!(weekly_review.goal_id, Some(data.goals[4].id));
        assert_eq!(weekly_review.estimated_minutes, Some(45));
        assert_eq!(weekly_review.planned_for.as_ref().unwrap().as_str(), "2026-12-25");

        let morning_run = &data.tasks[6];
        assert_eq!(morning_run.goal_id, Some(data.goals[6].id));
        assert!(morning_run.is_habit);
        assert_eq!(morning_run.planned_order, Some(1));

        let date_night = &data.tasks[7];
        assert_eq!(date_night.goal_id, Some(relationship.id));
        assert_eq!(date_night.planned_for.as_ref().unwrap().as_str(), "2026-12-27");

        let paperwork = &data.tasks[8];
        assert_eq!(paperwork.goal_id, Some(parents_ok.id));
        assert_eq!(paperwork.milestone_id, Some(data.milestones[0].id));
        assert_eq!(paperwork.deadline.as_ref().unwrap().as_str(), "2026-12-25");
        assert_eq!(paperwork.planned_for, None);

        assert_eq!(data.subtasks.len(), 4);
        let subtask_summary: Vec<(TaskId, &str, u32)> = data
            .subtasks
            .iter()
            .map(|subtask| (subtask.task_id, subtask.title.as_str(), subtask.order))
            .collect();
        assert_eq!(
            subtask_summary,
            vec![
                (configure.id, "Enable Copilot billing", 0),
                (configure.id, "Add Stripe tax rates", 1),
                (backtest_v2.id, "Collect historical price data", 0),
                (backtest_v2.id, "Run the backtest grid", 1),
            ]
        );
        assert!(data
            .subtasks
            .iter()
            .all(|subtask| subtask.completed_at.is_none() && subtask.block_id.is_none()));

        assert_eq!(data.blocks.len(), 11);
        let block_titles: Vec<&str> = data.blocks.iter().map(|block| block.title.as_str()).collect();
        assert_eq!(
            block_titles,
            vec![
                "Deep work",
                "lunch",
                "Backtest PMT strategy v2",
                "Draft the season plan",
                "Dinner at Aziza (4 people)",
                "Reservation at Aziza",
                "check fantasy waivers",
                "Backtest PMT strategy v3",
                "Review research milestones",
                "Weekly review",
                "Winter break",
            ]
        );
        let monday = DateKey::new("2026-12-21").unwrap();
        let tuesday = DateKey::new("2026-12-22").unwrap();
        let wednesday = DateKey::new("2026-12-23").unwrap();
        let thursday = DateKey::new("2026-12-24").unwrap();
        let friday = DateKey::new("2026-12-25").unwrap();

        let deep_work = &data.blocks[0];
        assert_eq!(deep_work.block_type, BlockType::Protected);
        assert_eq!(
            deep_work.notes,
            "Protected mornings for the work that moves the season forward."
        );
        assert_eq!(deep_work.start_time, timestamp_for(&monday, 540.0));
        assert_eq!(deep_work.end_time, timestamp_for(&monday, 660.0));
        assert_eq!(deep_work.goal_id, Some(research.id));
        assert_eq!(deep_work.recurrence.as_deref(), Some("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"));
        assert!(!deep_work.excluded_from_focus_score);

        let lunch = &data.blocks[1];
        assert_eq!(lunch.block_type, BlockType::Event);
        assert_eq!(lunch.start_time, timestamp_for(&monday, 675.0));
        assert_eq!(lunch.end_time, timestamp_for(&monday, 750.0));
        assert_eq!(lunch.recurrence.as_deref(), Some("FREQ=DAILY"));
        assert!(lunch.excluded_from_focus_score);

        let backtest_block = &data.blocks[2];
        assert_eq!(backtest_block.task_id, Some(backtest_v2.id));
        assert_eq!(backtest_block.goal_id, Some(backtest.id));
        assert_eq!(backtest_block.start_time, timestamp_for(&monday, 780.0));
        assert_eq!(backtest_block.end_time, timestamp_for(&monday, 870.0));

        let draft_block = &data.blocks[3];
        assert_eq!(draft_block.task_id, Some(draft_plan.id));
        assert_eq!(draft_block.goal_id, Some(research.id));
        assert!(draft_block.is_completed);
        assert_eq!(draft_block.start_time, timestamp_for(&tuesday, 840.0));
        assert_eq!(draft_block.end_time, timestamp_for(&tuesday, 900.0));

        assert_eq!(data.blocks[4].title, "Dinner at Aziza (4 people)");
        assert_eq!(data.blocks[4].start_time, timestamp_for(&tuesday, 1095.0));
        assert_eq!(data.blocks[4].end_time, timestamp_for(&tuesday, 1215.0));
        assert!(data.blocks[4].excluded_from_focus_score);
        assert_eq!(data.blocks[5].title, "Reservation at Aziza");
        assert_eq!(data.blocks[5].end_time, timestamp_for(&tuesday, 1155.0));
        assert_eq!(data.blocks[6].title, "check fantasy waivers");
        assert_eq!(data.blocks[6].goal_id, Some(data.goals[6].id));
        assert_eq!(data.blocks[6].task_id, None);
        assert_eq!(data.blocks[7].task_id, Some(backtest_v3.id));
        assert_eq!(data.blocks[7].start_time, timestamp_for(&wednesday, 780.0));
        assert_eq!(data.blocks[8].task_id, Some(review.id));
        assert_eq!(data.blocks[8].start_time, timestamp_for(&thursday, 780.0));
        assert_eq!(data.blocks[9].task_id, Some(weekly_review.id));
        assert_eq!(data.blocks[9].start_time, timestamp_for(&friday, 900.0));
        assert_eq!(data.blocks[9].end_time, timestamp_for(&friday, 945.0));

        let winter_break = &data.blocks[10];
        assert_eq!(winter_break.block_type, BlockType::Event);
        assert!(winter_break.is_all_day);
        assert!(winter_break.excluded_from_focus_score);
        assert_eq!(winter_break.start_time, timestamp_for(&friday, 0.0));
        assert_eq!(winter_break.end_time, timestamp_for(&DateKey::new("2026-12-26").unwrap(), 0.0));
        assert_eq!(winter_break.goal_id, None);

        assert_eq!(data.focus_sessions.len(), 1);
        let session = &data.focus_sessions[0];
        assert_eq!(session.block_id, Some(draft_block.id));
        assert_eq!(session.task_id, Some(draft_plan.id));
        assert_eq!(session.status, FocusSessionStatus::Ended);
        assert_eq!(session.started_at, timestamp_for(&tuesday, 840.0));
        assert_eq!(session.planned_duration_ms, Some(3_600_000));
        assert!(session.pauses.is_empty());
        assert_eq!(session.ended_at, Some(timestamp_for(&tuesday, 890.0)));
        assert_eq!(session.actual_focus_duration_ms, Some(3_000_000));
        assert_eq!(session.focus_quality, Some(83));
        assert_eq!(session.label.as_deref(), Some("Draft the season plan"));
        assert_eq!(session.summary_dismissed_at, Some(timestamp_for(&tuesday, 890.0)));
        assert_eq!(session.pomodoro, None);
        assert_eq!(session.duration_offset_ms, 0);
        assert!(!session.block_end_dismissed);

        assert_eq!(data.journal_entries.len(), 1);
        let entry = &data.journal_entries[0];
        assert_eq!(entry.body, "Season kickoff: protect the mornings and ship the calendar.");
        assert_eq!(entry.date, today());
        assert_eq!(entry.kind, JournalEntryKind::Note);
        assert_eq!(entry.created_at, created_at);
        assert_eq!(entry.format, JournalEntryFormat::Plain);
        assert_eq!(entry.source, JournalEntrySource::Local);
        assert_eq!(entry.updated_at, None);

        assert_eq!(to_date_key(DateKey::new("2026-12-26").unwrap().to_naive_date()).as_str(), "2026-12-26");
    }

    #[test]
    fn seed_ids_are_uuid_v4_and_unique_per_call() {
        let first = create_sample_data(&today(), &now());
        let second = create_sample_data(&today(), &now());
        assert_ne!(first.season.id, second.season.id);
        assert_ne!(first.goals[0].id, second.goals[0].id);
        assert_ne!(first.tasks[0].id, second.tasks[0].id);
        assert_eq!(first.season.id.as_uuid().get_version_num(), 4);
    }

    #[test]
    fn seeds_and_persists_every_collection() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let data = seed_sample_data(&store, &today(), &now()).unwrap();
        assert_eq!(store.seasons.list().unwrap(), vec![data.season]);
        assert_eq!(store.goals.list().unwrap().len(), 7);
        assert_eq!(store.milestones.list().unwrap().len(), 4);
        assert_eq!(store.tasks.list().unwrap().len(), 9);
        assert_eq!(store.subtasks.list().unwrap().len(), 4);
        assert_eq!(store.blocks.list().unwrap().len(), 11);
        assert_eq!(store.focus_sessions.list().unwrap().len(), 1);
        assert_eq!(store.journal_entries.list().unwrap().len(), 1);
    }

    #[test]
    fn ensure_seeds_once_and_leaves_existing_data_alone() {
        let store = create_local_store(MemoryStorageAdapter::new());
        assert!(ensure_sample_data(&store, &today(), &now()).unwrap());
        assert!(!ensure_sample_data(&store, &today(), &now()).unwrap());
        assert_eq!(store.goals.list().unwrap().len(), 7);
        assert_eq!(store.milestones.list().unwrap().len(), 4);
        assert_eq!(store.blocks.list().unwrap().len(), 11);
        assert_eq!(store.seasons.list().unwrap().len(), 1);

        store.seasons.clear().unwrap();
        store.goals.clear().unwrap();
        assert!(!ensure_sample_data(&store, &today(), &now()).unwrap());
        assert!(store.goals.list().unwrap().is_empty());
        assert_eq!(store.blocks.list().unwrap().len(), 11);
    }

    struct FlakyAdapter {
        inner: MemoryStorageAdapter,
        fail_next_block: AtomicBool,
    }

    impl StorageAdapter for FlakyAdapter {
        fn get(&self, collection: CollectionName, id: &str) -> Result<Option<Value>> {
            self.inner.get(collection, id)
        }

        fn put(&self, collection: CollectionName, id: &str, value: &Value) -> Result<()> {
            if collection == CollectionName::Blocks
                && self.fail_next_block.swap(false, Ordering::SeqCst)
            {
                return Err(crate::error::CoreError::io("disk full"));
            }
            self.inner.put(collection, id, value)
        }

        fn delete(&self, collection: CollectionName, id: &str) -> Result<()> {
            self.inner.delete(collection, id)
        }

        fn list(&self, collection: CollectionName) -> Result<Vec<Value>> {
            self.inner.list(collection)
        }

        fn clear(&self, collection: CollectionName) -> Result<()> {
            self.inner.clear(collection)
        }
    }

    struct SlowAdapter {
        inner: MemoryStorageAdapter,
    }

    impl StorageAdapter for SlowAdapter {
        fn get(&self, collection: CollectionName, id: &str) -> Result<Option<Value>> {
            std::thread::sleep(std::time::Duration::from_millis(5));
            self.inner.get(collection, id)
        }

        fn put(&self, collection: CollectionName, id: &str, value: &Value) -> Result<()> {
            std::thread::sleep(std::time::Duration::from_millis(5));
            self.inner.put(collection, id, value)
        }

        fn delete(&self, collection: CollectionName, id: &str) -> Result<()> {
            self.inner.delete(collection, id)
        }

        fn list(&self, collection: CollectionName) -> Result<Vec<Value>> {
            std::thread::sleep(std::time::Duration::from_millis(5));
            self.inner.list(collection)
        }

        fn clear(&self, collection: CollectionName) -> Result<()> {
            self.inner.clear(collection)
        }
    }

    #[test]
    fn ensure_sample_data_seeds_once_under_concurrent_callers() {
        let store = Arc::new(create_local_store(SlowAdapter {
            inner: MemoryStorageAdapter::new(),
        }));
        let barrier = Arc::new(std::sync::Barrier::new(2));
        let handles: Vec<_> = (0..2)
            .map(|_| {
                let store = Arc::clone(&store);
                let barrier = Arc::clone(&barrier);
                std::thread::spawn(move || {
                    barrier.wait();
                    ensure_sample_data(&store, &today(), &now()).unwrap()
                })
            })
            .collect();
        let results: Vec<bool> = handles.into_iter().map(|handle| handle.join().unwrap()).collect();
        assert_eq!(results.iter().filter(|seeded| **seeded).count(), 1);
        assert_eq!(store.seasons.list().unwrap().len(), 1);
        assert_eq!(store.goals.list().unwrap().len(), 7);
        assert_eq!(store.tasks.list().unwrap().len(), 9);
        assert_eq!(store.blocks.list().unwrap().len(), 11);
    }

    #[test]
    fn rolls_back_a_failed_seed_so_the_next_attempt_can_retry() {
        let adapter = Arc::new(FlakyAdapter {
            inner: MemoryStorageAdapter::new(),
            fail_next_block: AtomicBool::new(true),
        });
        let store = LocalStore::new(adapter);
        let error = seed_sample_data(&store, &today(), &now()).unwrap_err();
        assert!(error.to_string().contains("disk full"));
        assert!(store.seasons.list().unwrap().is_empty());
        assert!(store.goals.list().unwrap().is_empty());
        assert!(store.blocks.list().unwrap().is_empty());
        assert!(ensure_sample_data(&store, &today(), &now()).unwrap());
        assert_eq!(store.blocks.list().unwrap().len(), 11);
    }
}
