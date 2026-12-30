//! Season page and the plan / wrap / restart flows.

use eframe::egui::*;
use sf_core::{
    active_season, add_days, draft_goals_from_ramble, draft_manifesto, followup_questions_for,
    goal_progress, season_day_info, sort_goals, Goal, GoalHandoffAction,
    GoalHandoffEntry, GoalKind, Season, SeasonPlan, SeasonPlanDraftGoal, SeasonPlanDraftGoalKind,
    SeasonPlanFollowup, SeasonPlanStep, SeasonStatus,
};
use std::collections::HashSet;

use crate::app::{ensure_plan_ui, SfApp};
use crate::icons::{goal_icon, icon, I};
use crate::state::{GoalDialogState, Route, SeasonFlow};
use crate::tasks::render_milestone_list;
use crate::theme::{resolve_goal_colors, Theme, W};
use crate::widgets::*;

pub fn season_page(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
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
            let active = active_season(&app.ws.seasons);
            let header_width = ui.available_width();
            let (header, _) = ui.allocate_exact_size(vec2(header_width, 58.0), Sense::hover());
            ui.painter().line_segment(
                [pos2(header.left(), header.bottom()), pos2(header.right(), header.bottom())],
                Stroke::new(1.0, t.border_soft),
            );
            put(
                ui.painter(),
                pos2(header.left() + 16.0, header.top() + 18.0),
                Align2::LEFT_CENTER,
                "Season",
                20.0,
                W::S,
                t.fg,
            );
            if let Some(active) = &active {
                put(
                    ui.painter(),
                    pos2(header.left() + 16.0, header.top() + 40.0),
                    Align2::LEFT_CENTER,
                    &format!(
                        "{} · {}",
                        active.name,
                        format_date_range(&active.start_date, &active.end_date)
                    ),
                    11.0,
                    W::R,
                    t.muted,
                );
                let mut x = header.right() - 12.0;
                let restart_rect = Rect::from_min_size(pos2(x - 108.0, header.center().y - 15.0), vec2(108.0, 30.0));
                let restart = ui.interact(restart_rect, ui.id().with("restart-season"), Sense::click());
                ui.painter().rect(
                    restart_rect,
                    8,
                    if restart.hovered() { t.hover } else { t.card },
                    Stroke::new(1.0, t.border),
                    StrokeKind::Inside,
                );
                put(ui.painter(), restart_rect.center(), Align2::CENTER_CENTER, "Restart season", 11.0, W::M, t.fg);
                restart.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, "Restart season"));
                if restart.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                    app.ui.restart_ui = Default::default();
                    app.ui.restart_ui.keep_memory = true;
                    app.ui.season_flow = Some(SeasonFlow::Restart);
                }
                x -= 116.0;
                let wrap_rect = Rect::from_min_size(pos2(x - 92.0, header.center().y - 15.0), vec2(92.0, 30.0));
                let wrap = ui.interact(wrap_rect, ui.id().with("wrap-season"), Sense::click());
                ui.painter().rect(
                    wrap_rect,
                    8,
                    if wrap.hovered() { t.hover } else { t.card },
                    Stroke::new(1.0, t.border),
                    StrokeKind::Inside,
                );
                put(ui.painter(), wrap_rect.center(), Align2::CENTER_CENTER, "Wrap season", 11.0, W::M, t.fg);
                wrap.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, "Wrap season"));
                if wrap.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                    app.ui.wrap_ui.index = 0;
                    app.ui.season_flow = Some(SeasonFlow::Wrap);
                }
            }
            ScrollArea::vertical()
                .id_salt("season-scroll")
                .auto_shrink([false, false])
                .show(ui, |ui| {
                    ui.add_space(12.0);
                    ui.horizontal(|ui| {
                        ui.add_space(16.0);
                        ui.vertical(|ui| {
                            ui.set_width((width - 34.0).max(240.0));
                            if let Some(active) = active.clone() {
                                render_active_season(app, ui, t, &active);
                            } else {
                                render_kickoff(app, ui, t);
                            }
                            render_completed_and_archived(app, ui, t);
                            render_past_seasons(app, ui, t);
                            ui.add_space(16.0);
                        });
                    });
                });
        });
}

fn render_active_season(app: &mut SfApp, ui: &mut Ui, t: &Theme, season: &Season) {
    let today = app.ws.today.clone();
    let day_info = season_day_info(season, &today);
    Frame::new()
        .fill(t.surface2)
        .stroke(Stroke::new(1.0, t.border_soft))
        .corner_radius(12)
        .inner_margin(14)
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.horizontal(|ui| {
                ui.label(rt(
                    format!("Day {} of {}", day_info.day_number, day_info.total_days),
                    13.0,
                    W::M,
                    t.fg,
                ));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    ui.label(rt(format!("{} days left", day_info.days_left), 11.0, W::R, t.muted));
                });
            });
            ui.add_space(4.0);
            progress(ui, t, day_info.progress, ui.available_width(), 6.0);
            if day_info.is_ended {
                ui.add_space(8.0);
                Frame::new()
                    .fill(t.warning_surface)
                    .stroke(Stroke::new(1.0, t.warning_strong))
                    .corner_radius(8)
                    .inner_margin(8)
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(rt(
                                "This season has ended. Wrap it up to plan the next one.",
                                11.0,
                                W::R,
                                t.warning_text,
                            ));
                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                if button(ui, t, None, "Wrap season", Look::Outline, vec2(96.0, 26.0), true).clicked() {
                                    app.ui.wrap_ui.index = 0;
                                    app.ui.season_flow = Some(SeasonFlow::Wrap);
                                }
                            });
                        });
                    });
            }
        });
    ui.add_space(12.0);
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border_soft))
        .corner_radius(12)
        .inner_margin(14)
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(rt("Your manifesto, signed", 11.0, W::M, t.muted));
            if let Some(manifesto) = &season.manifesto {
                ui.add_space(4.0);
                ui.label(rt(manifesto.clone(), 14.0, W::R, t.fg));
                ui.add_space(4.0);
                let mut signed = String::new();
                if let Some(name) = &season.manifesto_signer_name {
                    signed.push_str(&format!("Signed by {name}"));
                } else {
                    signed.push_str("Signed");
                }
                if let Some(at) = &season.manifesto_signed_at {
                    signed.push_str(&format!(" · {}", format_signed_date(at)));
                }
                ui.label(rt(signed, 11.0, W::R, t.muted));
            } else {
                ui.label(rt("No manifesto signed yet.", 12.0, W::R, t.muted));
            }
        });
    ui.add_space(12.0);
    render_season_goal_section(app, ui, t, GoalKind::Season, "Season goals", "New goal");
    ui.add_space(12.0);
    render_season_goal_section(app, ui, t, GoalKind::Support, "Support areas", "New support area");
}

fn render_kickoff(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    Frame::new()
        .fill(t.card)
        .stroke(Stroke::new(1.0, t.border_soft))
        .corner_radius(12)
        .inner_margin(20)
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            let (badge, _) = ui.allocate_exact_size(vec2(40.0, 40.0), Sense::hover());
            ui.painter().rect_filled(badge, 10, t.coach_surface);
            icon(ui.painter(), I::Compass, badge.center(), 20.0, t.coach_text);
            ui.add_space(8.0);
            ui.label(rt("Let's kick off your Season", 20.0, W::S, t.fg));
            ui.label(rt(
                "We'll build a plan that fits your life, choose your goals and plan your first day.",
                12.0,
                W::R,
                t.muted,
            ));
            ui.label(rt(
                "Nothing has to be perfect today. We'll refine it as the Season goes on.",
                12.0,
                W::R,
                t.muted,
            ));
            ui.add_space(8.0);
            if button(ui, t, None, "Kick off your Season", Look::Primary, vec2(220.0, 36.0), true).clicked() {
                app.ui.route = Route::Season;
                app.ws.ensure_season_plan();
                app.ui.plan_ui.loaded_id = None;
                app.ui.season_flow = Some(SeasonFlow::Plan);
            }
            if button(ui, t, None, "Schedule for later", Look::Outline, vec2(220.0, 36.0), true).clicked() {
                app.ui.toast("You can kick off your Season anytime.");
            }
        });
}

fn render_season_goal_section(
    app: &mut SfApp,
    ui: &mut Ui,
    t: &Theme,
    kind: GoalKind,
    heading: &str,
    add_label: &str,
) {
    ui.horizontal(|ui| {
        ui.label(rt(heading, 11.0, W::M, t.muted));
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            let (rect, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
            if icon_btn(ui, rect, ("season-add", heading), I::Plus, 14.0, t, add_label).clicked() {
                app.ui.goal_dialog = Some(GoalDialogState::create(if kind == GoalKind::Season {
                    GoalKind::Season
                } else {
                    GoalKind::Support
                }));
            }
        });
    });
    let visible_goals: Vec<Goal> = sort_goals(
        &app.ws
            .goals
            .iter()
            .filter(|goal| {
                !goal.archived
                    && (app.ui.show_completed_goals || goal.completed_at.is_none())
                    && match kind {
                        GoalKind::Season => goal.kind == GoalKind::Season,
                        _ => goal.kind == GoalKind::Support || goal.kind == GoalKind::Inbox,
                    }
            })
            .cloned()
            .collect::<Vec<_>>(),
    );
    if visible_goals.is_empty() {
        ui.label(rt(
            if kind == GoalKind::Season {
                "No season goals yet."
            } else {
                "No support areas yet."
            },
            11.0,
            W::R,
            t.muted,
        ));
        return;
    }
    let movable: Vec<sf_core::GoalId> = visible_goals
        .iter()
        .filter(|goal| goal.kind != GoalKind::Inbox)
        .map(|goal| goal.id)
        .collect();
    let today = app.ws.today.clone();
    for goal in visible_goals {
        let colors = resolve_goal_colors(Some(&goal.color), t.dark);
        let progress = goal_progress(goal.id, &app.ws.tasks, &app.ws.milestones, &today);
        let index = movable.iter().position(|id| *id == goal.id);
        let can_up = index.is_some_and(|index| index > 0);
        let can_down = index.is_some_and(|index| index + 1 < movable.len());
        Frame::new()
            .fill(t.card)
            .stroke(Stroke::new(1.0, t.border_soft))
            .corner_radius(12)
            .inner_margin(12)
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    let (badge, _) = ui.allocate_exact_size(vec2(28.0, 28.0), Sense::hover());
                    ui.painter().rect_filled(badge, 8, colors.event_color);
                    icon(ui.painter(), goal_icon(&goal.icon), badge.center(), 16.0, colors.text_color);
                    ui.vertical(|ui| {
                        ui.label(rt(goal.name.clone(), 13.0, W::S, t.fg));
                        ui.label(rt(
                            format!(
                                "{}/{} tasks · {}/{} milestones",
                                progress.completed_tasks,
                                progress.total_tasks,
                                progress.completed_milestones,
                                progress.total_milestones
                            ),
                            11.0,
                            W::R,
                            t.muted,
                        ));
                    });
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        app.open_goal_menu(ui, t, &goal, can_up, can_down);
                    });
                });
                if goal.kind != GoalKind::Inbox {
                    ui.add_space(4.0);
                    render_milestone_list(app, ui, t, &goal);
                }
            });
        ui.add_space(8.0);
    }
}

fn render_completed_and_archived(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let completed: Vec<Goal> = sort_goals(
        &app.ws
            .goals
            .iter()
            .filter(|goal| !goal.archived && goal.completed_at.is_some())
            .cloned()
            .collect::<Vec<_>>(),
    );
    if !completed.is_empty() {
        let label = if app.ui.show_completed_goals {
            "Hide completed".to_string()
        } else {
            format!("Show completed ({})", completed.len())
        };
        if button(
            ui,
            t,
            None,
            &label,
            if app.ui.show_completed_goals { Look::Primary } else { Look::Outline },
            vec2(180.0, 30.0),
            true,
        )
        .clicked()
        {
            app.ui.show_completed_goals = !app.ui.show_completed_goals;
        }
        ui.add_space(4.0);
    }
    let archived: Vec<Goal> = sort_goals(
        &app.ws
            .goals
            .iter()
            .filter(|goal| goal.archived)
            .cloned()
            .collect::<Vec<_>>(),
    );
    if archived.is_empty() {
        return;
    }
    let label = format!("Show archived ({})", archived.len());
    if button(
        ui,
        t,
        None,
        &label,
        if app.ui.show_archived_goals { Look::Primary } else { Look::Outline },
        vec2(170.0, 30.0),
        true,
    )
    .clicked()
    {
        app.ui.show_archived_goals = !app.ui.show_archived_goals;
    }
    if app.ui.show_archived_goals {
        ui.add_space(4.0);
        for goal in archived {
            let colors = resolve_goal_colors(Some(&goal.color), t.dark);
            Frame::new()
                .fill(t.surface2)
                .stroke(Stroke::new(1.0, t.border_soft))
                .corner_radius(12)
                .inner_margin(10)
                .show(ui, |ui| {
                    ui.set_width(ui.available_width());
                    ui.horizontal(|ui| {
                        let (badge, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                        ui.painter().rect_filled(badge, 6, colors.event_color);
                        icon(ui.painter(), goal_icon(&goal.icon), badge.center(), 14.0, colors.text_color);
                        ui.vertical(|ui| {
                            ui.label(rt(goal.name.clone(), 12.0, W::R, t.fg));
                            ui.label(rt("Archived", 11.0, W::R, t.muted));
                        });
                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                            let delete_label = format!("Delete archived {}", goal.name);
                            let delete = button(ui, t, None, "Delete", Look::Danger, vec2(62.0, 26.0), true);
                            delete.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &delete_label));
                            if delete.clicked() {
                                app.ui.delete_goal_target = Some(goal.clone());
                            }
                            let restore_label = format!("Restore {}", goal.name);
                            let restore = button(ui, t, None, "Restore", Look::Outline, vec2(68.0, 26.0), true);
                            restore.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, &restore_label));
                            if restore.clicked() {
                                app.ws.set_goal_archived(goal.id, false);
                                app.ui.toast(format!("Restored “{}”", goal.name));
                            }
                        });
                    });
                });
            ui.add_space(4.0);
        }
    }
    ui.add_space(8.0);
}

fn render_past_seasons(app: &mut SfApp, ui: &mut Ui, t: &Theme) {
    let mut past: Vec<Season> = app
        .ws
        .seasons
        .iter()
        .filter(|season| season.status == SeasonStatus::Completed)
        .cloned()
        .collect();
    past.sort_by(|a, b| b.start_date.as_str().cmp(a.start_date.as_str()));
    if past.is_empty() {
        return;
    }
    ui.label(rt("Past seasons", 11.0, W::M, t.muted));
    for season in past {
        Frame::new()
            .fill(t.surface2)
            .stroke(Stroke::new(1.0, t.border_soft))
            .corner_radius(12)
            .inner_margin(12)
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    ui.label(rt(season.name.clone(), 12.0, W::M, t.fg));
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.label(rt(
                            format_date_range(&season.start_date, &season.end_date),
                            11.0,
                            W::R,
                            t.muted,
                        ));
                    });
                });
                if let Some(manifesto) = &season.manifesto {
                    ui.label(rt(manifesto.clone(), 11.0, W::R, t.muted));
                }
                if let Some(wrapped) = &season.wrapped_at {
                    ui.label(rt(
                        format!("Wrapped {}", format_signed_date(wrapped)),
                        11.0,
                        W::R,
                        t.muted,
                    ));
                }
            });
        ui.add_space(4.0);
    }
}

// ---- flows ----

pub fn render_season_flows(app: &mut SfApp, ctx: &Context, t: &Theme) {
    match app.ui.season_flow {
        Some(SeasonFlow::Plan) => render_plan_flow(app, ctx, t),
        Some(SeasonFlow::Wrap) => {
            if let Some(season) = active_season(&app.ws.seasons) {
                render_wrap_flow(app, ctx, t, &season);
            } else {
                app.ui.season_flow = None;
            }
        }
        Some(SeasonFlow::Restart) => {
            if let Some(season) = active_season(&app.ws.seasons) {
                render_restart_dialog(app, ctx, t, &season);
            } else {
                app.ui.season_flow = None;
            }
        }
        None => {}
    }
}

fn current_plan(app: &mut SfApp) -> Option<SeasonPlan> {
    let plan = app.ws.season_plans.first().cloned()?;
    let mut plan = plan;
    plan.ramble_text = app.ui.plan_ui.ramble.clone();
    plan.manifesto_text = app.ui.plan_ui.manifesto.clone();
    plan.signer_name = app.ui.plan_ui.signer.clone();
    plan.followups = app.ui.plan_ui.followups.clone();
    Some(plan)
}

fn save_plan(app: &mut SfApp, plan: SeasonPlan) {
    app.ws.save_season_plan(plan);
}

fn plan_goal_names(app: &SfApp, plan: &SeasonPlan) -> Vec<String> {
    let existing: Vec<String> = app
        .ws
        .goals
        .iter()
        .filter(|goal| {
            goal.kind != GoalKind::Inbox
                && !goal.archived
                && plan.selected_goal_ids.contains(&goal.id)
        })
        .map(|goal| goal.name.clone())
        .collect();
    let drafts: Vec<String> = plan
        .draft_goals
        .iter()
        .map(|draft| draft.name.trim().to_string())
        .filter(|name| !name.is_empty())
        .collect();
    existing.into_iter().chain(drafts).collect()
}

fn render_plan_flow(app: &mut SfApp, ctx: &Context, t: &Theme) {
    if app.ws.season_plans.is_empty() {
        app.ws.ensure_season_plan();
    }
    ensure_plan_ui(app);
    if let Some((season, goal_count)) = app.ui.plan_ui.signed.clone() {
        let mut close_season = false;
        let mut close_calendar = false;
        let modal = Modal::new(Id::new("season-ready"))
            .backdrop_color(t.scrim)
            .frame(modal_frame(t))
            .show(ctx, |ui| {
                ui.set_width(480.0);
                let (badge, _) = ui.allocate_exact_size(vec2(40.0, 40.0), Sense::hover());
                ui.painter().rect_filled(badge, 10, t.coach_surface);
                icon(ui.painter(), I::Compass, badge.center(), 20.0, t.coach_text);
                ui.add_space(6.0);
                ui.label(rt("Your season is live", 20.0, W::S, t.fg));
                ui.label(rt(
                    format!(
                        "{} · {} · {} {}",
                        season.name,
                        format_date_range(&season.start_date, &season.end_date),
                        goal_count,
                        if goal_count == 1 { "goal" } else { "goals" }
                    ),
                    12.0,
                    W::R,
                    t.muted,
                ));
                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    if button(ui, t, None, "Open my season", Look::Primary, vec2(130.0, 34.0), true).clicked() {
                        close_season = true;
                    }
                    if button(ui, t, None, "Open calendar", Look::Outline, vec2(120.0, 34.0), true).clicked() {
                        close_calendar = true;
                    }
                });
            });
        let _ = modal;
        if close_season || close_calendar {
            if let Some(plan) = app.ws.season_plans.first().cloned() {
                app.ws.delete_season_plan(plan.id);
            }
            app.ui.season_flow = None;
            app.ui.plan_ui = Default::default();
            if close_calendar {
                app.ui.route = Route::Calendar;
            }
        }
        return;
    }
    let Some(plan) = current_plan(app) else {
        app.ui.season_flow = None;
        return;
    };
    let steps = [
        SeasonPlanStep::Intro,
        SeasonPlanStep::Duration,
        SeasonPlanStep::SelectGoals,
        SeasonPlanStep::Ramble,
        SeasonPlanStep::Followups,
        SeasonPlanStep::Review,
        SeasonPlanStep::Manifesto,
    ];
    let step_index = steps.iter().position(|step| *step == plan.step).unwrap_or(0);
    let today = app.ws.today.clone();
    let start_date = if plan.start_date < today {
        today.clone()
    } else {
        plan.start_date.clone()
    };
    let end_date = add_days(&start_date, plan.duration_weeks as i64 * 7 - 1);
    let mut close = false;
    let mut next_step: Option<SeasonPlanStep> = None;
    let mut back_step: Option<SeasonPlanStep> = None;
    let mut primary_action: Option<PlanPrimary> = None;
    let mut updated_plan = plan.clone();
    let mut changed = false;
    let modal = Modal::new(Id::new("plan-season"))
        .backdrop_color(t.scrim)
        .frame(modal_frame(t))
        .show(ctx, |ui| {
            ui.set_width(620.0);
            ui.horizontal(|ui| {
                ui.vertical(|ui| {
                    ui.label(rt(
                        format!("Step {} of {}", step_index + 1, steps.len()),
                        11.0,
                        W::M,
                        t.muted,
                    ));
                    progress(ui, t, (step_index + 1) as f64 / steps.len() as f64, 520.0, 4.0);
                });
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    let (rect, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                    if icon_btn(ui, rect, "exit-plan", I::Close, 14.0, t, "Exit season planning").clicked() {
                        close = true;
                    }
                });
            });
            ui.add_space(8.0);
            ScrollArea::vertical()
                .id_salt("plan-scroll")
                .max_height(500.0)
                .show(ui, |ui| {
                    ui.set_width(600.0);
                    match plan.step {
                        SeasonPlanStep::Intro => {
                            let (badge, _) = ui.allocate_exact_size(vec2(40.0, 40.0), Sense::hover());
                            ui.painter().rect_filled(badge, 10, t.coach_surface);
                            icon(ui.painter(), I::Compass, badge.center(), 20.0, t.coach_text);
                            ui.add_space(6.0);
                            ui.label(rt("Let's kick off your Season", 20.0, W::S, t.fg));
                            ui.label(rt(
                                "We'll build a plan that fits your life, choose your goals and plan your first day.",
                                12.0,
                                W::R,
                                t.muted,
                            ));
                            ui.label(rt(
                                "Nothing has to be perfect today. We'll refine it as the Season goes on.",
                                12.0,
                                W::R,
                                t.muted,
                            ));
                        }
                        SeasonPlanStep::Duration => {
                            let has_previous = !app.ws.seasons.is_empty();
                            ui.label(rt(
                                if has_previous {
                                    "How long should your next season be?"
                                } else {
                                    "How long should your first season be?"
                                },
                                20.0,
                                W::S,
                                t.fg,
                            ));
                            ui.label(rt(
                                "Most people start with a 12 week season. Short enough to stay intentional. Long enough to make real progress.",
                                12.0,
                                W::R,
                                t.muted,
                            ));
                            ui.add_space(6.0);
                            let selected = if app.ui.plan_ui.custom_duration {
                                "custom"
                            } else if plan.duration_weeks == 4 {
                                "4w"
                            } else {
                                "12w"
                            };
                            let mut choose: Option<Option<u32>> = None;
                            for (id, label, description, weeks) in [
                                ("12w", "12 weeks", "A balanced timeframe for meaningful progress", Some(12u32)),
                                ("4w", "4 weeks", "A shorter sprint for immediate focus", Some(4u32)),
                                ("custom", "Set your own", "Choose a custom season length that adapts to you", None),
                            ] {
                                let active = selected == id;
                                let (rect, _) = ui.allocate_exact_size(vec2(600.0, 54.0), Sense::hover());
                                let r = ui.interact(rect, ui.id().with(("duration-opt", id)), Sense::click());
                                ui.painter().rect(
                                    rect,
                                    10,
                                    if active { t.selected } else if r.hovered() { t.hover } else { t.card },
                                    Stroke::new(1.0, if active { t.fg } else { t.border }),
                                    StrokeKind::Inside,
                                );
                                put(
                                    ui.painter(),
                                    pos2(rect.left() + 12.0, rect.top() + 17.0),
                                    Align2::LEFT_CENTER,
                                    label,
                                    13.0,
                                    W::S,
                                    t.fg,
                                );
                                if id == "12w" {
                                    let badge = Rect::from_min_size(pos2(rect.left() + 96.0, rect.top() + 7.0), vec2(86.0, 20.0));
                                    ui.painter().rect_filled(badge, 10, t.coach_surface);
                                    put(ui.painter(), badge.center(), Align2::CENTER_CENTER, "Recommended", 10.0, W::M, t.coach_text);
                                }
                                put(
                                    ui.painter(),
                                    pos2(rect.left() + 12.0, rect.top() + 37.0),
                                    Align2::LEFT_CENTER,
                                    description,
                                    11.0,
                                    W::R,
                                    t.muted,
                                );
                                r.widget_info(|| WidgetInfo::labeled(WidgetType::Button, true, label));
                                if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                                    choose = Some(weeks);
                                }
                                ui.add_space(4.0);
                            }
                            if let Some(weeks) = choose {
                                match weeks {
                                    Some(weeks) => {
                                        app.ui.plan_ui.custom_duration = false;
                                        updated_plan.duration_weeks = weeks;
                                        changed = true;
                                    }
                                    None => app.ui.plan_ui.custom_duration = true,
                                }
                            }
                            if app.ui.plan_ui.custom_duration {
                                ui.add_space(4.0);
                                ui.label(rt("Season length in weeks", 11.0, W::R, t.muted));
                                let resp = text_input(
                                    ui,
                                    t,
                                    "custom-weeks",
                                    "Season length in weeks",
                                    &mut app.ui.plan_ui.custom_weeks,
                                    "6",
                                    120.0,
                                    30.0,
                                );
                                if resp.changed() {
                                    if let Ok(weeks) = app.ui.plan_ui.custom_weeks.trim().parse::<u32>() {
                                        updated_plan.duration_weeks = weeks.clamp(1, 52);
                                        changed = true;
                                    }
                                }
                            }
                            ui.add_space(6.0);
                            ui.label(rt(
                                format!(
                                    "Starts {} · Ends {}",
                                    format_long_date(&start_date),
                                    format_long_date(&end_date)
                                ),
                                11.0,
                                W::R,
                                t.muted,
                            ));
                        }
                        SeasonPlanStep::SelectGoals => {
                            ui.label(rt(
                                "Which of your existing goals and areas would you like to make progress on",
                                20.0,
                                W::S,
                                t.fg,
                            ));
                            ui.label(rt(
                                "Selected goals become this season's Season goals. The rest become support areas.",
                                12.0,
                                W::R,
                                t.muted,
                            ));
                            ui.add_space(6.0);
                            let existing: Vec<Goal> = sort_goals(
                                &app.ws
                                    .goals
                                    .iter()
                                    .filter(|goal| goal.kind != GoalKind::Inbox && !goal.archived)
                                    .cloned()
                                    .collect::<Vec<_>>(),
                            );
                            if existing.is_empty() {
                                ui.label(rt("No existing goals yet. Add a goal below.", 11.0, W::R, t.muted));
                            }
                            for goal in existing {
                                let selected = plan.selected_goal_ids.contains(&goal.id);
                                let colors = resolve_goal_colors(Some(&goal.color), t.dark);
                                let (rect, _) = ui.allocate_exact_size(vec2(600.0, 36.0), Sense::hover());
                                let r = ui.interact(rect, ui.id().with(("plan-goal", goal.id)), Sense::click());
                                if r.hovered() {
                                    ui.painter().rect_filled(rect, 8, t.hover);
                                }
                                let box_rect = Rect::from_min_size(pos2(rect.left() + 8.0, rect.center().y - 7.0), vec2(14.0, 14.0));
                                ui.painter().rect(
                                    box_rect,
                                    3,
                                    if selected { t.fg } else { t.card },
                                    Stroke::new(1.0, if selected { t.fg } else { t.border_strong }),
                                    StrokeKind::Inside,
                                );
                                if selected {
                                    icon(ui.painter(), I::Check, box_rect.center(), 10.0, t.on_primary);
                                }
                                let badge = Rect::from_center_size(pos2(rect.left() + 40.0, rect.center().y), vec2(24.0, 24.0));
                                ui.painter().rect_filled(badge, 6, colors.event_color);
                                icon(ui.painter(), goal_icon(&goal.icon), badge.center(), 14.0, colors.text_color);
                                put_cut(
                                    ui.painter(),
                                    pos2(rect.left() + 58.0, rect.center().y),
                                    &goal.name,
                                    12.0,
                                    W::R,
                                    t.fg,
                                    400.0,
                                );
                                put(
                                    ui.painter(),
                                    pos2(rect.right() - 8.0, rect.center().y),
                                    Align2::RIGHT_CENTER,
                                    if goal.kind == GoalKind::Season { "Season goal" } else { "Support area" },
                                    11.0,
                                    W::R,
                                    t.muted,
                                );
                                let label = format!("Select goal {}", goal.name);
                                r.widget_info(|| WidgetInfo::labeled(WidgetType::Checkbox, true, &label));
                                if r.on_hover_cursor(CursorIcon::PointingHand).clicked() {
                                    if selected {
                                        updated_plan.selected_goal_ids.retain(|id| *id != goal.id);
                                    } else {
                                        updated_plan.selected_goal_ids.push(goal.id);
                                    }
                                    changed = true;
                                }
                            }
                            if !plan.draft_goals.is_empty() {
                                ui.add_space(4.0);
                                ui.label(rt("New goals", 11.0, W::M, t.muted));
                                for draft in &plan.draft_goals {
                                    ui.horizontal(|ui| {
                                        let colors = resolve_goal_colors(Some(&draft.color), t.dark);
                                        let (badge, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                                        ui.painter().rect_filled(badge, 6, colors.event_color);
                                        icon(ui.painter(), goal_icon(&draft.icon), badge.center(), 14.0, colors.text_color);
                                        ui.label(rt(draft.name.clone(), 12.0, W::R, t.fg));
                                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                            let label = format!("Remove new goal {}", draft.name);
                                            let (rect, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                                            if icon_btn(ui, rect, ("remove-draft", &draft.key), I::Close, 13.0, t, &label).clicked() {
                                                updated_plan.draft_goals.retain(|item| item.key != draft.key);
                                                changed = true;
                                            }
                                        });
                                    });
                                }
                            }
                            ui.add_space(4.0);
                            ui.horizontal(|ui| {
                                let resp = text_input(
                                    ui,
                                    t,
                                    "plan-add-goal",
                                    "Add goal",
                                    &mut app.ui.plan_ui.new_goal,
                                    "Add a goal...",
                                    480.0,
                                    32.0,
                                );
                                if button(ui, t, Some(I::Plus), "Add goal", Look::Outline, vec2(100.0, 32.0), true).clicked()
                                    || (resp.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)))
                                {
                                    if let Some(draft) = make_draft_goal(app, &plan) {
                                        updated_plan.draft_goals.push(draft);
                                        changed = true;
                                    }
                                }
                            });
                        }
                        SeasonPlanStep::Ramble => {
                            ui.label(rt(
                                format!(
                                    "Imagine it's {}. What would you like to have achieved or experienced by then?",
                                    format_long_date(&end_date)
                                ),
                                20.0,
                                W::S,
                                t.fg,
                            ));
                            ui.label(rt(
                                "The more you share, the sharper the goals we suggest.",
                                12.0,
                                W::R,
                                t.muted,
                            ));
                            ui.add_space(6.0);
                            let resp = text_area(
                                ui,
                                t,
                                "season-ramble",
                                "Season ramble",
                                &mut app.ui.plan_ui.ramble,
                                "Projects, habits, how you want to feel by then.",
                                600.0,
                                160.0,
                            );
                            if resp.changed() {
                                updated_plan.ramble_text = app.ui.plan_ui.ramble.clone();
                                changed = true;
                            }
                        }
                        SeasonPlanStep::Followups => {
                            ui.label(rt("Follow up questions", 20.0, W::S, t.fg));
                            ui.label(rt("Your answers shape the plan.", 12.0, W::R, t.muted));
                            ui.add_space(6.0);
                            let questions: Vec<String> = app
                                .ui
                                .plan_ui
                                .followups
                                .iter()
                                .map(|followup| followup.question.clone())
                                .collect();
                            for (index, question) in questions.iter().enumerate() {
                                ui.label(rt(question.clone(), 12.0, W::R, t.fg));
                                let label = format!("Answer: {question}");
                                let mut answer = app
                                    .ui
                                    .plan_ui
                                    .followups
                                    .get(index)
                                    .map(|followup| followup.answer.clone())
                                    .unwrap_or_default();
                                let resp = text_area(
                                    ui,
                                    t,
                                    ("followup-answer", index),
                                    &label,
                                    &mut answer,
                                    "Type your answer...",
                                    600.0,
                                    70.0,
                                );
                                if resp.changed() {
                                    if let Some(followup) = app.ui.plan_ui.followups.get_mut(index) {
                                        followup.answer = answer;
                                    }
                                    updated_plan.followups = app.ui.plan_ui.followups.clone();
                                    changed = true;
                                }
                                ui.add_space(4.0);
                            }
                        }
                        SeasonPlanStep::Review => {
                            ui.label(rt("Your plan for this season", 20.0, W::S, t.fg));
                            ui.label(rt("Based on everything we've heard so far.", 12.0, W::R, t.muted));
                            ui.add_space(6.0);
                            for goal in app
                                .ws
                                .goals
                                .iter()
                                .filter(|goal| goal.kind != GoalKind::Inbox && !goal.archived && plan.selected_goal_ids.contains(&goal.id))
                                .cloned()
                                .collect::<Vec<_>>()
                            {
                                let colors = resolve_goal_colors(Some(&goal.color), t.dark);
                                ui.horizontal(|ui| {
                                    let (badge, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                                    ui.painter().rect_filled(badge, 6, colors.event_color);
                                    icon(ui.painter(), goal_icon(&goal.icon), badge.center(), 14.0, colors.text_color);
                                    ui.label(rt(goal.name.clone(), 12.0, W::R, t.fg));
                                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                        ui.label(rt("Season goal", 11.0, W::R, t.muted));
                                    });
                                });
                            }
                            let mut drafts = updated_plan.draft_goals.clone();
                            let mut remove_key: Option<String> = None;
                            for (index, draft) in drafts.iter_mut().enumerate() {
                                ui.horizontal(|ui| {
                                    let colors = resolve_goal_colors(Some(&draft.color), t.dark);
                                    let (badge, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                                    ui.painter().rect_filled(badge, 6, colors.event_color);
                                    icon(ui.painter(), goal_icon(&draft.icon), badge.center(), 14.0, colors.text_color);
                                    let name_label = format!("Draft goal {} name", index + 1);
                                    let name_resp = text_input(
                                        ui,
                                        t,
                                        ("draft-name", index),
                                        &name_label,
                                        &mut draft.name,
                                        "Goal name",
                                        360.0,
                                        28.0,
                                    );
                                    if name_resp.changed() {
                                        changed = true;
                                    }
                                    let kind_label = format!("Draft goal {} kind", index + 1);
                                    let current = if draft.kind == SeasonPlanDraftGoalKind::Season {
                                        "Season goal"
                                    } else {
                                        "Support area"
                                    };
                                    let options = vec![
                                        ("season".to_string(), "Season goal".to_string()),
                                        ("support".to_string(), "Support area".to_string()),
                                    ];
                                    if let Some(selected) = dropdown(ui, t, ("draft-kind", index), &kind_label, current, &options, 110.0) {
                                        let next_kind = if selected == "support" {
                                            SeasonPlanDraftGoalKind::Support
                                        } else {
                                            SeasonPlanDraftGoalKind::Season
                                        };
                                        if next_kind != draft.kind {
                                            draft.kind = next_kind;
                                            changed = true;
                                        }
                                    }
                                    let remove_label = format!("Remove draft goal {}", draft.name);
                                    let (rect, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                                    if icon_btn(ui, rect, ("remove-draft-review", &draft.key), I::Close, 13.0, t, &remove_label).clicked() {
                                        remove_key = Some(draft.key.clone());
                                    }
                                });
                            }
                            if let Some(key) = remove_key {
                                drafts.retain(|draft| draft.key != key);
                                changed = true;
                            }
                            updated_plan.draft_goals = drafts;
                            if plan_goal_names(app, &updated_plan).is_empty() {
                                ui.label(rt("Add at least one goal to continue.", 11.0, W::R, t.muted));
                            }
                            ui.add_space(4.0);
                            ui.horizontal(|ui| {
                                let resp = text_input(
                                    ui,
                                    t,
                                    "review-add-goal",
                                    "Add goal",
                                    &mut app.ui.plan_ui.new_goal,
                                    "Add a goal...",
                                    480.0,
                                    32.0,
                                );
                                if button(ui, t, Some(I::Plus), "Add goal", Look::Outline, vec2(100.0, 32.0), true).clicked()
                                    || (resp.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)))
                                {
                                    if let Some(draft) = make_draft_goal(app, &updated_plan) {
                                        updated_plan.draft_goals.push(draft);
                                        changed = true;
                                    }
                                }
                            });
                        }
                        SeasonPlanStep::Manifesto => {
                            ui.label(rt("A commitment to yourself", 20.0, W::S, t.fg));
                            ui.label(rt(
                                "Sign it to make it real. You can revisit it any time this season.",
                                12.0,
                                W::R,
                                t.muted,
                            ));
                            ui.add_space(6.0);
                            let resp = text_area(
                                ui,
                                t,
                                "manifesto",
                                "Manifesto",
                                &mut app.ui.plan_ui.manifesto,
                                "Write your commitment...",
                                600.0,
                                160.0,
                            );
                            if resp.changed() {
                                updated_plan.manifesto_text = app.ui.plan_ui.manifesto.clone();
                                changed = true;
                            }
                            ui.add_space(6.0);
                            ui.label(rt("Signer name", 11.0, W::R, t.muted));
                            let signer = text_input(
                                ui,
                                t,
                                "signer-name",
                                "Signer name",
                                &mut app.ui.plan_ui.signer,
                                "Your name",
                                260.0,
                                32.0,
                            );
                            if signer.changed() {
                                updated_plan.signer_name = app.ui.plan_ui.signer.clone();
                                changed = true;
                            }
                        }
                        SeasonPlanStep::Done => {}
                    }
                });
            ui.add_space(8.0);
            ui.separator();
            ui.horizontal(|ui| {
                if step_index > 0
                    && button(ui, t, None, "Back", Look::Outline, vec2(70.0, 34.0), true).clicked()
                {
                    back_step = Some(steps[step_index - 1]);
                }
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    match plan.step {
                        SeasonPlanStep::Intro => {
                            if button(ui, t, None, "Continue", Look::Primary, vec2(96.0, 34.0), true).clicked() {
                                next_step = Some(SeasonPlanStep::Duration);
                            }
                        }
                        SeasonPlanStep::Duration => {
                            if button(ui, t, None, "Continue", Look::Primary, vec2(96.0, 34.0), true).clicked() {
                                next_step = Some(SeasonPlanStep::SelectGoals);
                            }
                        }
                        SeasonPlanStep::SelectGoals => {
                            if button(ui, t, None, "Continue", Look::Primary, vec2(96.0, 34.0), true).clicked() {
                                next_step = Some(SeasonPlanStep::Ramble);
                            }
                        }
                        SeasonPlanStep::Ramble => {
                            let enabled = !plan.ramble_text.trim().is_empty();
                            if button(ui, t, None, "Shape my goals", Look::Primary, vec2(130.0, 34.0), enabled).clicked() && enabled {
                                primary_action = Some(PlanPrimary::ShapeGoals);
                            }
                        }
                        SeasonPlanStep::Followups => {
                            if button(ui, t, None, "Continue", Look::Primary, vec2(96.0, 34.0), true).clicked() {
                                next_step = Some(SeasonPlanStep::Review);
                            }
                            if button(ui, t, None, "Skip the questions", Look::Outline, vec2(150.0, 34.0), true).clicked() {
                                next_step = Some(SeasonPlanStep::Review);
                            }
                        }
                        SeasonPlanStep::Review => {
                            let enabled = !plan_goal_names(app, &plan).is_empty();
                            if button(ui, t, None, "Continue", Look::Primary, vec2(96.0, 34.0), enabled).clicked() && enabled {
                                primary_action = Some(PlanPrimary::ToManifesto);
                            }
                        }
                        SeasonPlanStep::Manifesto => {
                            let enabled = !plan.manifesto_text.trim().is_empty() && !plan.signer_name.trim().is_empty();
                            if button(ui, t, None, "Sign my commitment", Look::Primary, vec2(150.0, 34.0), enabled).clicked() && enabled {
                                primary_action = Some(PlanPrimary::Sign);
                            }
                        }
                        SeasonPlanStep::Done => {}
                    }
                });
            });
        });
    let _ = modal;
    if changed {
        updated_plan.updated_at = sf_core::Timestamp::now();
        save_plan(app, updated_plan.clone());
    }
    if let Some(step) = back_step {
        let mut plan = updated_plan.clone();
        plan.step = step;
        save_plan(app, plan);
    }
    if let Some(step) = next_step {
        let mut plan = updated_plan.clone();
        plan.step = step;
        save_plan(app, plan);
    }
    if let Some(action) = primary_action {
        match action {
            PlanPrimary::ShapeGoals => {
                let mut plan = updated_plan.clone();
                let ramble = plan.ramble_text.trim().to_string();
                if !ramble.is_empty() {
                    let existing_names = plan_goal_names(app, &plan);
                    let now_ms = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_millis())
                        .unwrap_or(0);
                    let suggested: Vec<SeasonPlanDraftGoal> = draft_goals_from_ramble(&ramble, &existing_names)
                        .into_iter()
                        .enumerate()
                        .map(|(index, mut draft)| {
                            draft.key = format!("ramble-{now_ms}-{index}");
                            draft
                        })
                        .collect();
                    let questions = followup_questions_for(&ramble);
                    let followups: Vec<SeasonPlanFollowup> = questions
                        .iter()
                        .map(|question| SeasonPlanFollowup {
                            question: question.clone(),
                            answer: plan
                                .followups
                                .iter()
                                .find(|item| &item.question == question)
                                .map(|item| item.answer.clone())
                                .unwrap_or_default(),
                        })
                        .collect();
                    plan.followups = followups.clone();
                    plan.draft_goals.extend(suggested);
                    plan.step = SeasonPlanStep::Followups;
                    app.ui.plan_ui.followups = followups;
                    save_plan(app, plan);
                }
            }
            PlanPrimary::ToManifesto => {
                let mut plan = updated_plan.clone();
                let names = plan_goal_names(app, &plan);
                if !names.is_empty() {
                    if plan.manifesto_text.trim().is_empty() {
                        plan.manifesto_text = draft_manifesto(&names, &plan.followups);
                    }
                    if plan.signer_name.trim().is_empty() {
                        plan.signer_name = "Jerrison Li".to_string();
                    }
                    plan.step = SeasonPlanStep::Manifesto;
                    app.ui.plan_ui.manifesto = plan.manifesto_text.clone();
                    app.ui.plan_ui.signer = plan.signer_name.clone();
                    save_plan(app, plan);
                }
            }
            PlanPrimary::Sign => {
                let plan = updated_plan.clone();
                if !plan.manifesto_text.trim().is_empty() && !plan.signer_name.trim().is_empty() {
                    let result = app.ws.sign_season_plan(&plan);
                    if let Some(error) = app.ws.take_error() {
                        app.ui.toast(format!("Couldn't start the season: {error}"));
                    } else {
                        let goal_count = result
                            .goals
                            .iter()
                            .filter(|goal| goal.kind == GoalKind::Season && !goal.archived)
                            .count();
                        app.ui.plan_ui.signed = Some((result.season.clone(), goal_count));
                        app.ui.toast(format!("{} is live.", result.season.name));
                    }
                }
            }
        }
    }
    if close {
        app.ui.season_flow = None;
    }
}

enum PlanPrimary {
    ShapeGoals,
    ToManifesto,
    Sign,
}

fn make_draft_goal(app: &mut SfApp, plan: &SeasonPlan) -> Option<SeasonPlanDraftGoal> {
    let name = app.ui.plan_ui.new_goal.trim().to_string();
    if name.is_empty() {
        return None;
    }
    let taken: HashSet<String> = app
        .ws
        .goals
        .iter()
        .filter(|goal| plan.selected_goal_ids.contains(&goal.id))
        .map(|goal| goal.name.trim().to_lowercase())
        .chain(plan.draft_goals.iter().map(|goal| goal.name.trim().to_lowercase()))
        .collect();
    app.ui.plan_ui.new_goal.clear();
    if taken.contains(&name.to_lowercase()) {
        return None;
    }
    let suggestion = draft_goals_from_ramble(&name, &[]).into_iter().next();
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    Some(SeasonPlanDraftGoal {
        key: format!("draft-{now_ms}-{}", plan.draft_goals.len()),
        name,
        kind: SeasonPlanDraftGoalKind::Season,
        color: suggestion.as_ref().map(|item| item.color.clone()).unwrap_or_else(|| "blue".to_string()),
        icon: suggestion.as_ref().map(|item| item.icon.clone()).unwrap_or_else(|| "target".to_string()),
    })
}

fn render_wrap_flow(app: &mut SfApp, ctx: &Context, t: &Theme, season: &Season) {
    let recap = app.ws.season_recap(season);
    let cards = 5usize;
    let index = app.ui.wrap_ui.index.min(cards - 1);
    let label = match index {
        0 => "Your manifesto, signed".to_string(),
        1 => "Where your time went.".to_string(),
        2 => format!(
            "You closed {} {}.",
            recap.tasks_completed,
            if recap.tasks_completed == 1 { "task" } else { "tasks" }
        ),
        3 => "Focus is saying no to everything else.".to_string(),
        _ => "Every one of them moved something forward.".to_string(),
    };
    let mut close = false;
    let mut dismiss = false;
    let mut plan_next = false;
    let mut prev = false;
    let mut next = false;
    let modal = Modal::new(Id::new("season-wrap"))
        .backdrop_color(t.scrim)
        .frame(modal_frame(t))
        .show(ctx, |ui| {
            ui.set_width(620.0);
            ui.horizontal(|ui| {
                ui.vertical(|ui| {
                    ui.label(rt(
                        format!("Season {} · Wrapped · Card {} of {cards}", season.number, index + 1),
                        11.0,
                        W::M,
                        t.muted,
                    ));
                    ui.label(rt(label.clone(), 18.0, W::S, t.fg));
                });
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    let (rect, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                    if icon_btn(ui, rect, "close-wrap", I::Close, 14.0, t, "Close season wrap").clicked() {
                        dismiss = true;
                    }
                });
            });
            ui.add_space(8.0);
            ScrollArea::vertical().id_salt("wrap-scroll").max_height(400.0).show(ui, |ui| {
                ui.set_width(600.0);
                match index {
                    0 => {
                        ui.label(rt(
                            recap.manifesto.clone().unwrap_or_else(|| "No manifesto was signed this season.".to_string()),
                            16.0,
                            W::R,
                            t.fg,
                        ));
                        if recap.signer_name.is_some() || recap.signed_at.is_some() {
                            let mut signed = recap
                                .signer_name
                                .as_ref()
                                .map(|name| format!("Signed by {name}"))
                                .unwrap_or_else(|| "Signed".to_string());
                            if let Some(at) = &recap.signed_at {
                                signed.push_str(&format!(" · {}", format_signed_date(at)));
                            }
                            ui.label(rt(signed, 11.0, W::R, t.muted));
                        }
                    }
                    1 => {
                        if let Some(top) = &recap.top_goal {
                            ui.label(rt(
                                format!("Most of your time went to {}.", top.goal.name),
                                12.0,
                                W::R,
                                t.muted,
                            ));
                        } else {
                            ui.label(rt("No focused time recorded yet.", 12.0, W::R, t.muted));
                        }
                        for entry in &recap.goals {
                            let colors = resolve_goal_colors(Some(&entry.goal.color), t.dark);
                            ui.horizontal(|ui| {
                                let (badge, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                                ui.painter().rect_filled(badge, 6, colors.event_color);
                                icon(ui.painter(), goal_icon(&entry.goal.icon), badge.center(), 14.0, colors.text_color);
                                ui.label(rt(entry.goal.name.clone(), 12.0, W::R, t.fg));
                                progress_fill(ui, t, entry.share, 120.0, 8.0, colors.line_color);
                                ui.label(rt(format_minutes(entry.minutes as f64), 11.0, W::R, t.muted));
                            });
                        }
                    }
                    2 => {
                        ui.horizontal(|ui| {
                            for (value, caption) in [
                                (
                                    recap.tasks_completed,
                                    if recap.tasks_completed == 1 { "task closed" } else { "tasks closed" },
                                ),
                                (
                                    recap.blocks_completed,
                                    if recap.blocks_completed == 1 { "block completed" } else { "blocks completed" },
                                ),
                                (
                                    recap.focus_sessions,
                                    if recap.focus_sessions == 1 { "focus session" } else { "focus sessions" },
                                ),
                            ] {
                                Frame::new()
                                    .fill(t.surface2)
                                    .stroke(Stroke::new(1.0, t.border_soft))
                                    .corner_radius(12)
                                    .inner_margin(12)
                                    .show(ui, |ui| {
                                        ui.set_width(170.0);
                                        ui.label(rt(value.to_string(), 22.0, W::S, t.fg));
                                        ui.label(rt(caption, 11.0, W::R, t.muted));
                                    });
                            }
                        });
                    }
                    3 => {
                        if recap.focus_minutes > 0 {
                            ui.label(rt(
                                format!(
                                    "You focused for {} across {} {}.",
                                    format_minutes(recap.focus_minutes as f64),
                                    recap.focus_sessions,
                                    if recap.focus_sessions == 1 { "session" } else { "sessions" }
                                ),
                                12.0,
                                W::R,
                                t.muted,
                            ));
                            if recap.time_of_day.is_some() {
                                ui.label(rt(
                                    format!(
                                        "Most of your focus happened {}.",
                                        time_of_day_phrase(recap.time_of_day)
                                    ),
                                    12.0,
                                    W::R,
                                    t.muted,
                                ));
                            }
                            if let Some((date, minutes)) = &recap.best_day {
                                ui.label(rt(
                                    format!(
                                        "Your best day was {} ({}).",
                                        format_long_date(date),
                                        format_minutes(*minutes as f64)
                                    ),
                                    12.0,
                                    W::R,
                                    t.muted,
                                ));
                            }
                        } else {
                            ui.label(rt("No focus sessions recorded this season.", 12.0, W::R, t.muted));
                        }
                    }
                    _ => {
                        if recap.goals.is_empty() {
                            ui.label(rt("No season goals were set.", 12.0, W::R, t.muted));
                        }
                        for entry in &recap.goals {
                            let colors = resolve_goal_colors(Some(&entry.goal.color), t.dark);
                            ui.horizontal(|ui| {
                                let (badge, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                                ui.painter().rect_filled(badge, 6, colors.event_color);
                                icon(ui.painter(), goal_icon(&entry.goal.icon), badge.center(), 14.0, colors.text_color);
                                ui.label(rt(entry.goal.name.clone(), 12.0, W::R, t.fg));
                                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                    ui.label(rt(
                                        format!(
                                            "{}/{} tasks · {}/{} milestones",
                                            entry.completed_tasks,
                                            entry.total_tasks,
                                            entry.completed_milestones,
                                            entry.total_milestones
                                        ),
                                        11.0,
                                        W::R,
                                        t.muted,
                                    ));
                                });
                            });
                        }
                        ui.label(rt(format!("Season {} · Wrapped", season.number), 11.0, W::R, t.muted));
                    }
                }
            });
            ui.add_space(8.0);
            ui.separator();
            ui.horizontal(|ui| {
                if button(ui, t, None, "Previous card", Look::Outline, vec2(118.0, 34.0), index > 0).clicked() && index > 0 {
                    prev = true;
                }
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if index == cards - 1 {
                        if button(ui, t, None, "Plan my next season", Look::Primary, vec2(160.0, 34.0), true).clicked() {
                            plan_next = true;
                        }
                        if button(ui, t, None, "Close", Look::Outline, vec2(80.0, 34.0), true).clicked() {
                            close = true;
                        }
                    } else if button(ui, t, None, "Next card", Look::Primary, vec2(110.0, 34.0), true).clicked() {
                        next = true;
                    }
                });
            });
        });
    if modal.should_close() {
        dismiss = true;
    }
    if prev {
        app.ui.wrap_ui.index = index.saturating_sub(1);
    }
    if next {
        app.ui.wrap_ui.index = (index + 1).min(cards - 1);
    }
    if dismiss && !close && !plan_next {
        app.ui.season_flow = None;
        app.ui.wrap_ui.index = 0;
        return;
    }
    if close || plan_next {
        if plan_next {
            let season_goal_ids: Vec<sf_core::GoalId> = app
                .ws
                .goals
                .iter()
                .filter(|goal| goal.kind == GoalKind::Season && !goal.archived)
                .map(|goal| goal.id)
                .collect();
            if app
                .ws
                .wrap_season_and_start_plan(
                    season.id,
                    SeasonPlanStep::Duration,
                    season_goal_ids,
                    true,
                )
                .is_none()
            {
                let message = app
                    .ws
                    .take_error()
                    .map(|error| format!("Couldn't wrap the season: {error}"))
                    .unwrap_or_else(|| "Couldn't wrap the season.".to_string());
                app.ui.toast(message);
                return;
            }
            app.ui.plan_ui = Default::default();
            app.ui.wrap_ui.index = 0;
            app.ui.season_flow = Some(SeasonFlow::Plan);
        } else {
            app.ws.wrap_season(season.id);
            if let Some(error) = app.ws.take_error() {
                app.ui.toast(format!("Couldn't wrap the season: {error}"));
                return;
            }
            app.ui.season_flow = None;
            app.ui.wrap_ui.index = 0;
        }
    }
}

fn render_restart_dialog(app: &mut SfApp, ctx: &Context, t: &Theme, active: &Season) {
    let season_goals: Vec<Goal> = sort_goals(
        &app.ws
            .goals
            .iter()
            .filter(|goal| goal.kind == GoalKind::Season && !goal.archived)
            .cloned()
            .collect::<Vec<_>>(),
    );
    let mut close = false;
    let mut submit = false;
    let modal = Modal::new(Id::new("restart-season"))
        .backdrop_color(t.scrim)
        .frame(modal_frame(t))
        .show(ctx, |ui| {
            ui.set_width(600.0);
            ui.label(rt("Restart season?", 20.0, W::S, t.fg));
            ui.label(rt(
                "This ends your current season and builds the next one on top of what you already have. You decide what comes with you.",
                12.0,
                W::R,
                t.muted,
            ));
            ui.add_space(6.0);
            Frame::new()
                .fill(t.surface2)
                .stroke(Stroke::new(1.0, t.border_soft))
                .corner_radius(12)
                .inner_margin(10)
                .show(ui, |ui| {
                    ui.label(rt("Goals", 12.0, W::M, t.fg));
                    ui.label(rt(
                        "Next, you'll keep, retarget or archive each goal. Archiving a goal also puts away its tasks, milestones and upcoming time.",
                        11.0,
                        W::R,
                        t.muted,
                    ));
                });
            ui.add_space(6.0);
            if season_goals.is_empty() {
                ui.label(rt("No season goals to carry over.", 11.0, W::R, t.muted));
            }
            for goal in &season_goals {
                let colors = resolve_goal_colors(Some(&goal.color), t.dark);
                Frame::new()
                    .fill(t.card)
                    .stroke(Stroke::new(1.0, t.border_soft))
                    .corner_radius(12)
                    .inner_margin(10)
                    .show(ui, |ui| {
                        ui.set_width(580.0);
                        ui.horizontal(|ui| {
                            let (badge, _) = ui.allocate_exact_size(vec2(24.0, 24.0), Sense::hover());
                            ui.painter().rect_filled(badge, 6, colors.event_color);
                            icon(ui.painter(), goal_icon(&goal.icon), badge.center(), 14.0, colors.text_color);
                            ui.label(rt(goal.name.clone(), 12.0, W::M, t.fg));
                        });
                        ui.horizontal(|ui| {
                            ui.label(rt("Status", 11.0, W::R, t.muted));
                            let completed = app.ui.restart_ui.completed.contains(&goal.id);
                            if button(
                                ui,
                                t,
                                None,
                                "Completed",
                                if completed { Look::Primary } else { Look::Outline },
                                vec2(84.0, 26.0),
                                true,
                            )
                            .clicked()
                            {
                                app.ui.restart_ui.completed.insert(goal.id);
                            }
                            if button(
                                ui,
                                t,
                                None,
                                "Not yet",
                                if !completed { Look::Primary } else { Look::Outline },
                                vec2(76.0, 26.0),
                                true,
                            )
                            .clicked()
                            {
                                app.ui.restart_ui.completed.remove(&goal.id);
                            }
                        });
                        ui.horizontal(|ui| {
                            ui.label(rt("Next season", 11.0, W::R, t.muted));
                            let current = app
                                .ui
                                .restart_ui
                                .actions
                                .get(&goal.id)
                                .copied()
                                .unwrap_or(GoalHandoffAction::Keep);
                            for (action, label) in [
                                (GoalHandoffAction::Keep, "Keep"),
                                (GoalHandoffAction::Retarget, "New target"),
                                (GoalHandoffAction::Archive, "Archive"),
                            ] {
                                if button(
                                    ui,
                                    t,
                                    None,
                                    label,
                                    if current == action { Look::Primary } else { Look::Outline },
                                    vec2(84.0, 26.0),
                                    true,
                                )
                                .clicked()
                                {
                                    app.ui.restart_ui.actions.insert(goal.id, action);
                                }
                            }
                        });
                    });
                ui.add_space(4.0);
            }
            ui.add_space(4.0);
            let keep = app.ui.restart_ui.keep_memory;
            if toggle_row(ui, t, "Coach keeps what it knows about you", keep) {
                app.ui.restart_ui.keep_memory = !keep;
            }
            ui.label(rt(
                "How you work, the people around you and your preferences. Turn off to have the coach start learning from scratch.",
                11.0,
                W::R,
                t.muted,
            ));
            ui.add_space(8.0);
            ui.horizontal(|ui| {
                if button(ui, t, None, "Cancel", Look::Outline, vec2(80.0, 34.0), true).clicked() {
                    close = true;
                }
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if button(ui, t, None, "Continue to season planning", Look::Primary, vec2(210.0, 34.0), true).clicked() {
                        submit = true;
                    }
                });
            });
        });
    let _ = modal;
    if close {
        app.ui.season_flow = None;
        return;
    }
    if submit {
        let handoff: Vec<GoalHandoffEntry> = season_goals
            .iter()
            .map(|goal| GoalHandoffEntry {
                goal_id: goal.id,
                completed: app.ui.restart_ui.completed.contains(&goal.id),
                action: app
                    .ui
                    .restart_ui
                    .actions
                    .get(&goal.id)
                    .copied()
                    .unwrap_or(GoalHandoffAction::Keep),
            })
            .collect();
        let keep_memory = app.ui.restart_ui.keep_memory;
        app.ws.restart_season(Some(active), &handoff, keep_memory);
        if let Some(error) = app.ws.take_error() {
            app.ui.toast(format!("Couldn't restart the season: {error}"));
            return;
        }
        app.ui.restart_ui = Default::default();
        app.ui.restart_ui.keep_memory = true;
        app.ui.plan_ui = Default::default();
        app.ui.season_flow = Some(SeasonFlow::Plan);
    }
}

