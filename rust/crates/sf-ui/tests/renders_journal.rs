mod common;

use common::*;
use sf_core::{JournalImportFile, JournalImportSource};

#[test]
fn journal_render_gallery() {
    let mut h = harness_for(default_app());
    click(&mut h, "Journal");
    save_render(&mut h, "01-journal-empty");

    focus_and_replace(&mut h, "Journal entry", "# A clear morning\n\n**Finished** the first importer.\n\n- [x] Write tests\n- [ ] Review the diff");
    click(&mut h, "Preview");
    save_render(&mut h, "02-journal-markdown-preview");
    click(&mut h, "Write");
    click(&mut h, "Add note");
    save_render(&mut h, "03-journal-entry");

    click(&mut h, "Brain dump");
    focus_and_replace(&mut h, "Brain dump text", "Review the importer for 45 min tomorrow #backtest\nCall Sam next friday #health");
    click(&mut h, "Parse tasks");
    save_render(&mut h, "04-braindump-drafts");
    click(&mut h, "Close brain dump");

    h.state_mut().ui.journal.import_open = true;
    h.state_mut().ui.journal.import_source = Some(JournalImportSource::Markdown);
    h.state_mut().ui.journal.import_result = Some(
        sf_core::parse_journal_import_files(
            &[JournalImportFile::text("2026-12-29.md", "# December 29, 2026\n\nA dated note with **markdown**.")],
            Some(JournalImportSource::Markdown),
        )
        .unwrap(),
    );
    h.run();
    save_render(&mut h, "05-journal-import-preview");

    let mut narrow = egui_kittest::Harness::builder()
        .with_size(eframe::egui::vec2(960.0, 640.0))
        .with_max_steps(64)
        .build_state(|ctx, app: &mut sf_ui::SfApp| app.show(ctx), default_app());
    narrow.run();
    click(&mut narrow, "Journal");
    save_render(&mut narrow, "06-journal-narrow");
    focus_and_replace(&mut narrow, "Quick note", "A note reachable in the narrow window");
    click(&mut narrow, "Quick note");
    narrow.input_mut().events.push(eframe::egui::Event::PointerMoved(eframe::egui::pos2(600.0, 500.0)));
    for _ in 0..8 {
        narrow.input_mut().events.push(eframe::egui::Event::MouseWheel {
            unit: eframe::egui::MouseWheelUnit::Point,
            delta: eframe::egui::vec2(0.0, -200.0),
            modifiers: eframe::egui::Modifiers::NONE,
        });
        narrow.step();
    }
    narrow.run();
    save_render(&mut narrow, "07-journal-narrow-scrolled");
}
