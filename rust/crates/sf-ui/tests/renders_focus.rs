mod common;

use common::*;
use eframe::egui::Key;
use egui_kittest::kittest::Queryable;

fn click_first(h: &mut egui_kittest::Harness<'_, sf_ui::SfApp>, label: &str) {
    h.get_all_by_role_and_label(egui::accesskit::Role::Button, label)
        .next()
        .expect("button")
        .click();
    h.run();
}

#[test]
fn render_focus_gallery() {
    let mut h = harness_for(default_app());
    click(&mut h, "Focus");
    save_render(&mut h, "30-focus-page");

    click(&mut h, "Start focus on Configuring GitHub Copilot and Stripe tax settings");
    save_render(&mut h, "31-focus-running");

    click_first(&mut h, "Finish focus");
    save_render(&mut h, "32-focus-summary");

    click(&mut h, "Close");
    // Start another session, then expand the floating timer and its details.
    click(&mut h, "Start focus on lunch");
    click(&mut h, "Expand floating timer");
    click(&mut h, "Expand");
    save_render(&mut h, "33-floating-timer-expanded");

    // Spotlight task mode with parsed preview and goal suggestions.
    press_cmd_shift(&mut h, Key::A);
    let input = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Quick schedule");
    input.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Quick schedule")
        .type_text("Deep work tomorrow at 2pm for 90m #fina");
    h.run();
    save_render(&mut h, "34-spotlight-task");

    press_cmd_shift(&mut h, Key::J);
    let note = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Journal note");
    note.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Journal note")
        .type_text("Brain dump: protect the mornings and ship the calendar.");
    h.run();
    save_render(&mut h, "35-spotlight-journal");

    press_cmd_shift(&mut h, Key::C);
    let coach = h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Ask Coach");
    coach.focus();
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, "Ask Coach")
        .type_text("How should I plan tomorrow?");
    h.run();
    save_render(&mut h, "36-spotlight-coach");
    press(&mut h, Key::Escape);

    // Finish the lunch session from the floating timer, dismiss the compact
    // summary, then scroll the page to its focus history section.
    let finishes: Vec<_> = h
        .get_all_by_role_and_label(egui::accesskit::Role::Button, "Finish")
        .collect();
    finishes.last().expect("floating finish").click();
    h.run();
    let closes: Vec<_> = h
        .get_all_by_role_and_label(egui::accesskit::Role::Button, "Close")
        .collect();
    closes.first().expect("summary close").click();
    h.run();
    h.input_mut().events.push(eframe::egui::Event::PointerMoved(eframe::egui::pos2(700.0, 500.0)));
    h.run();
    for _ in 0..8 {
        h.input_mut().events.push(eframe::egui::Event::MouseWheel {
            unit: eframe::egui::MouseWheelUnit::Point,
            delta: eframe::egui::vec2(0.0, -300.0),
            modifiers: eframe::egui::Modifiers::NONE,
        });
        h.run();
    }
    save_render(&mut h, "37-focus-history");

    // Light theme focus page.
    h.state_mut().ui.dark = false;
    h.run();
    save_render(&mut h, "38-focus-page-light");

    // Reminder window: block reminder.
    let mut app = default_app();
    let today = app.ws.today.clone();
    app.ws.create_block(sf_core::block_editing::create_block(
        sf_core::block_editing::CreateBlockInput {
            title: "Review PR".to_string(),
            date_key: today.clone(),
            start_minutes: 10.0 * 60.0 + 2.0,
            end_minutes: 10.0 * 60.0 + 32.0,
            ..Default::default()
        },
    ));
    let mut reminder = harness_for(app);
    save_render(&mut reminder, "39-reminder-block");

    // Reminder window: notice.
    let mut app = default_app();
    app.ws.add_notice(
        sf_core::NoticeType::CoachReminder,
        "Coach reminder",
        "Review your week and pick the next milestone.",
        Some("/focus"),
        None,
    );
    let mut notice = harness_for(app);
    save_render(&mut notice, "40-reminder-notice");
}
