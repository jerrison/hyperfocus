//! Deep-link parsing parity with `resolveMobileIntent` in `packages/core/src/mobile.ts`.
//! Cases are the URL inputs from `packages/core/src/mobile.test.ts` "resolves notification,
//! widget and deep-link intents".

use sf_core::mobile_intent::{resolve_mobile_url, FocusAction, MobileTab};

fn date(text: &str) -> sf_core::DateKey {
    sf_core::DateKey::new(text).unwrap()
}

#[test]
fn block_link_opens_calendar_at_date() {
    let r = resolve_mobile_url("superfocus://block/b1?date=2026-12-27");
    assert_eq!(r.tab, Some(MobileTab::Calendar));
    assert_eq!(r.open_block, Some(("b1".to_string(), Some(date("2026-12-27")))));
}

#[test]
fn invalid_or_missing_date_is_null() {
    for url in ["superfocus://block/b1?date=not-a-date", "superfocus://block/b1?date=2026-02-31", "superfocus://block/b1"] {
        let r = resolve_mobile_url(url);
        assert_eq!(r.open_block, Some(("b1".to_string(), None)), "{url}");
    }
}

#[test]
fn invalid_escape_keeps_raw_block_id() {
    let r = resolve_mobile_url("superfocus://block/%E0%A4%A");
    assert_eq!(r.open_block, Some(("%E0%A4%A".to_string(), None)));
}

#[test]
fn tab_links() {
    assert_eq!(resolve_mobile_url("superfocus://stats").tab, Some(MobileTab::Stats));
    assert_eq!(resolve_mobile_url("superfocus://coach").tab, Some(MobileTab::Coach));
    assert_eq!(resolve_mobile_url("superfocus://nope").tab, None);
}

#[test]
fn quick_add_links() {
    for url in ["superfocus://quick-add", "superfocus://quickadd"] {
        assert!(resolve_mobile_url(url).quick_add, "{url}");
    }
}

#[test]
fn habit_task_and_focus_links() {
    let habit = resolve_mobile_url("superfocus://habit/t1");
    assert_eq!((habit.tab, habit.toggle_habit_id.as_deref()), (Some(MobileTab::Tasks), Some("t1")));
    let task = resolve_mobile_url("superfocus://task/t2");
    assert_eq!((task.tab, task.open_task_id.as_deref()), (Some(MobileTab::Tasks), Some("t2")));
    let focus = resolve_mobile_url("superfocus://focus/b1");
    assert_eq!((focus.tab, focus.start_focus_block_id.as_deref()), (Some(MobileTab::Focus), Some("b1")));
    let pause = resolve_mobile_url("superfocus://focus/pause");
    assert_eq!((pause.tab, pause.focus_action), (Some(MobileTab::Focus), Some(FocusAction::Pause)));
    let end = resolve_mobile_url("superfocus://focus/end");
    assert_eq!((end.tab, end.focus_action), (Some(MobileTab::Focus), Some(FocusAction::End)));
}

#[test]
fn braindump_decodes_text() {
    let r = resolve_mobile_url("superfocus://braindump?text=Call%20Mom");
    assert_eq!(r.tab, Some(MobileTab::Braindump));
    assert_eq!(r.brain_dump_text.as_deref(), Some("Call Mom"));
}

#[test]
fn report_links_open_coach_report() {
    let path = resolve_mobile_url("superfocus://report/abc");
    assert_eq!((path.tab, path.open_report_id.as_deref()), (Some(MobileTab::Coach), Some("abc")));
    let query = resolve_mobile_url("superfocus://coach?report=abc");
    assert_eq!((query.tab, query.open_report_id.as_deref()), (Some(MobileTab::Coach), Some("abc")));
}

#[test]
fn other_schemes_and_garbage_are_ignored() {
    for url in ["https://example.com", "superfocus://", "not a url"] {
        let r = resolve_mobile_url(url);
        assert_eq!(r, Default::default(), "{url}");
    }
}