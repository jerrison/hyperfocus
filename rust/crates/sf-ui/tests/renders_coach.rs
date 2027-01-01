mod common;

use common::*;

#[test]
fn coach_screen_gallery() {
    let mut h = harness_for(default_app());
    click(&mut h, "Coach");
    save_render(&mut h, "01-coach-empty");
    click(&mut h, "How's my week going?");
    save_render(&mut h, "02-coach-conversation");
    click(&mut h, "New report");
    save_render(&mut h, "03-coach-new-report");
    click(&mut h, "Cancel");
    click(&mut h, "Open Compass");
    save_render(&mut h, "04-coach-compass");
}
