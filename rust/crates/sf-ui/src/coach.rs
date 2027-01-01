//! Coach page, Compass dialog, kickoff dialog, report dialog and the Coach settings tab
//! (port of `packages/ui/src/pages/CoachPage.tsx` and its dialogs).

use eframe::egui::*;
use sf_core::*;

use crate::app::SfApp;
use crate::icons::I;
use crate::state::SettingsTab;
use crate::theme::{Theme, W};
use crate::widgets::*;

fn section_title(ui: &mut Ui, t: &Theme, text: &str) {
    ui.label(rt(text, 11.0, W::M, t.muted));
}

fn small_button(ui: &mut Ui, t: &Theme, text: &str) -> bool {
    button(ui, t, None, text, Look::Outline, vec2(0.0, 26.0), true).clicked()
}

fn thread_kind_label(thread: &CoachThread) -> Option<&'static str> {
    match thread.kind {
        CoachThreadKind::DailySync => Some("Daily sync"),
        CoachThreadKind::WeeklySync => Some("Weekly sync"),
        CoachThreadKind::Loop => Some("Loop"),
        CoachThreadKind::Kickoff => Some("Kickoff"),
        CoachThreadKind::Chat => None,
    }
}

pub fn coach_page(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let full = ui.available_rect_before_wrap();
    let width = full.width().max(300.0);
    let height = full.height().max(200.0);
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border))
        .corner_radius(12)
        .show(ui, |ui| {
            ui.set_min_size(vec2(width - 2.0, height - 2.0));
            ui.set_max_width(width - 2.0);
            ui.horizontal_top(|ui| {
                ui.vertical(|ui| {
                    ui.set_width(272.0);
                    ScrollArea::vertical().id_salt("coach-side").auto_shrink([false, false]).show(ui, |ui| {
                        coach_sidebar(app, ui, t);
                    });
                });
                ui.separator();
                ui.vertical(|ui| {
                    ui.set_width((ui.available_width()).max(200.0));
                    coach_chat(app, ui, t);
                });
            });
        });
}

fn coach_sidebar(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    ui.add_space(12.0);
    ui.label(rt("Coach", 22.0, W::S, t.fg));
    ui.label(rt("Your local-first guide to the season.", 11.0, W::R, t.muted));
    ui.add_space(8.0);
    if button(ui, t, Some(I::Plus), "New conversation", Look::Primary, vec2(200.0, 30.0), true).clicked() {
        app.ui.coach.selected_thread = None;
        app.ui.coach.conversation_epoch += 1;
        app.ui.coach.draft.clear();
    }
    ui.add_space(8.0);

    let now = app.ws.now();
    let sessions = list_sync_sessions(&app.ws.store).unwrap_or_default();
    let syncs = ensure_coach_syncs_at(&app.ws.store, &now).unwrap_or_default();
    if let Some(cta) = weekly_review_cta(&syncs, &sessions, &now) {
        card_frame(t).show(ui, |ui| {
            ui.label(rt(cta.detail.clone(), 11.0, W::R, t.coach_text));
            if button(ui, t, None, &cta.label, Look::Primary, vec2(110.0, 26.0), true).clicked() {
                if let Ok(started) = start_sync(&app.ws.store, CoachSyncKind::Weekly, &now, Some(&cta.sync_id)) {
                    app.ui.coach.selected_thread = Some(started.thread.id);
                }
            }
        });
        ui.add_space(8.0);
    }
    let kickoff = get_coach_kickoff(&app.ws.store).unwrap_or_default();
    if kickoff.status != CoachKickoffStatus::Completed {
        card_frame(t).show(ui, |ui| {
            ui.label(rt("Coaching kickoff", 11.0, W::M, t.fg));
            ui.label(rt("Set up your season and Coach syncs in 5–10 minutes.", 11.0, W::R, t.muted));
            let label = if kickoff.status == CoachKickoffStatus::NotStarted { "Start kickoff" } else { "Continue kickoff" };
            if small_button(ui, t, label) {
                app.ui.coach.kickoff_open = true;
            }
        });
        ui.add_space(8.0);
    }

    section_title(ui, t, "Reports");
    ui.horizontal(|ui| {
        if small_button(ui, t, "New report") {
            app.ui.coach.report_title.clear();
            app.ui.coach.report_text.clear();
            app.ui.coach.report_open = true;
        }
    });
    let reports = list_reports(&app.ws.store).unwrap_or_default();
    if reports.is_empty() {
        ui.label(rt("No reports yet. Paste a meeting transcript or writing draft to get a coach read.", 11.0, W::R, t.muted));
    } else {
        for report in reports.iter().take(6) {
            if button(ui, t, None, &report.title, Look::Ghost, vec2(240.0, 24.0), true).clicked() {
                app.ui.coach.report_id = Some(report.id.to_string());
            }
        }
    }
    ui.add_space(8.0);

    section_title(ui, t, "Coaching loops");
    let targets = list_coach_targets(&app.ws.store).unwrap_or_default();
    let active: Vec<CoachTarget> = targets.into_iter().filter(|x| x.status == CoachTargetStatus::Active).collect();
    if active.is_empty() {
        ui.label(rt("No coaching loops yet. Create one or start from a report.", 11.0, W::R, t.muted));
    } else {
        for target in active {
            card_frame(t).show(ui, |ui| {
                ui.label(rt(target.label.clone(), 11.0, W::M, t.fg));
                ui.label(rt(target_summary(&target), 11.0, W::R, t.muted));
                if small_button(ui, t, "Archive") {
                    let _ = archive_coach_target(&app.ws.store, &target.id, &now);
                    app.ui.toast("Coaching loop archived");
                }
            });
        }
    }
    ui.add_space(8.0);

    section_title(ui, t, "Compass");
    if small_button(ui, t, "Open Compass") {
        app.ui.coach.compass_open = true;
    }
    let ctx = load_coach_context_at(&app.ws.store, &now);
    if let Ok(ctx) = &ctx {
        let energy = compute_energy_insights(&EnergyInsightInput {
            blocks: &ctx.blocks,
            focus_sessions: &ctx.focus_sessions,
            goals: &ctx.goals,
            tasks: &ctx.tasks,
            today_key: ctx.today_key.clone(),
            range_days: None,
        });
        if energy.has_data {
            if !energy.energizers.is_empty() {
                ui.label(rt(format!("Gives you energy: {}", energy.energizers.iter().take(2).cloned().collect::<Vec<_>>().join(", ")), 11.0, W::R, t.fg));
            }
            if !energy.drainers.is_empty() {
                ui.label(rt(format!("Drains your energy: {}", energy.drainers.iter().take(2).cloned().collect::<Vec<_>>().join(", ")), 11.0, W::R, t.fg));
            }
        } else {
            ui.label(rt("Rate focus sessions to unlock energy insights.", 11.0, W::R, t.muted));
        }
    }
    match latest_compass_assessment(&app.ws.store) {
        Ok(Some(assessment)) => ui.label(rt(assessment.summary, 11.0, W::R, t.muted)),
        _ => ui.label(rt("No Compass check-in yet.", 11.0, W::R, t.muted)),
    };
    ui.add_space(8.0);

    section_title(ui, t, "Syncs");
    for sync in &syncs {
        card_frame(t).show(ui, |ui| {
            ui.label(rt(sync.name.clone(), 12.0, W::M, t.fg));
            let today = ctx.as_ref().map(|c| c.today_key.clone());
            let done = matches!(&today, Ok(day) if sessions.iter().any(|s| s.kind == sync.kind && &s.date == day && s.status == SyncSessionStatus::Completed));
            if done {
                ui.label(rt("Done today", 11.0, W::R, t.muted));
            } else if button(ui, t, None, &format!("Start {}", sync.name), Look::Outline, vec2(0.0, 26.0), true).clicked() {
                if let Ok(started) = start_sync(&app.ws.store, sync.kind, &now, Some(&sync.id)) {
                    app.ui.coach.selected_thread = Some(started.thread.id);
                }
            }
        });
    }
    ui.add_space(8.0);

    if let Ok(ctx) = &ctx {
        let read = compute_coach_read(ctx);
        card_frame(t).show(ui, |ui| {
            section_title(ui, t, "Coach Read");
            ui.label(rt(read.label.clone(), 11.0, W::M, t.coach_text));
            for line in &read.goal_lines {
                ui.label(rt(format!("{} {}", line.goal_name, line.text), 11.0, W::R, t.fg));
            }
            ui.label(rt(read.summary.clone(), 11.0, W::R, t.muted));
            ui.label(rt(format!("Today {}% · {} focused min this week", read.focus_score, read.week_focus_minutes), 11.0, W::R, t.muted));
        });
        ui.add_space(8.0);
    }

    let memory = list_coach_memory(&app.ws.store).unwrap_or_default();
    let understanding = coach_understanding(&memory);
    card_frame(t).show(ui, |ui| {
        ui.horizontal(|ui| {
            section_title(ui, t, "Memory");
            ui.label(rt(format!("{}%", understanding.percent), 13.0, W::S, t.fg));
        });
        ui.label(rt("What your coach has learned about you.", 11.0, W::R, t.muted));
        progress(ui, t, understanding.percent as f64 / 100.0, ui.available_width().max(80.0), 6.0);
        if small_button(ui, t, "Manage memory") {
            app.ui.settings.open_tab(SettingsTab::Coach);
        }
    });
    ui.add_space(8.0);

    section_title(ui, t, "Past conversations");
    let threads = list_coach_threads(&app.ws.store).unwrap_or_default();
    if threads.is_empty() {
        ui.label(rt("Your chats and loop runs will show up here.", 11.0, W::R, t.muted));
    }
    for thread in threads {
        let active = app.ui.coach.selected_thread == Some(thread.id);
        ui.horizontal(|ui| {
            if button(ui, t, None, &thread.title, if active { Look::Primary } else { Look::Ghost }, vec2(190.0, 24.0), true).clicked() {
                app.ui.coach.selected_thread = Some(thread.id);
                app.ui.coach.conversation_epoch += 1;
            }
            if app.ui.coach.pending_delete == Some(thread.id) {
                if button(ui, t, Some(I::Trash), "Delete", Look::Danger, vec2(0.0, 24.0), true).clicked() {
                    let _ = delete_coach_thread(&app.ws.store, &thread.id);
                    if app.ui.coach.selected_thread == Some(thread.id) {
                        app.ui.coach.selected_thread = None;
                        app.ui.coach.conversation_epoch += 1;
                    }
                    app.ui.coach.pending_delete = None;
                    app.ui.toast("Conversation deleted");
                }
            } else if button(ui, t, Some(I::Trash), "", Look::Ghost, vec2(24.0, 24.0), true).clicked() {
                app.ui.coach.pending_delete = Some(thread.id);
            }
        });
        if let Some(label) = thread_kind_label(&thread) {
            ui.label(rt(label, 10.0, W::R, t.muted));
        }
    }
}

fn coach_chat(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let now = app.ws.now();
    let selected = app
        .ui
        .coach
        .selected_thread
        .and_then(|id| app.ws.store.coach_threads.get(&id.to_string()).ok().flatten());
    let title = selected.as_ref().map(|th| th.title.clone()).unwrap_or_else(|| "Chat".to_string());
    ui.horizontal(|ui| {
        ui.label(rt(title, 14.0, W::S, t.fg));
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if button(ui, t, Some(I::Gear), "Coach settings", Look::Ghost, vec2(0.0, 28.0), true).clicked() {
                app.ui.settings.open_tab(SettingsTab::Coach);
            }
        });
    });
    divider(ui, t);
    let messages = match &selected {
        Some(thread) => get_coach_messages(&app.ws.store, &thread.id).unwrap_or_default(),
        None => Vec::new(),
    };
    let active_sync = app.ui.coach.selected_thread.and_then(|id| {
        app.ws
            .store
            .sync_sessions
            .list()
            .ok()
            .and_then(|sessions| sessions.into_iter().find(|s| s.thread_id == Some(id) && s.status == SyncSessionStatus::InProgress))
    });
    ScrollArea::vertical().id_salt("coach-messages").auto_shrink([false, false]).max_height(ui.available_height() - 92.0).show(ui, |ui| {
        if selected.is_none() && messages.is_empty() {
            ui.add_space(24.0);
            ui.label(rt(format!("{}, {}.", coach_greeting(&now), profile_name(app)), 13.0, W::R, t.muted));
            ui.label(rt("What's on your mind?", 24.0, W::S, t.fg));
            ui.add_space(8.0);
            let suggestions = coach_suggestions();
            for suggestion in suggestions {
                if button(ui, t, None, &suggestion.title, Look::Outline, vec2(ui.available_width().max(120.0), 30.0), true).clicked() {
                    send_coach_prompt(app, &suggestion.prompt, active_sync.as_ref());
                }
                ui.label(rt(&suggestion.subtitle, 11.0, W::R, t.muted));
            }
        }
        for message in &messages {
            let user = message.role == CoachMessageRole::User;
            ui.horizontal(|ui| {
                if user {
                    ui.add_space(ui.available_width() * 0.15);
                }
                ui.vertical(|ui| {
                    ui.label(rt(message.body.clone(), 12.0, W::R, if user { t.fg } else { t.fg }));
                    if !user {
                        ui.label(rt(if message.source == CoachMessageSource::Llm { "Your provider" } else { "Local coach" }, 10.0, W::R, t.muted));
                    }
                    if let Some(proposal) = &message.proposal {
                        card_frame(t).show(ui, |ui| {
                            ui.label(rt(proposal.title.clone(), 12.0, W::M, t.fg));
                            ui.label(rt(proposal.detail.clone(), 11.0, W::R, t.muted));
                            if proposal.status == CoachProposalStatus::Pending {
                                ui.horizontal(|ui| {
                                    if button(ui, t, None, "Keep this change", Look::Primary, vec2(0.0, 26.0), true).clicked() {
                                        match apply_coach_proposal(&app.ws.store, proposal, &now) {
                                            Ok(result) => {
                                                app.ui.toast(result.message.clone());
                                                if result.applied {
                                                    let _ = append_coach_message(&app.ws.store, AppendCoachMessageInput {
                                                        thread_id: message.thread_id,
                                                        role: CoachMessageRole::Coach,
                                                        body: result.message,
                                                        suggestions: vec![],
                                                        proposal: None,
                                                        source: None,
                                                        attachments: vec![],
                                                        now: Some(now.clone()),
                                                    });
                                                }
                                            }
                                            Err(error) => app.ui.toast(error.to_string()),
                                        }
                                    }
                                    if button(ui, t, None, "Skip this change", Look::Outline, vec2(0.0, 26.0), true).clicked() {
                                        let mut skipped = message.clone();
                                        skipped.proposal = Some(CoachProposal { status: CoachProposalStatus::Skipped, ..proposal.clone() });
                                        let _ = app.ws.store.coach_messages.save(&skipped);
                                    }
                                });
                            } else {
                                ui.label(rt(if proposal.status == CoachProposalStatus::Kept { "Kept" } else { "Skipped" }, 11.0, W::R, t.muted));
                            }
                        });
                    }
                });
            });
            ui.add_space(6.0);
        }
    });
    ui.add_space(6.0);
    ui.horizontal(|ui| {
        let width = (ui.available_width() - 80.0).max(120.0);
        let response = text_input(
            ui,
            t,
            "coach-input",
            "Talk to your coach",
            &mut app.ui.coach.draft,
            if active_sync.is_some() { "Answer the sync…" } else { "Type / for loops" },
            width,
            32.0,
        );
        let enter = response.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter));
        let enabled = !app.ui.coach.draft.trim().is_empty();
        if button(ui, t, Some(I::Chat), "Send", Look::Primary, vec2(72.0, 32.0), enabled).clicked() || (enter && enabled) {
            let prompt = if app.ui.coach.draft.trim() == "/" { "Set up a loop".to_string() } else { app.ui.coach.draft.clone() };
            send_coach_prompt(app, &prompt, active_sync.as_ref());
        }
    });
}

fn profile_name(app: &SfApp) -> String {
    let name = app.ws.app_settings.profile.display_name.trim();
    if name.is_empty() { "Friend".to_string() } else { name.to_string() }
}

fn send_coach_prompt(app: &mut SfApp, prompt: &str, active_sync: Option<&SyncSession>) {
    let now = app.ws.now();
    app.ui.coach.draft.clear();
    if let Some(session) = active_sync {
        match answer_sync(&app.ws.store, &session.id, prompt, &now) {
            Ok(result) => {
                if result.completed {
                    app.ui.toast("Sync complete");
                }
            }
            Err(error) => app.ui.toast(error.to_string()),
        }
        return;
    }
    let thread = app.ui.coach.selected_thread;
    if app.coach_pending.is_none() && provider_configured(&app.ws.app_settings.coach.provider) {
        let store = app.ws.store.clone();
        let prompt = prompt.to_string();
        let sent_from = thread.clone();
        let epoch = app.ui.coach.conversation_epoch;
        let handle = std::thread::spawn(move || ask_coach(&store, &prompt, thread.as_ref(), vec![], &now));
        app.coach_pending = Some(crate::app::CoachPending { handle, thread: sent_from, epoch });
        return;
    }
    match ask_coach(&app.ws.store, prompt, thread.as_ref(), vec![], &now) {
        Ok(result) => {
            apply_coach_result(app, result, thread, None);
        }
        Err(error) => app.ui.toast(format!("The coach couldn't answer that: {error}")),
    }
}

/// Collects a background Coach reply once its thread has finished; the UI polls it each frame.
pub fn poll_coach_pending(app: &mut SfApp, ctx: &Context) {
    let Some(pending) = app.coach_pending.as_ref() else { return };
    if !pending.handle.is_finished() {
        ctx.request_repaint_after(std::time::Duration::from_millis(50));
        return;
    }
    let pending = app.coach_pending.take().expect("checked above");
    match pending.handle.join() {
        Ok(Ok(result)) => apply_coach_result(app, result, pending.thread, Some(pending.epoch)),
        Ok(Err(error)) => app.ui.toast(format!("The coach couldn't answer that: {error}")),
        Err(_) => app.ui.toast("The coach couldn't answer that."),
    }
}

/// `sent_from` is the conversation the message went to; a reply that lands after the user
/// opened another conversation must not select its own thread.
fn apply_coach_result(app: &mut SfApp, result: AskCoachResult, sent_from: Option<CoachThreadId>, epoch: Option<u64>) {
    let now = app.ws.now();
    if let Some(epoch) = epoch {
        if app.ui.coach.conversation_epoch != epoch || app.ui.coach.selected_thread != sent_from {
            return;
        }
    }
    match result.reply.action {
        Some(CoachReplyAction::StartDailySync) => {
            if let Ok(started) = start_sync(&app.ws.store, CoachSyncKind::Daily, &now, None) {
                app.ui.coach.selected_thread = Some(started.thread.id);
            }
        }
        Some(CoachReplyAction::StartWeeklySync) => {
            if let Ok(started) = start_sync(&app.ws.store, CoachSyncKind::Weekly, &now, None) {
                app.ui.coach.selected_thread = Some(started.thread.id);
            }
        }
        Some(CoachReplyAction::OpenLoops) => {
            app.ui.route = crate::state::Route::Toolkit;
        }
        None => {
            if let Some(thread) = result.thread {
                app.ui.coach.selected_thread = Some(thread.id);
            }
        }
    }
}

// ---- Compass dialog ----

pub fn compass_dialog(app: &mut SfApp, ctx: &Context, t: &Theme) {
    if !app.ui.coach.compass_open {
        return;
    }
    let now = app.ws.now();
    let mut close = false;
    let mut run = false;
    let mut apply_rec: Option<(String, String)> = None;
    let mut dismiss_rec: Option<(String, String)> = None;
    let mut reflect_rec: Option<(String, String)> = None;
    let modal = Modal::new(Id::new("compass-dialog")).frame(modal_frame(t)).show(ctx, |ui| {
        ui.set_width(640.0);
        ui.horizontal(|ui| {
            ui.label(rt("Compass", 20.0, W::S, t.fg));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if button(ui, t, None, "Close Compass", Look::Outline, vec2(0.0, 28.0), true).clicked() {
                    close = true;
                }
            });
        });
        ui.label(rt("Energy insights from your ratings, plus a local check-in with next steps.", 11.0, W::R, t.muted));
        ScrollArea::vertical().id_salt("compass-scroll").max_height(520.0).show(ui, |ui| {
            if let Ok(coach_ctx) = load_coach_context_at(&app.ws.store, &now) {
                let insights = compute_energy_insights(&EnergyInsightInput {
                    blocks: &coach_ctx.blocks,
                    focus_sessions: &coach_ctx.focus_sessions,
                    goals: &coach_ctx.goals,
                    tasks: &coach_ctx.tasks,
                    today_key: coach_ctx.today_key.clone(),
                    range_days: None,
                });
                card_frame(t).show(ui, |ui| {
                    ui.label(rt("Energy insights", 13.0, W::M, t.fg));
                    if !insights.has_data {
                        ui.label(rt("Rate your focus sessions or blocks to see what gives and drains your energy.", 12.0, W::R, t.muted));
                    } else {
                        if !insights.energizers.is_empty() {
                            ui.label(rt("Gives you energy", 11.0, W::M, t.success_text));
                            for title in &insights.energizers {
                                ui.label(rt(title.clone(), 12.0, W::R, t.fg));
                            }
                        }
                        if !insights.drainers.is_empty() {
                            ui.label(rt("Drains your energy", 11.0, W::M, t.red));
                            for title in &insights.drainers {
                                ui.label(rt(title.clone(), 12.0, W::R, t.fg));
                            }
                        }
                        for pattern in &insights.patterns {
                            ui.label(rt(pattern.claim.clone(), 12.0, W::M, t.fg));
                            ui.label(rt(pattern.receipt.clone(), 11.0, W::R, t.muted));
                        }
                        let max = insights.time_distribution.iter().map(|e| e.minutes).max().unwrap_or(1).max(1);
                        for entry in &insights.time_distribution {
                            ui.horizontal(|ui| {
                                ui.label(rt(format!("{} · {}", entry.goal_name, entry.minutes), 11.0, W::R, t.fg));
                                progress(ui, t, entry.minutes as f64 / max as f64, 220.0, 6.0);
                            });
                        }
                    }
                });
                ui.add_space(8.0);
            }
            let latest = latest_compass_assessment(&app.ws.store).ok().flatten();
            card_frame(t).show(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.label(rt("Compass check-in", 13.0, W::M, t.fg));
                    if button(ui, t, Some(I::Spark), if latest.is_some() { "Run new assessment" } else { "Run assessment" }, Look::Primary, vec2(0.0, 28.0), true).clicked() {
                        run = true;
                    }
                });
                if let Some(assessment) = &latest {
                    ui.label(rt(format!("Week of {}", assessment.week), 11.0, W::R, t.muted));
                    ui.label(rt(assessment.summary.clone(), 12.0, W::R, t.fg));
                    for line in &assessment.goal_lines {
                        ui.label(rt(format!("{} · {}% · {}", line.goal_name, line.progress, line.text), 11.0, W::R, t.muted));
                    }
                    for rec in &assessment.recommendations {
                        card_frame(t).show(ui, |ui| {
                            ui.label(rt(rec.title.clone(), 12.0, W::M, t.fg));
                            ui.label(rt(rec.detail.clone(), 11.0, W::R, t.muted));
                            if rec.status == CompassRecommendationStatus::Pending {
                                let id = rec.id.to_string();
                                let aid = assessment.id.to_string();
                                if rec.action_type == CompassActionType::CaptureReflection {
                                    text_input(ui, t, "compass-reflection", "Reflection", &mut app.ui.coach.reflection, "Two sentences on what gave and drained your energy this week.", 380.0, 30.0);
                                    ui.horizontal(|ui| {
                                        if button(ui, t, None, "Save reflection", Look::Primary, vec2(0.0, 26.0), true).clicked() {
                                            reflect_rec = Some((aid.clone(), id.clone()));
                                        }
                                        if button(ui, t, None, "Dismiss", Look::Outline, vec2(0.0, 26.0), true).clicked() {
                                            dismiss_rec = Some((aid.clone(), id.clone()));
                                        }
                                    });
                                } else {
                                    ui.horizontal(|ui| {
                                        if button(ui, t, None, "Apply", Look::Primary, vec2(0.0, 26.0), true).clicked() {
                                            apply_rec = Some((aid.clone(), id.clone()));
                                        }
                                        if button(ui, t, None, "Dismiss", Look::Outline, vec2(0.0, 26.0), true).clicked() {
                                            dismiss_rec = Some((aid.clone(), id.clone()));
                                        }
                                    });
                                }
                            } else {
                                let label = if rec.status == CompassRecommendationStatus::Applied { "Applied" } else { "Dismissed" };
                                let suffix = rec.response.as_ref().map(|r| format!(" · {r}")).unwrap_or_default();
                                ui.label(rt(format!("{label}{suffix}"), 11.0, W::M, t.muted));
                            }
                        });
                    }
                } else {
                    ui.label(rt("No Compass check-in yet. Run one to see your goal lines and next steps.", 12.0, W::R, t.muted));
                }
            });
        });
    });
    if close || modal.should_close() {
        app.ui.coach.compass_open = false;
    }
    if run {
        match generate_compass_assessment(&app.ws.store, &now) {
            Ok(_) => app.ui.toast("Compass assessment ready"),
            Err(_) => app.ui.toast("Couldn't run a Compass assessment."),
        }
    }
    if let Some((aid, rid)) = apply_rec {
        match apply_compass_recommendation(&app.ws.store, &aid, &rid, &now) {
            Ok(result) => app.ui.toast(result.message),
            Err(_) => app.ui.toast("Couldn't apply that step."),
        }
    }
    if let Some((aid, rid)) = dismiss_rec {
        match dismiss_compass_recommendation(&app.ws.store, &aid, &rid, None, &now) {
            Ok(_) => app.ui.toast("Dismissed"),
            Err(_) => app.ui.toast("Couldn't dismiss that step."),
        }
    }
    if let Some((aid, rid)) = reflect_rec {
        match answer_compass_recommendation(&app.ws.store, &aid, &rid, &app.ui.coach.reflection, &now) {
            Ok(result) => {
                app.ui.toast(result.message);
                if result.applied {
                    app.ui.coach.reflection.clear();
                }
            }
            Err(_) => app.ui.toast("Couldn't save that reflection."),
        }
    }
}

// ---- Kickoff dialog ----

pub fn kickoff_dialog(app: &mut SfApp, ctx: &Context, t: &Theme) {
    if !app.ui.coach.kickoff_open {
        return;
    }
    let now = app.ws.now();
    let mut close = false;
    let mut action: Option<&'static str> = None;
    let kickoff = get_coach_kickoff(&app.ws.store).unwrap_or_default();
    let step = kickoff.step;
    let modal = Modal::new(Id::new("kickoff-dialog")).frame(modal_frame(t)).show(ctx, |ui| {
        ui.set_width(460.0);
        ui.horizontal(|ui| {
            ui.label(rt("Coaching kickoff", 18.0, W::S, t.fg));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if button(ui, t, Some(I::Close), "", Look::Ghost, vec2(26.0, 26.0), true).clicked() {
                    close = true;
                }
            });
        });
        let (_, title) = KICKOFF_STEPS.get(step as usize).copied().unwrap_or(("", "Season kickoff"));
        ui.label(rt(title, 13.0, W::M, t.fg));
        ui.add_space(6.0);
        match kickoff.status {
            CoachKickoffStatus::NotStarted | CoachKickoffStatus::Later => {
                ui.label(rt(KICKOFF_WELCOME, 12.0, W::R, t.fg));
                ui.horizontal(|ui| {
                    if kickoff.status == CoachKickoffStatus::NotStarted
                        && button(ui, t, None, "Later", Look::Outline, vec2(0.0, 30.0), true).clicked()
                    {
                        action = Some("later");
                    }
                    if button(ui, t, None, "Start", Look::Primary, vec2(0.0, 30.0), true).clicked() {
                        action = Some("start");
                    }
                });
            }
            CoachKickoffStatus::Completed => {
                ui.label(rt("You're set up.", 12.0, W::R, t.fg));
            }
            _ => {
                let question = match step {
                    1 => "What matters most to you this season?",
                    2 => "When do you focus best?",
                    3 => "Plan the rest of today",
                    4 => "Set up your Coach syncs",
                    _ => "",
                };
                if !question.is_empty() {
                    ui.label(rt(question, 12.0, W::R, t.fg));
                }
                match step {
                    1 | 2 => {
                        text_input(ui, t, "kickoff-answer", "Answer", &mut app.ui.coach.kickoff_answer, "Your answer", 420.0, 32.0);
                        ui.horizontal(|ui| {
                            if button(ui, t, None, "Later", Look::Outline, vec2(0.0, 30.0), true).clicked() {
                                action = Some("later");
                            }
                            if button(ui, t, None, "Skip", Look::Outline, vec2(0.0, 30.0), true).clicked() {
                                action = Some("skip");
                            }
                            if button(ui, t, None, "Answer", Look::Primary, vec2(0.0, 30.0), true).clicked() {
                                action = Some("answer");
                            }
                        });
                    }
                    3 => {
                        ui.horizontal(|ui| {
                            if button(ui, t, None, "Later", Look::Outline, vec2(0.0, 30.0), true).clicked() {
                                action = Some("later");
                            }
                            if button(ui, t, None, "Continue", Look::Primary, vec2(0.0, 30.0), true).clicked() {
                                action = Some("plan");
                            }
                        });
                    }
                    _ => {
                        ui.label(rt(format!("Daily sync at {} and weekly sync at {} will be added to your calendar.", KICKOFF_DAILY_SYNC_TIME, KICKOFF_WEEKLY_SYNC_TIME), 11.0, W::R, t.muted));
                        ui.horizontal(|ui| {
                            if button(ui, t, None, "Later", Look::Outline, vec2(0.0, 30.0), true).clicked() {
                                action = Some("later");
                            }
                            if button(ui, t, None, "Finish setup", Look::Primary, vec2(0.0, 30.0), true).clicked() {
                                action = Some("finish");
                            }
                        });
                    }
                }
            }
        }
    });
    if close || modal.should_close() {
        app.ui.coach.kickoff_open = false;
    }
    match action {
        Some("start") => {
            if let Err(error) = start_kickoff(&app.ws.store, &now) {
                app.ui.toast(error.to_string());
            }
        }
        Some("later") => match schedule_kickoff_later(&app.ws.store, &now) {
            Ok(result) => {
                app.ui.toast(format!("Kickoff scheduled for {}", date_key_of_timestamp(&result.block.start_time)));
                app.ui.coach.kickoff_open = false;
            }
            Err(error) => app.ui.toast(error.to_string()),
        },
        Some("answer") => {
            let answer = app.ui.coach.kickoff_answer.trim().to_string();
            match answer_kickoff_question(&app.ws.store, AnswerKickoffInput { step, answer: Some(answer), skip: false, now: Some(now) }) {
                Ok(_) => app.ui.coach.kickoff_answer.clear(),
                Err(error) => app.ui.toast(error.to_string()),
            }
        }
        Some("skip") => {
            if let Err(error) = answer_kickoff_question(&app.ws.store, AnswerKickoffInput { step, answer: None, skip: true, now: Some(now) }) {
                app.ui.toast(error.to_string());
            }
        }
        Some("plan") => {
            if let Err(error) = plan_today_kickoff(&app.ws.store, PlanTodayKickoffInput { schedule_task_id: None, now: Some(now) }) {
                app.ui.toast(error.to_string());
            }
        }
        Some("finish") => match complete_kickoff(&app.ws.store, CompleteKickoffInput { include_daily_sync: Some(true), include_weekly_sync: Some(true), now: Some(now) }) {
            Ok(_) => {
                app.ui.coach.kickoff_open = false;
                app.ui.toast("Coaching kickoff done");
            }
            Err(error) => app.ui.toast(error.to_string()),
        },
        _ => {}
    }
}

// ---- Report dialog ----

pub fn report_dialog(app: &mut SfApp, ctx: &Context, t: &Theme) {
    let now = app.ws.now();
    if let Some(id) = app.ui.coach.report_id.clone() {
        let report = id.parse::<ReportId>().ok().and_then(|id| get_report(&app.ws.store, &id).ok().flatten());
        let mut close = false;
        let mut add_task: Option<(ReportId, String)> = None;
        let modal = Modal::new(Id::new("report-detail")).frame(modal_frame(t)).show(ctx, |ui| {
            ui.set_width(560.0);
            ui.horizontal(|ui| {
                ui.label(rt(report.as_ref().map(|r| r.title.clone()).unwrap_or_else(|| "Report".into()), 18.0, W::S, t.fg));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if button(ui, t, Some(I::Close), "", Look::Ghost, vec2(26.0, 26.0), true).clicked() {
                        close = true;
                    }
                });
            });
            if let Some(report) = &report {
                ScrollArea::vertical().id_salt("report-scroll").max_height(520.0).show(ui, |ui| {
                    ui.label(rt(report_kind_label(report.kind).to_string(), 11.0, W::R, t.muted));
                    ui.label(rt(report.summary.clone(), 12.0, W::R, t.fg));
                    if !report.went_well.is_empty() {
                        ui.label(rt("Went well", 12.0, W::M, t.fg));
                        for line in &report.went_well {
                            ui.label(rt(line.clone(), 11.0, W::R, t.fg));
                        }
                    }
                    if !report.not_well.is_empty() {
                        ui.label(rt("Not well", 12.0, W::M, t.fg));
                        for line in &report.not_well {
                            ui.label(rt(line.clone(), 11.0, W::R, t.fg));
                        }
                    }
                    if !report.recommendations.is_empty() {
                        ui.label(rt("Recommendations", 12.0, W::M, t.fg));
                        for line in &report.recommendations {
                            ui.label(rt(line.clone(), 11.0, W::R, t.fg));
                        }
                    }
                    if !report.target_grades.is_empty() {
                        ui.label(rt("Coaching loops", 12.0, W::M, t.fg));
                        for grade in &report.target_grades {
                            ui.label(rt(format!("{} · {}/5 · {}", grade.label, grade.score, grade.note), 11.0, W::R, t.muted));
                        }
                    }
                    if !report.action_items.is_empty() {
                        ui.label(rt("Action items", 12.0, W::M, t.fg));
                        for item in &report.action_items {
                            ui.horizontal(|ui| {
                                ui.label(rt(item.text.clone(), 11.0, W::R, t.fg));
                                if item.task_id.is_none() && button(ui, t, Some(I::Plus), "Add as task", Look::Outline, vec2(0.0, 24.0), true).clicked() {
                                    add_task = Some((report.id, item.id.clone()));
                                }
                            });
                        }
                    }
                });
            } else {
                ui.label(rt("That report is no longer available.", 12.0, W::R, t.muted));
            }
        });
        if close || modal.should_close() {
            app.ui.coach.report_id = None;
        }
        if let Some((report_id, item_id)) = add_task {
            {
                match add_report_action_item_as_task(&app.ws.store, &report_id, &item_id, &now) {
                    Ok(result) => app.ui.toast(format!("Added “{}” to your tasks.", result.task.title)),
                    Err(error) => app.ui.toast(error.to_string()),
                }
            }
        }
        if let Some(id) = &app.ui.coach.report_id {
            if let Ok(id) = id.parse::<ReportId>() {
                let _ = mark_report_notice_read(&app.ws.store, &id.to_string(), &now);
            }
        }
        return;
    }
    if !app.ui.coach.report_open {
        return;
    }
    let mut close = false;
    let mut kind = app.ui.coach.report_kind;
    let modal = Modal::new(Id::new("new-report")).frame(modal_frame(t)).show(ctx, |ui| {
        ui.set_width(520.0);
        ui.label(rt("New report", 18.0, W::S, t.fg));
        ui.label(rt("Paste a transcript or draft. It is analyzed locally.", 11.0, W::R, t.muted));
        if let Some(index) = segmented(ui, t, "Report kind", &[("Meeting", kind == ReportKind::Meeting), ("Writing", kind == ReportKind::Writing)], 28.0) {
            kind = if index == 0 { ReportKind::Meeting } else { ReportKind::Writing };
            app.ui.coach.report_kind = kind;
        }
        text_input(ui, t, "report-title", "Report title", &mut app.ui.coach.report_title, "Title (optional)", 480.0, 30.0);
        text_area(ui, t, "report-text", "Report text", &mut app.ui.coach.report_text, "Paste here…", 480.0, 180.0);
        ui.horizontal(|ui| {
            if button(ui, t, None, "Cancel", Look::Outline, vec2(0.0, 30.0), true).clicked() {
                close = true;
            }
            let enabled = !app.ui.coach.report_text.trim().is_empty();
            if button(ui, t, None, "Analyze", Look::Primary, vec2(0.0, 30.0), enabled).clicked() {
                let title = app.ui.coach.report_title.trim().to_string();
                let text = app.ui.coach.report_text.clone();
                match ingest_report(&app.ws.store, ReportIngestInput {
                    kind,
                    provider_id: Some(ReportSource::Paste),
                    text: Some(text),
                    title: if title.is_empty() { None } else { Some(title) },
                    occurred_at: None,
                    now: Some(now.clone()),
                }) {
                    Ok(result) => {
                        app.ui.coach.report_open = false;
                        app.ui.coach.report_title.clear();
                        app.ui.coach.report_text.clear();
                        app.ui.coach.report_id = Some(result.report.id.to_string());
                    }
                    Err(error) => app.ui.toast(error.to_string()),
                }
            }
        });
    });
    if close || modal.should_close() {
        app.ui.coach.report_open = false;
    }
}

// ---- Coach settings tab ----

pub fn coach_settings_tab(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let now = app.ws.now();
    ui.label(rt("Coach", 20.0, W::S, t.fg));
    ui.label(rt("Language", 13.0, W::M, t.fg));
    let languages = [("auto", "Auto"), ("en", "English"), ("zh", "中文"), ("es", "Español")];
    let mut settings = app.ws.app_settings.clone();
    if let Some(code) = dropdown(ui, t, "coach-language", "Coach language", &settings.coach.language, &languages.iter().map(|(c, l)| (c.to_string(), l.to_string())).collect::<Vec<_>>(), 200.0) {
        settings.coach.language = code;
        app.ws.save_app_settings(settings.clone());
    }
    ui.add_space(8.0);

    ui.label(rt("Coach syncs", 13.0, W::M, t.fg));
    let syncs = ensure_coach_syncs_at(&app.ws.store, &now).unwrap_or_default();
    for sync in syncs {
        ui.horizontal(|ui| {
            ui.label(rt(sync.name.clone(), 12.0, W::R, t.fg));
            ui.label(rt(format!("{} · {}", sync.time, sync.instructions), 11.0, W::R, t.muted));
            let mut enabled = sync.enabled;
            if toggle(ui, t, &mut enabled).changed() {
                let _ = save_coach_sync(&app.ws.store, &CoachSync { enabled, ..sync.clone() }, &now);
            }
        });
    }
    ui.add_space(8.0);

    ui.label(rt("Memory", 13.0, W::M, t.fg));
    let memory = list_coach_memory(&app.ws.store).unwrap_or_default();
    for entry in &memory {
        ui.horizontal(|ui| {
            ui.label(rt(entry.text.clone(), 12.0, W::R, t.fg));
            if button(ui, t, Some(I::Trash), "", Look::Ghost, vec2(26.0, 24.0), true).clicked() {
                let _ = delete_coach_memory(&app.ws.store, &entry.id.to_string());
            }
        });
    }
    ui.horizontal(|ui| {
        let width = (ui.available_width() - 110.0).max(120.0);
        text_input(ui, t, "coach-new-memory", "New memory", &mut app.ui.coach.loop_name, "Add something your coach should know…", width, 30.0);
        if button(ui, t, None, "Add", Look::Outline, vec2(90.0, 30.0), !app.ui.coach.loop_name.trim().is_empty()).clicked() {
            if let Err(error) = add_coach_memory(&app.ws.store, AddCoachMemoryInput { text: app.ui.coach.loop_name.clone(), source: Some(CoachMemorySource::Manual), now: Some(now.clone()), ..Default::default() }) {
                app.ui.toast(error.to_string());
            } else {
                app.ui.coach.loop_name.clear();
            }
        }
    });
    for question in coach_memory_questions() {
        let existing = memory.iter().find(|e| e.question_key.as_deref() == Some(question.key.as_str()));
        ui.label(rt(question.question.clone(), 12.0, W::M, t.fg));
        if let Some(entry) = existing {
            ui.label(rt(format!("Your answer: {}", entry.text), 11.0, W::R, t.muted));
        }
        ui.horizontal(|ui| {
            let key = format!("answer-{}", question.key);
            let draft = app.ui.coach.memory_drafts.entry(question.key.clone()).or_default();
            text_input(ui, t, key.clone(), &question.question, draft, &question.placeholder, 300.0, 28.0);
            let draft = draft.clone();
            if button(ui, t, None, "Save answer", Look::Outline, vec2(0.0, 28.0), !draft.trim().is_empty()).clicked() {
                if let Err(error) = add_coach_memory(&app.ws.store, AddCoachMemoryInput {
                    text: draft,
                    question_key: Some(question.key.clone()),
                    source: Some(CoachMemorySource::Answer),
                    now: Some(now.clone()),
                    ..Default::default()
                }) {
                    app.ui.toast(error.to_string());
                } else {
                    app.ui.coach.memory_drafts.remove(&question.key);
                }
            }
        });
    }
    ui.add_space(8.0);

    ui.label(rt("AI provider", 13.0, W::M, t.fg));
    ui.label(rt("Local rules work offline with no key. Add your own OpenAI-compatible endpoint to use an LLM instead.", 11.0, W::R, t.muted));
    let mut provider = settings.coach.provider.clone();
    let mut changed = false;
    if let Some(index) = segmented(ui, t, "Coach provider", &[("Local rules", provider.mode == CoachProviderMode::Local), ("OpenAI-compatible", provider.mode == CoachProviderMode::OpenAiCompatible)], 28.0) {
        provider.mode = if index == 0 { CoachProviderMode::Local } else { CoachProviderMode::OpenAiCompatible };
        changed = true;
    }
    if provider.mode == CoachProviderMode::OpenAiCompatible {
        if text_input(ui, t, "provider-base-url", "Provider base URL", &mut provider.base_url, "https://your-provider.example/v1", 480.0, 30.0).changed() {
            changed = true;
        }
        if text_input(ui, t, "provider-model", "Provider model", &mut provider.model, "Model name", 480.0, 30.0).changed() {
            changed = true;
        }
        if text_input(ui, t, "provider-api-key", "Provider API key", &mut provider.api_key, "Stored only on this device", 480.0, 30.0).changed() {
            changed = true;
        }
    }
    if changed {
        settings.coach.provider = provider;
        app.ws.save_app_settings(settings);
    }
}
