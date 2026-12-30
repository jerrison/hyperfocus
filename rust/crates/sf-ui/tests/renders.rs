mod common;

use common::*;
use eframe::egui::{Key, Pos2};
use egui_kittest::kittest::Queryable;

#[test]
fn render_gallery() {
    let mut h = harness_for(default_app());
    save_render(&mut h, "01-week-view");

    click(&mut h, "Day");
    save_render(&mut h, "02-day-view");

    click(&mut h, "Draft the season plan, 14:00 - 15:00");
    save_render(&mut h, "03-block-detail");

    // Recurrence scope dialog.
    click(&mut h, "Deep work, 09:00 - 11:00");
    press(&mut h, Key::Backspace);
    save_render(&mut h, "04-recurrence-scope");
    click(&mut h, "Cancel");

    // Slot context menu.
    let date_key = h.state().ui.current_date.clone();
    let rect = *h.state().ui.hit_columns.get(&date_key).expect("day column");
    let pos = Pos2::new(rect.center().x, rect.top() + 15.5 * 72.0 + 5.0);
    right_click_at(&mut h, pos);
    save_render(&mut h, "05-slot-context-menu");
    press(&mut h, Key::Escape);

    // Protected time and display popovers.
    click(&mut h, "Protected time");
    save_render(&mut h, "06-protected-time-popover");
    click(&mut h, "Protected time");
    click(&mut h, "Display settings");
    save_render(&mut h, "07-display-settings-popover");
    click(&mut h, "Display settings");

    // Shortcuts help.
    press(&mut h, Key::Questionmark);
    save_render(&mut h, "08-shortcuts-help");
    press(&mut h, Key::Escape);

    // Month view.
    click(&mut h, "Month");
    save_render(&mut h, "09-month-view");

    // Tasks page and task detail.
    click(&mut h, "Tasks");
    save_render(&mut h, "10-tasks-page");
    h.get_by_label("Backtest PMT strategy v2").click();
    h.run();
    save_render(&mut h, "11-task-detail");
    click(&mut h, "Close task detail");

    // New goal dialog.
    click_last_button(&mut h, "New goal");
    save_render(&mut h, "12-goal-dialog");
    click(&mut h, "Cancel");

    // Season page, restart, plan and wrap flows.
    click(&mut h, "Season");
    save_render(&mut h, "13-season-page");
    click(&mut h, "Restart season");
    save_render(&mut h, "14-restart-season");
    click(&mut h, "Cancel");
    click(&mut h, "Kick off your Season");
    save_render(&mut h, "15-plan-intro");
    click(&mut h, "Continue");
    save_render(&mut h, "16-plan-duration");
    click(&mut h, "Continue");
    save_render(&mut h, "17-plan-select-goals");
    click(&mut h, "Continue");
    save_render(&mut h, "18-plan-ramble");
    click(&mut h, "Exit season planning");
    click(&mut h, "Wrap season");
    save_render(&mut h, "19-wrap-card-1");
    for _ in 0..2 {
        click(&mut h, "Next card");
    }
    save_render(&mut h, "20-wrap-card-3");
    click(&mut h, "Close season wrap");

    // Light theme day view.
    click(&mut h, "Day");
    h.state_mut().ui.dark = false;
    h.run();
    save_render(&mut h, "21-day-view-light");

    // Narrow window with task detail open.
    let mut narrow = egui_kittest::Harness::builder()
        .with_size(eframe::egui::vec2(960.0, 640.0))
        .with_max_steps(64)
        .build_state(|ctx, app: &mut sf_ui::SfApp| app.show(ctx), default_app());
    narrow.run();
    click(&mut narrow, "Tasks");
    narrow.get_by_label("Backtest PMT strategy v3").click();
    narrow.run();
    save_render(&mut narrow, "22-tasks-narrow-detail");
    narrow
        .get_by_role_and_label(egui::accesskit::Role::CheckBox, "Select Backtest PMT strategy v2")
        .click();
    narrow.run();
    save_render(&mut narrow, "23-tasks-bulk-narrow");
}
