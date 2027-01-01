//! Tests for the ported coach core: compass, loops, reports, kickoff and the LLM provider.
//! Fixtures mirror `packages/core/src/{compass,loops,reports,kickoff}.test.ts`.

use serde_json::Value;
use sf_core::*;
use std::io::{Read, Write};
use std::sync::Arc;

fn dk(value: &str) -> DateKey {
    DateKey::new(value).unwrap()
}

fn ts(day: &str, minutes: f64) -> Timestamp {
    timestamp_for(&dk(day), minutes)
}

fn store_in(dir: &tempfile::TempDir) -> LocalStore {
    let adapter = Arc::new(JsonFileStorageAdapter::from_path(dir.path().join("store.json")));
    LocalStore::new(adapter)
}

fn block(title: &str, day: &str, start: f64, end: f64, goal_id: Option<GoalId>, rating: Option<EnergyRating>) -> Block {
    let mut b = create_block(CreateBlockInput {
        title: title.into(),
        date_key: dk(day),
        start_minutes: start,
        end_minutes: end,
        goal_id,
        is_completed: true,
        ..Default::default()
    });
    b.energy_rating = rating;
    b
}

fn goal(name: &str, kind: GoalKind) -> Goal {
    Goal {
        id: GoalId::new(),
        name: name.into(),
        kind,
        color: "blue".into(),
        icon: "target".into(),
        archived: false,
        completed_at: None,
        order: 0,
        created_at: ts("2026-12-20", 0.0),
    }
}

#[test]
fn energy_insights_rank_patterns_and_distribution() {
    let writing = goal("Writing", GoalKind::Season);
    let admin = goal("Admin", GoalKind::Support);
    let blocks = vec![
        block("Deep work", "2026-12-28", 540.0, 630.0, Some(writing.id), Some(EnergyRating::Energizing)),
        block("Email", "2026-12-28", 840.0, 960.0, Some(admin.id), Some(EnergyRating::Draining)),
        block("Deep work", "2026-12-27", 600.0, 660.0, Some(writing.id), Some(EnergyRating::Energizing)),
        block("Admin sync", "2026-12-26", 900.0, 960.0, Some(admin.id), Some(EnergyRating::Draining)),
        block("Old energizer", "2026-11-01", 540.0, 600.0, None, Some(EnergyRating::Energizing)),
    ];
    let insights = compute_energy_insights(&EnergyInsightInput {
        blocks: &blocks,
        focus_sessions: &[],
        goals: &[writing.clone(), admin.clone()],
        tasks: &[],
        today_key: dk("2026-12-29"),
        range_days: None,
    });
    assert_eq!(insights.energizers, vec!["Deep work".to_string()]);
    assert_eq!(insights.drainers, vec!["Admin sync".to_string(), "Email".to_string()]);
    assert!(insights.patterns.iter().any(|p| p.kind == EnergyPatternKind::Consistency && p.claim.contains("Deep work")));
    assert!(insights.patterns.iter().any(|p| p.kind == EnergyPatternKind::Contrast && p.claim.contains("Writing")));
    assert!(insights.patterns.iter().any(|p| p.kind == EnergyPatternKind::Timing && p.claim == "Mornings give you energy"));
    // Contrast, consistency and both timing patterns fill the four-pattern cap first.
    assert_eq!(insights.patterns.len(), 4);
    assert!(insights.patterns.iter().any(|p| p.kind == EnergyPatternKind::Timing && p.claim == "Afternoons drain you"));
    assert_eq!(insights.counts, EnergyCounts { energizing: 2, draining: 2, total: 4 });
    assert_eq!(insights.time_distribution[0].goal_name, "Admin");
    assert_eq!(insights.time_distribution[0].minutes, 180);
    assert_eq!(insights.time_distribution[1].goal_name, "Writing");
    assert_eq!(insights.time_distribution[1].minutes, 150);
}

#[test]
fn energy_insights_detect_longer_blocks_draining_without_timing_skew() {
    let blocks = vec![
        block("Deep work", "2026-12-28", 9.0 * 60.0, 10.0 * 60.0, None, Some(EnergyRating::Energizing)),
        block("Deep work", "2026-12-27", 9.0 * 60.0, 10.0 * 60.0, None, Some(EnergyRating::Energizing)),
        block("Admin", "2026-12-28", 9.0 * 60.0, 11.0 * 60.0, None, Some(EnergyRating::Draining)),
        block("Admin", "2026-12-27", 9.0 * 60.0, 11.0 * 60.0, None, Some(EnergyRating::Draining)),
    ];
    let insights = compute_energy_insights(&EnergyInsightInput {
        blocks: &blocks,
        focus_sessions: &[],
        goals: &[],
        tasks: &[],
        today_key: dk("2026-12-29"),
        range_days: None,
    });
    assert!(insights.patterns.iter().any(|p| p.kind == EnergyPatternKind::Duration && p.claim == "Longer blocks drain you"));
}

#[test]
fn empty_energy_input_reports_no_data() {
    let insights = compute_energy_insights(&EnergyInsightInput {
        blocks: &[],
        focus_sessions: &[],
        goals: &[],
        tasks: &[],
        today_key: dk("2026-12-29"),
        range_days: None,
    });
    assert!(!insights.has_data);
    assert_eq!(insights.counts.total, 0);
}

#[test]
fn compass_assessment_and_recommendation_settlement() {
    let dir = tempfile::tempdir().unwrap();
    let store = store_in(&dir);
    let now = ts("2026-12-29", 600.0);
    let g = goal("Ship calendar", GoalKind::Season);
    store.goals.save(&g).unwrap();
    let assessment = generate_compass_assessment(&store, &now).unwrap();
    assert_eq!(assessment.date.as_str(), "2026-12-29");
    assert_eq!(assessment.goal_lines.len(), 1);
    assert!(assessment.summary.contains("Most progress"));
    let actions: Vec<CompassActionType> = assessment.recommendations.iter().map(|r| r.action_type).collect();
    assert!(actions.contains(&CompassActionType::AddTask));
    assert!(actions.contains(&CompassActionType::CaptureReflection));
    assert!(actions.contains(&CompassActionType::Other));

    let add = assessment.recommendations.iter().find(|r| r.action_type == CompassActionType::AddTask).unwrap();
    let result = apply_compass_recommendation(&store, &assessment.id.to_string(), &add.id.to_string(), &now).unwrap();
    assert!(result.applied);
    assert_eq!(result.message, "Added “First step for Ship calendar” to your tasks.");
    let again = apply_compass_recommendation(&store, &assessment.id.to_string(), &add.id.to_string(), &now).unwrap();
    assert!(!again.applied);
    assert_eq!(again.message, "This step was already settled.");

    let reflection = assessment.recommendations.iter().find(|r| r.action_type == CompassActionType::CaptureReflection).unwrap();
    let answered = answer_compass_recommendation(&store, &assessment.id.to_string(), &reflection.id.to_string(), "Walking helps.", &now).unwrap();
    assert!(answered.applied);
    assert_eq!(answered.message, "Reflection saved to your Journal.");
    let entries = store.journal_entries.list().unwrap();
    assert_eq!(entries[0].body, "Walking helps.");
    assert_eq!(entries[0].kind, JournalEntryKind::Reflection);

    let dismissed = dismiss_compass_recommendation(&store, &assessment.id.to_string(), &add.id.to_string(), Some("later"), &now).unwrap().unwrap();
    assert_eq!(dismissed.recommendations.iter().find(|r| r.id == add.id).unwrap().status, CompassRecommendationStatus::Dismissed);
    assert_eq!(latest_compass_assessment(&store).unwrap().unwrap().id, assessment.id);
}

#[test]
fn compass_schedule_recommendation_creates_block_and_reset_is_protected() {
    let dir = tempfile::tempdir().unwrap();
    let store = store_in(&dir);
    let now = ts("2026-12-29", 600.0);
    let task = create_task(CreateTaskInput { title: "Draft memo".into(), estimated_minutes: Some(45), now: Some(now.clone()), ..Default::default() });
    store.tasks.save(&task).unwrap();
    let mut draining = block("Email", "2026-12-30", 840.0, 900.0, None, Some(EnergyRating::Draining));
    draining.is_completed = false;
    store.blocks.save(&draining).unwrap();
    let assessment = generate_compass_assessment(&store, &now).unwrap();
    let schedule = assessment.recommendations.iter().find(|r| r.action_type == CompassActionType::ScheduleTask).unwrap();
    let result = apply_compass_recommendation(&store, &assessment.id.to_string(), &schedule.id.to_string(), &now).unwrap();
    assert_eq!(result.message, "Scheduled “Draft memo” on 2026-12-30.");
    let edit = assessment.recommendations.iter().find(|r| r.action_type == CompassActionType::EditBlock).unwrap();
    let result = apply_compass_recommendation(&store, &assessment.id.to_string(), &edit.id.to_string(), &now).unwrap();
    assert_eq!(result.message, "Added “Reset” on 2026-12-30 at 15:00.");
    let reset = store.blocks.list().unwrap().into_iter().find(|b| b.title == "Reset").unwrap();
    assert_eq!(reset.block_type, BlockType::Protected);
    assert!(reset.excluded_from_focus_score);
}

#[test]
fn loops_templates_labels_and_due_times() {
    assert_eq!(LOOP_TEMPLATES.len(), 5);
    let now = ts("2026-12-29", 600.0);
    let morning = create_loop_from_template("morning-brief", &now).unwrap();
    assert_eq!(loop_schedule_label(&morning), "Every weekday at 07:45");
    assert!(create_loop_from_template("missing", &now).is_err());
    let custom = create_custom_loop(
        CreateCustomLoopInput {
            name: "Evening wrap".into(),
            schedule: Some(LoopSchedule::Weekly),
            time: Some("18:00".into()),
            weekdays: Some(vec![1, 3, 5]),
            description: None,
            instructions: None,
            enabled: None,
        },
        &now,
    )
    .unwrap();
    assert_eq!(loop_schedule_label(&custom), "Every Monday, Wednesday, Friday at 18:00");
    // 2026-12-28 is a Monday.
    assert!(!is_loop_due(&morning, &ts("2026-12-28", 7.0 * 60.0 + 44.0)));
    assert!(is_loop_due(&morning, &ts("2026-12-28", 7.0 * 60.0 + 45.0)));
    assert!(!is_loop_due(&morning, &ts("2026-12-27", 8.0 * 60.0)));
    let mut disabled = morning.clone();
    disabled.enabled = false;
    assert!(!is_loop_due(&disabled, &ts("2026-12-28", 8.0 * 60.0)));
    let mut ran_today = morning.clone();
    ran_today.last_run_at = Some(ts("2026-12-28", 7.0 * 60.0 + 50.0));
    assert!(!is_loop_due(&ran_today, &ts("2026-12-28", 9.0 * 60.0)));
    ran_today.last_run_at = Some(ts("2026-12-25", 7.0 * 60.0 + 50.0));
    assert!(is_loop_due(&ran_today, &ts("2026-12-28", 9.0 * 60.0)));
}

#[test]
fn loop_run_writes_run_thread_and_last_run_at() {
    let dir = tempfile::tempdir().unwrap();
    let store = store_in(&dir);
    let now = ts("2026-12-29", 600.0);
    let task = create_task(CreateTaskInput { title: "Write spec".into(), now: Some(now.clone()), ..Default::default() });
    store.tasks.save(&task).unwrap();
    let loop_ = create_loop_from_template("never-miss-a-task", &now).unwrap();
    store.loops.save(&loop_).unwrap();
    let result = run_loop_in_store(&store, &loop_.id, &now).unwrap();
    assert_eq!(result.run.status, LoopRunStatus::Ok);
    assert_eq!(result.run.summary, "1 open task:\n• Write spec");
    assert_eq!(result.thread.as_ref().unwrap().kind, CoachThreadKind::Loop);
    assert_eq!(result.message.as_ref().unwrap().body, result.run.summary);
    assert_eq!(result.loop_.last_run_at, Some(now.clone()));
    assert_eq!(list_loop_runs(&store, Some(&loop_.id)).unwrap().len(), 1);
    delete_loop(&store, &loop_.id).unwrap();
    assert!(store.loop_runs.list().unwrap().is_empty());
    assert!(store.coach_threads.list().unwrap().is_empty());
}

#[test]
fn loop_summaries_for_each_template() {
    let dir = tempfile::tempdir().unwrap();
    let store = store_in(&dir);
    let now = ts("2026-12-29", 600.0);
    let ctx = load_coach_context_at(&store, &now).unwrap();
    let custom = create_custom_loop(
        CreateCustomLoopInput { name: "Custom".into(), instructions: Some("Check in".into()), description: None, schedule: None, time: None, weekdays: None, enabled: None },
        &now,
    )
    .unwrap();
    assert_eq!(build_loop_summary(&custom, &ctx).status, LoopSummaryStatus::SkippedEmpty);
    let ctx = {
        let mut c = ctx;
        let mut open = block("Plan", "2026-12-29", 540.0, 600.0, None, None);
        open.is_completed = false;
        c.blocks = vec![open];
        c
    };
    let custom_summary = build_loop_summary(&custom, &ctx);
    assert_eq!(custom_summary.summary, "Custom loop: Check in\nToday: 1 open block, 0 open tasks.");
    let brief = build_loop_summary(&create_loop_from_template("morning-brief", &now).unwrap(), &ctx);
    assert_eq!(brief.summary, "Today: 1 open block and 0 planned tasks.\n• 09:00 Plan\nProtect your first block: “Plan”.");
    let wrap = build_loop_summary(&create_loop_from_template("daily-wrap", &now).unwrap(), &ctx);
    assert_eq!(wrap.status, LoopSummaryStatus::Ok);
    assert!(wrap.summary.starts_with("Today: 0 done, 1 still open."));
}

#[test]
fn meeting_analysis_finds_speakers_decisions_actions_and_risks() {
    let transcript = "Alex: Let's kick off. We decided to ship Friday.\nJamie: I'll send the recap. Great progress this week.\nAlex: I'm blocked on the budget.\n";
    let analysis = analyze_meeting_transcript(transcript);
    // "Let's kick off." matches the action-item phrases, as it does in the TypeScript analyzer.
    assert_eq!(analysis.summary, "2 speakers, 3 turns, 2 action items, 1 decision.");
    assert_eq!(analysis.action_items[1].text, "I'll send the recap.");
    assert!(analysis.went_well.contains(&"We decided to ship Friday.".to_string()));
    assert!(analysis.not_well.contains(&"I'm blocked on the budget.".to_string()));
    assert_eq!(analysis.metrics["speakers"], serde_json::json!(2));
    assert_eq!(analysis.recommendations[0], "Turn the 2 action items into blocks before your next meeting.");
}

#[test]
fn meeting_analysis_without_speakers_uses_lines_and_fallbacks() {
    let analysis = analyze_meeting_transcript("- Great call everyone.\n- Thanks for the update.");
    assert_eq!(analysis.summary, "2 lines, 0 action items, 0 decisions.");
    assert_eq!(analysis.went_well, vec!["Great call everyone.".to_string(), "Thanks for the update.".to_string()]);
    assert_eq!(analysis.not_well, vec!["No blockers or concerns were raised in the transcript.".to_string()]);
}

#[test]
fn writing_analysis_measures_length_hedges_passive_and_asks() {
    let text = "Hi team,\n\nCan you review the draft by Friday? It has 3 numbers and just maybe a couple of hedges that were written carefully and was reviewed.\n\nThanks, Sam";
    let analysis = analyze_writing_document(text);
    assert_eq!(analysis.metrics["hedges"], serde_json::json!(2));
    assert_eq!(analysis.metrics["passive"], serde_json::json!(2));
    assert_eq!(analysis.metrics["numbers"], serde_json::json!(1));
    assert_eq!(analysis.metrics["bullets"], serde_json::json!(0));
    assert!(analysis.went_well.contains(&"The ask is clear in the first two sentences.".to_string()));
    assert!(analysis.not_well.iter().any(|line| line.contains("2 hedging words weaken the message")));
    assert!(analysis.not_well.iter().any(|line| line == "2 passive constructions make the message feel indirect."));
}

#[test]
fn writing_analysis_flags_a_late_ask_and_long_sentences() {
    let long = "This sentence is deliberately very long and keeps going with many words in a row without stopping so that it lands far above twenty words total in length for the reader today.";
    let text = format!("Here is an update on the project with several details and context that run on for a while before the ask arrives and keeps the reader waiting through the entire paragraph before any request appears at all. {long} It covers design and engineering. {long} Could you approve it?");
    let analysis = analyze_writing_document(&text);
    assert!(analysis.not_well.contains(&"The ask appears late — put it in the first two sentences.".to_string()));
    assert!(analysis.recommendations.contains(&"Move the ask to the first two sentences.".to_string()));
    assert!(analysis.not_well.iter().any(|line| line.starts_with("Sentences average")));
    assert_eq!(analyze_report(ReportKind::Meeting, "Alex: hello").metrics["lines"], serde_json::json!(1));
}

#[test]
fn report_ingest_grades_targets_and_links_action_items() {
    let dir = tempfile::tempdir().unwrap();
    let store = store_in(&dir);
    let now = ts("2026-12-29", 600.0);
    let inbox = goal("Inbox", GoalKind::Inbox);
    store.goals.save(&inbox).unwrap();
    let target = create_coach_target(
        &store,
        CreateCoachTargetInput { label: "Ask".into(), detail: None, source: CoachTargetSource::WritingReport, now: Some(now.clone()) },
    )
    .unwrap();
    let result = ingest_report(
        &store,
        ReportIngestInput {
            kind: ReportKind::Writing,
            provider_id: None,
            text: Some("Can you review this draft by Friday? It is 12% shorter.".into()),
            title: None,
            occurred_at: None,
            now: Some(now.clone()),
        },
    )
    .unwrap();
    assert_eq!(result.report.title, "Writing review · 2026-12-29");
    assert_eq!(result.report.source_label, "Pasted document");
    assert_eq!(result.notice.notice_type, NoticeType::WritingReport);
    assert_eq!(result.notice.route.as_deref(), Some(format!("/coach?report={}", result.report.id).as_str()));
    assert_eq!(result.report.target_grades.len(), 1);
    assert_eq!(result.report.target_grades[0].score, 5);
    let target = store.coach_targets.get(&target.id.to_string()).unwrap().unwrap();
    assert_eq!(target_average(&target.grades), Some(5.0));
    assert_eq!(target_summary(&target), "5.0 average over 1 writing report");

    let meeting = ingest_report(
        &store,
        ReportIngestInput {
            kind: ReportKind::Meeting,
            provider_id: None,
            text: Some("Alex: I'll send the deck. We decided to launch.".into()),
            title: None,
            occurred_at: None,
            now: Some(now.clone()),
        },
    )
    .unwrap();
    let item_id = meeting.report.action_items[0].id.clone();
    let added = add_report_action_item_as_task(&store, &meeting.report.id, &item_id, &now).unwrap();
    assert_eq!(added.task.title, "I'll send the deck.");
    assert_eq!(added.task.goal_id, Some(inbox.id.clone()));
    assert_eq!(added.report.action_items[0].task_id, Some(added.task.id));
    let again = add_report_action_item_as_task(&store, &meeting.report.id, &item_id, &now).unwrap();
    assert_eq!(again.task.id, added.task.id);
    assert_eq!(store.tasks.list().unwrap().len(), 1);

    let unread = mark_report_notice_read(&store, &meeting.report.id.to_string(), &now).unwrap().unwrap();
    assert_eq!(unread.read_at, Some(now.clone()));
    assert!(mark_report_notice_read(&store, &meeting.report.id.to_string(), &now).unwrap().is_none());
    let external = ingest_report(
        &store,
        ReportIngestInput { kind: ReportKind::Meeting, provider_id: Some(ReportSource::Fathom), text: Some("x".into()), title: None, occurred_at: None, now: Some(now.clone()) },
    );
    assert!(external.unwrap_err().to_string().contains("Fathom isn't connected yet"));
}

#[test]
fn weekly_and_season_reports_and_target_lifecycle() {
    let dir = tempfile::tempdir().unwrap();
    let store = store_in(&dir);
    let now = ts("2026-12-29", 600.0);
    let weekly = create_weekly_report(
        &store,
        WeeklyReportInput {
            date_key: dk("2026-12-29"),
            summary: "A steady week.".into(),
            went_well: vec![],
            not_well: vec![],
            recommendations: vec![],
            raw_text: None,
            now: Some(now.clone()),
        },
    )
    .unwrap();
    assert_eq!(weekly.report.title, "Weekly report · 2026-12-29");
    assert_eq!(weekly.notice.notice_type, NoticeType::WeeklyReport);
    let season = create_season_report(
        &store,
        SeasonReportInput {
            season_name: "Winter 2026".into(),
            summary: "Wrapped.".into(),
            went_well: vec![],
            not_well: vec![],
            recommendations: vec![],
            now: Some(now.clone()),
        },
    )
    .unwrap();
    assert_eq!(season.notice.notice_type, NoticeType::SeasonReport);
    assert_eq!(list_reports(&store).unwrap().len(), 2);
    let target = create_coach_target(
        &store,
        CreateCoachTargetInput { label: "Questions".into(), detail: None, source: CoachTargetSource::MeetingReport, now: Some(now.clone()) },
    )
    .unwrap();
    assert_eq!(target_summary(&target), "Not graded yet");
    let archived = archive_coach_target(&store, &target.id, &now).unwrap().unwrap();
    assert_eq!(archived.status, CoachTargetStatus::Ended);
    assert_eq!(archived.ended_at, Some(now));
    assert_eq!(report_kind_label(ReportKind::Season), "Season report");
    assert_eq!(coaching_loop_source_for(ReportKind::Weekly), None);
}

#[test]
fn kickoff_runs_from_welcome_to_completion() {
    let dir = tempfile::tempdir().unwrap();
    let store = store_in(&dir);
    let now = ts("2026-12-29", 600.0);
    assert_eq!(kickoff_cta_label(get_coach_kickoff(&store).unwrap().status), Some("Kick off your Season"));
    let started = start_kickoff(&store, &now).unwrap();
    assert_eq!(started.kickoff.status, CoachKickoffStatus::InProgress);
    assert_eq!(started.kickoff.step, 1);
    assert_eq!(started.messages.len(), 2);
    let again = start_kickoff(&store, &now).unwrap();
    assert_eq!(again.thread.id, started.thread.id);

    let first = answer_kickoff_question(&store, AnswerKickoffInput { step: 1, answer: Some("Shipping".into()), skip: false, now: Some(now.clone()) }).unwrap();
    assert_eq!(first.kickoff.step, 2);
    assert_eq!(first.kickoff.answers.get("seasonFocus").map(String::as_str), Some("Shipping"));
    let memory = list_coach_memory(&store).unwrap();
    assert_eq!(memory.len(), 1);
    assert_eq!(memory[0].kind, CoachMemoryKind::Preference);
    assert_eq!(memory[0].question_key.as_deref(), Some("seasonFocus"));

    let second = answer_kickoff_question(&store, AnswerKickoffInput { step: 2, answer: None, skip: true, now: Some(now.clone()) }).unwrap();
    assert_eq!(second.kickoff.step, 3);
    assert_eq!(second.messages[0].body, "Skip");
    assert_eq!(list_coach_memory(&store).unwrap().len(), 1);
    assert!(second.messages[1].body.starts_with("Thanks. Let’s plan the rest of today."));
    assert!(answer_kickoff_question(&store, AnswerKickoffInput { step: 4, answer: None, skip: false, now: Some(now.clone()) }).is_err());

    let planned = plan_today_kickoff(&store, PlanTodayKickoffInput { schedule_task_id: None, now: Some(now.clone()) }).unwrap();
    assert_eq!(planned.kickoff.step, 4);
    let done = complete_kickoff(&store, CompleteKickoffInput { include_daily_sync: Some(true), include_weekly_sync: Some(false), now: Some(now.clone()) }).unwrap();
    assert_eq!(done.kickoff.status, CoachKickoffStatus::Completed);
    assert_eq!(done.blocks.len(), 1);
    assert_eq!(done.blocks[0].title, "Daily Coach sync");
    assert_eq!(done.blocks[0].block_type, BlockType::Ritual);
    assert!(done.messages[0].body.contains("Your Coach syncs are on the calendar: Daily Coach sync on weekdays at 17:30, 15 minutes."));
    assert!(done.assessment.is_some());
    let syncs = ensure_coach_syncs_at(&store, &now).unwrap();
    assert_eq!(syncs[0].name, "Daily Coach sync");
    assert_eq!(syncs[1].enabled, false);
    let reopened = start_kickoff(&store, &now).unwrap();
    assert_eq!(reopened.thread.id, started.thread.id);
}

#[test]
fn kickoff_later_schedules_block_and_rejects_early_answers() {
    let dir = tempfile::tempdir().unwrap();
    let store = store_in(&dir);
    let now = ts("2026-12-29", 600.0);
    assert!(answer_kickoff_question(&store, AnswerKickoffInput { step: 1, answer: None, skip: false, now: Some(now.clone()) }).is_err());
    let later = schedule_kickoff_later(&store, &now).unwrap();
    assert_eq!(later.kickoff.status, CoachKickoffStatus::Later);
    assert_eq!(later.block.title, "Season kickoff");
    assert_eq!(later.block.block_type, BlockType::Event);
    assert_eq!(later.block.start_time, ts("2026-12-30", 9.0 * 60.0));
    let resumed = start_kickoff(&store, &now).unwrap();
    assert_eq!(resumed.kickoff.status, CoachKickoffStatus::InProgress);
    assert_eq!(kickoff_cta_label(resumed.kickoff.status), Some("Continue kickoff"));
    let done = complete_kickoff(&store, CompleteKickoffInput { include_daily_sync: None, include_weekly_sync: None, now: Some(now.clone()) }).unwrap();
    assert_eq!(done.blocks.len(), 2);
    let weekly = done.blocks.iter().find(|b| b.ritual == Some(Ritual::WeeklySync)).unwrap();
    assert_eq!(weekly.start_time, ts("2027-01-03", 20.0 * 60.0));
    let scheduled = store.blocks.get(&later.block.id.to_string()).unwrap().unwrap();
    assert!(scheduled.is_completed);
}

#[test]
fn system_prompt_lists_season_goals_blocks_tasks_and_memory() {
    let mut ctx = load_coach_context_at(&store_in(&tempfile::tempdir().unwrap()), &ts("2026-12-29", 600.0)).unwrap();
    let g = goal("Ship", GoalKind::Season);
    ctx.goals = vec![g.clone()];
    ctx.memory = vec![CoachMemoryEntry {
        id: CoachMemoryId::new(),
        question_key: None,
        text: "Early mornings".into(),
        kind: CoachMemoryKind::Preference,
        source: CoachMemorySource::Manual,
        created_at: ts("2026-12-29", 600.0),
        updated_at: None,
    }];
    let mut deep_work = block("Deep work", "2026-12-29", 540.0, 600.0, Some(g.id.clone()), None);
    deep_work.is_completed = false;
    ctx.blocks = vec![deep_work];
    ctx.tasks = vec![create_task(CreateTaskInput { title: "Draft".into(), now: Some(ts("2026-12-29", 600.0)), ..Default::default() })];
    let prompt = build_coach_system_prompt(&ctx);
    assert!(prompt.starts_with("You are the Superfocus coach for Friend. You are local-first and concise."));
    assert!(prompt.contains("Today is 2026-12-29."));
    assert!(prompt.contains("Goals:\n- Ship (season)"));
    assert!(prompt.contains("Today's open blocks:\n- 09:00 Deep work"));
    assert!(prompt.contains("Open tasks:\n- Draft"));
    assert!(prompt.contains("What you know about the user:\n- Early mornings"));
    assert!(prompt.contains("No active season."));
}

fn provider_settings(base_url: &str, model: &str, key: &str) -> CoachProviderSettings {
    CoachProviderSettings { mode: CoachProviderMode::OpenAiCompatible, base_url: base_url.into(), model: model.into(), api_key: key.into() }
}

#[test]
fn provider_validates_settings_before_sending() {
    let request = |settings| CoachProviderRequest { system: "s".into(), messages: vec![], settings, timeout_ms: Some(1_000) };
    assert_eq!(open_ai_compatible_complete(&request(provider_settings("", "", ""))).unwrap_err().to_string(), "Add an http(s) endpoint URL for your provider.");
    assert_eq!(open_ai_compatible_complete(&request(provider_settings("https://provider.test", "", ""))).unwrap_err().to_string(), "Add a model name for your provider.");
    assert!(provider_configured(&provider_settings("https://provider.test", "m", "")));
    assert!(!provider_configured(&CoachProviderSettings::default()));
}

#[test]
fn provider_posts_openai_request_and_reads_answer() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let handle = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut buffer = [0u8; 8192];
        let mut request = String::new();
        loop {
            let read = stream.read(&mut buffer).unwrap();
            request.push_str(&String::from_utf8_lossy(&buffer[..read]));
            if let Some(head_end) = request.find("\r\n\r\n") {
                let length = request
                    .lines()
                    .find_map(|line| line.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                    .unwrap_or(0);
                if request.len() >= head_end + 4 + length {
                    break;
                }
            }
        }
        let body = r#"{"choices":[{"message":{"content":"  From the model  "}}]}"#;
        write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        request
    });
    let answer = open_ai_compatible_complete(&CoachProviderRequest {
        system: "sys".into(),
        messages: vec![
            CoachProviderMessage { role: "user".into(), content: "hello".into(), images: vec![] },
            CoachProviderMessage { role: "user".into(), content: "see".into(), images: vec![("data:image/png;base64,AAAA".into(), "p.png".into())] },
        ],
        settings: provider_settings(&format!("http://127.0.0.1:{port}/v1/"), "coach-model", "test-key"),
        timeout_ms: Some(5_000),
    })
    .unwrap();
    assert_eq!(answer, "From the model");
    let request = handle.join().unwrap();
    assert!(request.starts_with("POST /v1/chat/completions HTTP/1.1"), "{request}");
    assert!(request.to_lowercase().contains("authorization: bearer test-key"), "{request}");
    let body: Value = serde_json::from_str(request.split("\r\n\r\n").nth(1).unwrap()).unwrap();
    assert_eq!(body["model"], "coach-model");
    assert_eq!(body["temperature"], 0.4);
    assert_eq!(body["messages"][0], serde_json::json!({"role": "system", "content": "sys"}));
    assert_eq!(body["messages"][1], serde_json::json!({"role": "user", "content": "hello"}));
    assert_eq!(body["messages"][2]["content"][1]["image_url"]["url"], "data:image/png;base64,AAAA");
}

#[test]
fn provider_reports_status_and_empty_answers() {
    for (status, body, expected) in [
        ("500 Internal Server Error", "nope", "Provider returned 500"),
        ("200 OK", r#"{"choices":[{"message":{"content":"   "}}]}"#, "Provider returned an empty answer."),
    ] {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buffer = [0u8; 8192];
            let mut request = Vec::new();
            loop {
                let read = stream.read(&mut buffer).unwrap();
                request.extend_from_slice(&buffer[..read]);
                if read == 0 {
                    break;
                }
                if let Some(head_end) = request.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&request[..head_end]).to_lowercase();
                    let length = head
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                        .unwrap_or(0);
                    if request.len() >= head_end + 4 + length {
                        break;
                    }
                }
            }
            write!(stream, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        });
        let error = open_ai_compatible_complete(&CoachProviderRequest {
            system: "s".into(),
            messages: vec![],
            settings: provider_settings(&format!("http://127.0.0.1:{port}"), "m", ""),
            timeout_ms: Some(5_000),
        })
        .unwrap_err();
        assert_eq!(error.to_string(), expected);
        handle.join().unwrap();
    }
}

// ---- Local replies, proposals and syncs (port of packages/core/src/coach.test.ts) ----

fn seeded() -> (tempfile::TempDir, LocalStore, Timestamp) {
    let dir = tempfile::tempdir().unwrap();
    let store = store_in(&dir);
    let now = ts("2026-12-26", 14.0 * 60.0);
    seed_sample_data(&store, &dk("2026-12-26"), &now).unwrap();
    (dir, store, now)
}

fn save_provider(store: &LocalStore, base_url: &str, model: &str, key: &str) {
    let mut settings = default_app_settings();
    settings.coach.provider = CoachProviderSettings {
        mode: CoachProviderMode::OpenAiCompatible,
        base_url: base_url.into(),
        model: model.into(),
        api_key: key.into(),
    };
    store.app_settings.save(&settings).unwrap();
}

#[test]
fn local_replies_answer_from_the_seeded_data() {
    let (_dir, store, now) = seeded();
    let ctx = load_coach_context_at(&store, &now).unwrap();
    let weekly = respond_locally(&ctx, "How's my week going?");
    assert_eq!(weekly.intent, "weeklySummary");
    assert!(weekly.body.contains("blocks this week"), "{}", weekly.body);
    assert_eq!(weekly.body, compute_weekly_summary(&ctx).text);

    add_coach_memory(&store, AddCoachMemoryInput { text: "Early morning".into(), question_key: Some("focusTime".into()), source: Some(CoachMemorySource::Answer), now: Some(now.clone()), ..Default::default() }).unwrap();
    let ctx = load_coach_context_at(&store, &now).unwrap();
    let plan = compute_daily_plan(&ctx);
    let next = respond_locally(&ctx, "What should I do first?");
    assert_eq!(next.intent, "nextUp");
    assert!(next.body.contains(&plan.next_up.unwrap().title), "{}", next.body);
    assert!(next.body.contains("early morning"), "{}", next.body);
}

#[test]
fn proposed_changes_apply_once_and_create_tasks() {
    let (_dir, store, now) = seeded();
    let ctx = load_coach_context_at(&store, &now).unwrap();
    let reply = respond_locally(&ctx, "Tell me what to change");
    assert_eq!(reply.intent, "proposeChange");
    let proposal = reply.proposal.clone().expect("proposal");
    let result = apply_coach_proposal(&store, &proposal, &now).unwrap();
    assert!(result.applied, "{}", result.message);
    if proposal.kind == CoachProposalKind::MoveBlock {
        let block = store.blocks.get(&result.block_id.unwrap().to_string()).unwrap().unwrap();
        assert!(block.start_time.as_str().starts_with("2026-12-27"), "{}", block.start_time);
    }
    let second = apply_coach_proposal(&store, &CoachProposal { status: CoachProposalStatus::Kept, ..proposal }, &now).unwrap();
    assert!(!second.applied);

    let ctx = load_coach_context_at(&store, &now).unwrap();
    let add = respond_locally(&ctx, "Add task Call the dentist");
    assert_eq!(add.proposal.as_ref().unwrap().kind, CoachProposalKind::CreateTask);
    apply_coach_proposal(&store, &add.proposal.unwrap(), &now).unwrap();
    assert!(store.tasks.list().unwrap().iter().any(|t| t.title == "Call the dentist"));
}

#[test]
fn chat_remembers_facts_and_lists_memory() {
    let (_dir, store, now) = seeded();
    let result = ask_coach(&store, "Remember that I focus best in the morning", None, vec![], &now).unwrap();
    assert_eq!(result.reply.intent, "remember");
    assert!(result.coach_message.unwrap().body.contains("I focus best in the morning"));
    let memory = list_coach_memory(&store).unwrap();
    assert_eq!(memory[0].text, "I focus best in the morning");
    assert_eq!(memory[0].source, CoachMemorySource::Chat);
    let ctx = load_coach_context_at(&store, &now).unwrap();
    assert!(respond_locally(&ctx, "What do you know about me?").body.contains("I focus best in the morning"));
}

#[test]
fn sync_intents_route_to_actions_without_a_coach_message() {
    let (_dir, store, now) = seeded();
    let daily = ask_coach(&store, "Plan my day", None, vec![], &now).unwrap();
    assert_eq!(daily.reply.action, Some(CoachReplyAction::StartDailySync));
    assert!(daily.coach_message.is_none());
    let weekly = ask_coach(&store, "Review my week", None, vec![], &now).unwrap();
    assert_eq!(weekly.reply.action, Some(CoachReplyAction::StartWeeklySync));
    assert!(weekly.coach_message.is_none());
    let loops = ask_coach(&store, "Set up a loop", None, vec![], &now).unwrap();
    assert_eq!(loops.reply.action, Some(CoachReplyAction::OpenLoops));
    assert!(loops.coach_message.unwrap().body.contains("Toolkit"));
}

#[test]
fn ask_coach_uses_provider_and_falls_back_locally() {
    let (_dir, store, now) = seeded();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let handle = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut buffer = [0u8; 16384];
        let mut request = String::new();
        loop {
            let read = stream.read(&mut buffer).unwrap();
            request.push_str(&String::from_utf8_lossy(&buffer[..read]));
            if let Some(head_end) = request.find("\r\n\r\n") {
                let length = request
                    .lines()
                    .find_map(|line| line.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                    .unwrap_or(0);
                if request.len() >= head_end + 4 + length {
                    break;
                }
            }
        }
        let body = r#"{"choices":[{"message":{"content":"Provider answer"}}]}"#;
        write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        request
    });
    save_provider(&store, &format!("http://127.0.0.1:{port}/v1"), "local-model", "local-demo-token");
    let ok = ask_coach(&store, "What should I do first?", None, vec![], &now).unwrap();
    assert!(ok.used_provider);
    let message = ok.coach_message.unwrap();
    assert_eq!(message.source, CoachMessageSource::Llm);
    assert_eq!(message.body, "Provider answer");
    let request = handle.join().unwrap();
    assert!(request.starts_with("POST /v1/chat/completions HTTP/1.1"), "{request}");
    assert!(request.to_lowercase().contains("authorization: bearer local-demo-token"), "{request}");
    let body: Value = serde_json::from_str(request.split("\r\n\r\n").nth(1).unwrap()).unwrap();
    assert_eq!(body["model"], "local-model");
    assert_eq!(body["messages"][0]["role"], "system");
    assert!(body["messages"][0]["content"].as_str().unwrap().contains("Active season"));

    let failing = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let fail_port = failing.local_addr().unwrap().port();
    let fail_handle = std::thread::spawn(move || {
        let (mut stream, _) = failing.accept().unwrap();
        let mut buffer = [0u8; 16384];
        let mut request = String::new();
        loop {
            let read = stream.read(&mut buffer).unwrap();
            request.push_str(&String::from_utf8_lossy(&buffer[..read]));
            if let Some(head_end) = request.find("\r\n\r\n") {
                let length = request
                    .lines()
                    .find_map(|line| line.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                    .unwrap_or(0);
                if request.len() >= head_end + 4 + length {
                    break;
                }
            }
        }
        write!(stream, "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 4\r\nConnection: close\r\n\r\nnope").unwrap();
    });
    save_provider(&store, &format!("http://127.0.0.1:{fail_port}"), "local-model", "");
    let fallback = ask_coach(&store, "How's my week going?", None, vec![], &now).unwrap();
    fail_handle.join().unwrap();
    assert!(!fallback.used_provider);
    let message = fallback.coach_message.unwrap();
    assert_eq!(message.source, CoachMessageSource::Local);
    assert!(message.body.contains("couldn't be reached"), "{}", message.body);
    assert!(message.body.contains("blocks this week"), "{}", message.body);
}

#[test]
fn greeting_uses_the_profile_name_and_hour() {
    let (_dir, store, now) = seeded();
    let mut settings = default_app_settings();
    settings.profile.display_name = "Sam".into();
    store.app_settings.save(&settings).unwrap();
    let ctx = load_coach_context_at(&store, &now).unwrap();
    assert!(respond_locally(&ctx, "hello").body.contains("Sam"));
    assert_eq!(coach_greeting(&now), "Good afternoon");
    assert_eq!(coach_greeting(&ts("2026-12-26", 8.0 * 60.0)), "Good morning");
    assert_eq!(coach_greeting(&ts("2026-12-26", 20.0 * 60.0)), "Good evening");
}

#[test]
fn daily_sync_runs_two_questions_and_completes() {
    let (_dir, store, now) = seeded();
    assert!(sync_due(&store, CoachSyncKind::Daily, &dk("2026-12-26")).unwrap());
    let started = start_sync(&store, CoachSyncKind::Daily, &now, None).unwrap();
    assert_eq!(started.session.status, SyncSessionStatus::InProgress);
    let first_body = &started.messages[0].body;
    assert!(first_body.contains("Ready for our sync?"), "{first_body}");
    assert!(first_body.contains("What's one thing you want to finish today?"), "{first_body}");
    assert!(!sync_due(&store, CoachSyncKind::Daily, &dk("2026-12-26")).unwrap());

    let first = answer_sync(&store, &started.session.id, "Finish the backtest", &now).unwrap();
    assert!(!first.completed);
    assert!(first.messages[1].body.contains("What might get in the way today?"), "{}", first.messages[1].body);
    let second = answer_sync(&store, &started.session.id, "Slack pings", &now).unwrap();
    assert!(second.completed);
    assert_eq!(second.session.status, SyncSessionStatus::Completed);
    let summary = second.session.summary.clone().unwrap();
    assert!(summary.contains("Finish the backtest") && summary.contains("Slack pings"), "{summary}");
    assert!(!sync_due(&store, CoachSyncKind::Daily, &dk("2026-12-26")).unwrap());
    let error = answer_sync(&store, &started.session.id, "Three", &now).unwrap_err();
    assert!(error.to_string().contains("already complete"), "{error}");
}

#[test]
fn weekly_sync_writes_a_report_and_paused_syncs_do_not_prompt() {
    let (_dir, store, now) = seeded();
    let started = start_sync(&store, CoachSyncKind::Weekly, &now, None).unwrap();
    assert!(started.messages[0].body.contains("How did this week go"));
    let first = answer_sync(&store, &started.session.id, "Shipped the calendar", &now).unwrap();
    assert!(!first.completed);
    let second = answer_sync(&store, &started.session.id, "Protect mornings", &now).unwrap();
    assert!(second.completed);
    assert!(second.session.summary.as_deref().unwrap().contains("Next week: Protect mornings"));
    let reports = list_reports(&store).unwrap();
    assert_eq!(reports.len(), 1);
    assert_eq!(reports[0].kind, ReportKind::Weekly);
    assert!(reports[0].recommendations.iter().any(|r| r.contains("Protect mornings")));

    let syncs = ensure_coach_syncs_at(&store, &now).unwrap();
    let daily = syncs.iter().find(|s| s.id == "daily").unwrap().clone();
    save_coach_sync(&store, &CoachSync { enabled: false, ..daily }, &now).unwrap();
    assert!(!sync_due(&store, CoachSyncKind::Daily, &dk("2026-12-27")).unwrap());
}

#[test]
fn custom_syncs_use_their_name_and_instructions() {
    let (_dir, store, now) = seeded();
    let custom = create_coach_sync(&store, CreateCoachSyncInput { kind: CoachSyncKind::Daily, name: "Evening check-in".into(), time: Some("18:00".into()), weekdays: None, instructions: Some("Wrap up the day.".into()), enabled: None }, &now).unwrap();
    let started = start_sync(&store, CoachSyncKind::Daily, &now, Some(&custom.id)).unwrap();
    assert!(started.thread.title.contains("Evening check-in"));
    assert!(started.messages[0].body.contains("Ready for Evening check-in?"));
    assert!(started.messages[0].body.contains("Wrap up the day."));
    assert_eq!(started.session.sync_id.as_deref(), Some(custom.id.as_str()));
}

#[test]
fn sync_prompts_and_weekly_review_cta_follow_the_schedule() {
    let (_dir, store, now) = seeded();
    let syncs = ensure_coach_syncs_at(&store, &now).unwrap();
    let sessions: Vec<SyncSession> = store.sync_sessions.list().unwrap();
    assert!(sync_prompt_due(&syncs, &sessions, &ts("2026-12-28", 7.0 * 60.0 + 59.0)).is_none());
    assert_eq!(sync_prompt_due(&syncs, &sessions, &ts("2026-12-28", 8.0 * 60.0)).unwrap().id, "daily");
    assert!(sync_prompt_due(&syncs, &sessions, &ts("2026-12-26", 9.0 * 60.0)).is_none());
    let weekly_only: Vec<CoachSync> = syncs.iter().filter(|s| s.kind == CoachSyncKind::Weekly).cloned().collect();
    assert_eq!(sync_prompt_due(&weekly_only, &sessions, &ts("2027-01-01", 16.0 * 60.0 + 30.0)).unwrap().id, "weekly");

    let friday = ts("2026-12-25", 17.0 * 60.0);
    let cta = weekly_review_cta(&syncs, &sessions, &friday).expect("weekly CTA on Friday");
    assert_eq!(cta.date, dk("2026-12-25"));
    assert_eq!(cta.sync_id, "weekly");
    assert_eq!(cta.detail, "Your weekly review for 2026-12-25 is ready.");
    let done = SyncSession {
        id: SyncSessionId::new(),
        kind: CoachSyncKind::Weekly,
        sync_id: Some("weekly".into()),
        date: dk("2026-12-25"),
        thread_id: None,
        status: SyncSessionStatus::Completed,
        answers: vec![],
        summary: None,
        started_at: friday.clone(),
        completed_at: Some(friday.clone()),
    };
    assert!(weekly_review_cta(&syncs, &[done], &friday).is_none());
}

#[test]
fn plan_my_day_caps_at_six_and_counts_the_rest() {
    let mut ctx = load_coach_context_at(&store_in(&tempfile::tempdir().unwrap()), &ts("2026-12-26", 9.0 * 60.0)).unwrap();
    ctx.tasks = (0..8)
        .map(|i| create_task(CreateTaskInput { title: format!("Task {i}"), order: Some(i), now: Some(ctx.now.clone()), ..Default::default() }))
        .collect();
    let plan = plan_my_day(&ctx);
    assert_eq!(plan.tasks.len(), 6);
    assert_eq!(plan.omitted, 2);
    assert_eq!(plan.tasks[0].title, "Task 0");
}
