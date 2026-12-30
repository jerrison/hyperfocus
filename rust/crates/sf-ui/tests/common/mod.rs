#![allow(dead_code)]

use eframe::egui::vec2;
use egui_kittest::kittest::Queryable;
use egui_kittest::Harness;
use sf_core::{
    create_local_store, seed_sample_data, Clock, DateKey, MemoryStorageAdapter, TestClock, Workspace,
};
use sf_ui::SfApp;
use std::str::FromStr;

pub const TODAY: &str = "2026-12-29";

pub fn fixed_clock(today: &str) -> TestClock {
    let date = DateKey::from_str(today).expect("valid date");
    TestClock::at_local_date(&date, 10, 0)
}

pub fn fixed_app_with_clock(today: &str) -> (SfApp, TestClock) {
    let clock = fixed_clock(today);
    let store = create_local_store(MemoryStorageAdapter::new());
    seed_sample_data(&store, &clock.today(), &clock.now()).expect("seed");
    let ws = Workspace::open_at(store, std::sync::Arc::new(clock.clone())).expect("workspace opens");
    (SfApp::new(ws), clock)
}

pub fn fixed_app(today: &str) -> SfApp {
    fixed_app_with_clock(today).0
}

pub fn default_app() -> SfApp {
    fixed_app(TODAY)
}

pub fn harness_for(app: SfApp) -> Harness<'static, SfApp> {
    let mut harness = Harness::builder()
        .with_size(vec2(1440.0, 900.0))
        .with_max_steps(64)
        .build_state(|ctx, app: &mut SfApp| app.show(ctx), app);
    harness.run();
    harness
}

pub fn save_render(harness: &mut Harness<'_, SfApp>, name: &str) {
    if let Ok(dir) = std::env::var("SF_RENDER_DIR") {
        std::fs::create_dir_all(&dir).expect("render dir");
        let image = harness.render().expect("render");
        image.save(std::path::Path::new(&dir).join(format!("{name}.png"))).expect("save render");
    }
}

pub fn dump_tree(harness: &Harness<'_, SfApp>) {
    fn walk(node: egui_kittest::kittest::Node<'_>, depth: usize) {
        let label = node.label().unwrap_or_default();
        let role = format!("{:?}", node.role());
        if !label.is_empty() || role != "GenericContainer" {
            eprintln!("{}{} {:?} {}", "  ".repeat(depth), role, label, node.value().unwrap_or_default());
        }
        for child in node.query_all(egui_kittest::kittest::by().recursive(false)) {
            walk(child, depth + 1);
        }
    }
    walk(harness.node(), 0);
}

use eframe::egui::{Key, Modifiers, Pos2};

pub fn click(h: &mut Harness<'_, SfApp>, label: &str) {
    h.get_by_role_and_label(egui::accesskit::Role::Button, label).click();
    h.run();
}

pub fn click_any_role(h: &mut Harness<'_, SfApp>, label: &str) {
    h.get_by_label(label).click();
    h.run();
}

pub fn right_click_at(h: &mut Harness<'_, SfApp>, pos: Pos2) {
    h.input_mut().events.push(egui::Event::PointerMoved(pos));
    h.step();
    h.input_mut().events.push(egui::Event::PointerButton {
        pos,
        button: egui::PointerButton::Secondary,
        pressed: true,
        modifiers: Modifiers::NONE,
    });
    h.step();
    h.input_mut().events.push(egui::Event::PointerButton {
        pos,
        button: egui::PointerButton::Secondary,
        pressed: false,
        modifiers: Modifiers::NONE,
    });
    h.step();
    h.run();
}

pub fn focus_and_replace(h: &mut Harness<'_, SfApp>, label: &str, text: &str) {
    let node = h.get_by_role_and_label(egui::accesskit::Role::TextInput, label);
    node.focus();
    h.run();
    h.press_key_modifiers(Modifiers::COMMAND, Key::A);
    h.run();
    h.get_by_role_and_label(egui::accesskit::Role::TextInput, label).type_text(text);
    h.run();
}

pub fn press(h: &mut Harness<'_, SfApp>, key: Key) {
    h.press_key(key);
    h.run();
}

pub fn press_cmd(h: &mut Harness<'_, SfApp>, key: Key) {
    h.press_key_modifiers(Modifiers::COMMAND, key);
    h.run();
}

pub fn press_cmd_shift(h: &mut Harness<'_, SfApp>, key: Key) {
    h.press_key_modifiers(Modifiers::COMMAND | Modifiers::SHIFT, key);
    h.run();
}

pub fn click_last_button(h: &mut Harness<'_, SfApp>, label: &str) {
    let nodes: Vec<_> = h
        .get_all_by_role_and_label(egui::accesskit::Role::Button, label)
        .collect();
    nodes.last().expect("button node").click();
    h.run();
}

pub fn pick_dropdown(h: &mut Harness<'_, SfApp>, combo: &str, option: &str) {
    h.get_by_role_and_label(egui::accesskit::Role::ComboBox, combo).click();
    h.run();
    let nodes: Vec<_> = h
        .get_all_by_role_and_label(egui::accesskit::Role::Button, option)
        .collect();
    nodes.last().expect("option node").click();
    h.run();
}
