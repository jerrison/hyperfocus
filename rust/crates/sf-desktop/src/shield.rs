//! Pure shield window controller state machine (port of `shieldWindow.ts`).
//!
//! The Electron controller owns a BrowserWindow; in the Rust app the shield is
//! rendered by `sf-ui`, so this module keeps the geometry, reveal timing and
//! payload state that the desktop wrapper and UI share.

use sf_core::{
    shield_position, Rect, ShieldWindowData, SHIELD_INITIAL_HEIGHT, SHIELD_REVEAL_FALLBACK_MS,
    SHIELD_WIDTH,
};

pub const SHIELD_MIN_HEIGHT: f64 = 140.0;
pub const SHIELD_MAX_HEIGHT: f64 = 900.0;

pub fn clamp_shield_height(height: f64) -> f64 {
    height.round().clamp(SHIELD_MIN_HEIGHT, SHIELD_MAX_HEIGHT)
}

#[derive(Clone, Debug, PartialEq)]
pub struct ShieldWindowState {
    pub visible: bool,
    pub latest_data: Option<ShieldWindowData>,
    pub pending_show: bool,
    pub pending_height: Option<f64>,
    pub reveal_at_ms: Option<i64>,
    pub height: f64,
    pub x: f64,
    pub y: f64,
    pub ready: bool,
    pub focused: bool,
}

pub struct ShieldWindowController {
    state: ShieldWindowState,
    work_area: Rect,
    reveal_fallback_ms: i64,
}

impl ShieldWindowController {
    pub fn new(work_area: Rect) -> Self {
        Self::with_options(work_area, SHIELD_REVEAL_FALLBACK_MS as i64)
    }

    pub fn with_options(work_area: Rect, reveal_fallback_ms: i64) -> Self {
        let position = shield_position(work_area, SHIELD_WIDTH, SHIELD_INITIAL_HEIGHT);
        Self {
            state: ShieldWindowState {
                visible: false,
                latest_data: None,
                pending_show: false,
                pending_height: None,
                reveal_at_ms: None,
                height: SHIELD_INITIAL_HEIGHT,
                x: position.x,
                y: position.y,
                ready: false,
                focused: false,
            },
            work_area,
            reveal_fallback_ms,
        }
    }

    pub fn state(&self) -> &ShieldWindowState {
        &self.state
    }

    pub fn is_visible(&self) -> bool {
        self.state.visible
    }

    pub fn set_work_area(&mut self, work_area: Rect) {
        self.work_area = work_area;
        let position = shield_position(self.work_area, SHIELD_WIDTH, self.state.height);
        self.state.x = position.x;
        self.state.y = position.y;
    }

    pub fn show(&mut self, data: ShieldWindowData, now_ms: i64) {
        self.state.latest_data = Some(data);
        self.state.pending_show = true;
        self.state.ready = false;
        if self.state.visible {
            self.dispatch(now_ms);
        }
    }

    pub fn push(&mut self, data: ShieldWindowData) {
        self.state.latest_data = Some(data);
    }

    /// Called once the renderer reports it is ready to receive data.
    pub fn ready(&mut self, now_ms: i64) {
        if self.state.latest_data.is_none() {
            return;
        }
        self.state.ready = true;
        if self.state.pending_show && self.state.reveal_at_ms.is_none() {
            self.state.reveal_at_ms = Some(now_ms + self.reveal_fallback_ms);
        }
    }

    fn dispatch(&mut self, now_ms: i64) {
        if self.state.latest_data.is_none() {
            return;
        }
        if self.state.pending_show {
            self.state.reveal_at_ms = Some(now_ms + self.reveal_fallback_ms);
        }
    }

    pub fn resize(&mut self, height: f64, now_ms: i64) {
        let clamped = clamp_shield_height(height);
        if self.state.visible {
            self.state.height = clamped;
            let position = shield_position(self.work_area, SHIELD_WIDTH, clamped);
            self.state.x = position.x;
            self.state.y = position.y;
        } else {
            self.state.pending_height = Some(clamped);
        }
        self.reveal_if_pending();
        let _ = now_ms;
    }

    pub fn hide(&mut self) {
        self.state.pending_show = false;
        self.state.latest_data = None;
        self.state.reveal_at_ms = None;
        self.state.visible = false;
    }

    pub fn focus(&mut self) {
        if self.state.latest_data.is_some() || self.state.visible {
            self.state.visible = true;
            self.state.focused = true;
        }
    }

    pub fn destroy(&mut self) {
        self.hide();
        self.state.ready = false;
        self.state.focused = false;
    }

    /// Advances timers: reveals the shield once the renderer loaded or the
    /// fallback delay elapsed.
    pub fn tick(&mut self, now_ms: i64) {
        if !self.state.pending_show {
            return;
        }
        if self.state.ready {
            if let Some(deadline) = self.state.reveal_at_ms {
                if now_ms >= deadline {
                    self.reveal_if_pending();
                }
            }
        } else if let Some(deadline) = self.state.reveal_at_ms {
            if now_ms >= deadline {
                self.reveal_if_pending();
            }
        }
    }

    fn reveal_if_pending(&mut self) {
        if !self.state.pending_show || self.state.latest_data.is_none() {
            return;
        }
        if !self.state.ready && self.state.reveal_at_ms.is_some() {
            return;
        }
        self.state.pending_show = false;
        self.state.reveal_at_ms = None;
        self.state.visible = true;
        self.state.focused = true;
        if let Some(height) = self.state.pending_height.take() {
            self.state.height = height;
            let position = shield_position(self.work_area, SHIELD_WIDTH, height);
            self.state.x = position.x;
            self.state.y = position.y;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sf_core::{
        BlockingPresetMode, DesktopTheme, ShieldLockData, ShieldLockWindowInfo, ShieldUnlockState,
        ShieldWindowKind,
    };

    fn data() -> ShieldWindowData {
        ShieldWindowData::Lock(ShieldLockData {
            window: ShieldLockWindowInfo {
                id: "focus:1:preset".to_string(),
                kind: ShieldWindowKind::Focus,
                mode: BlockingPresetMode::Block,
                preset_name: "Deep work".to_string(),
                title: "Deep work".to_string(),
                end_ms: None,
            },
            app_name: "Slack".to_string(),
            app_icon: None,
            hold_seconds: Some(sf_core::HoldSeconds::Ten),
            unlock_state: ShieldUnlockState::Idle,
            error: None,
            theme: DesktopTheme::Light,
        })
    }

    fn work_area() -> Rect {
        Rect {
            x: 0.0,
            y: 0.0,
            width: 1440.0,
            height: 900.0,
        }
    }

    #[test]
    fn clamps_height_between_min_and_max() {
        assert_eq!(clamp_shield_height(100.0), 140.0);
        assert_eq!(clamp_shield_height(2000.0), 900.0);
        assert_eq!(clamp_shield_height(340.4), 340.0);
    }

    #[test]
    fn waits_for_ready_then_reveals_after_the_fallback_delay() {
        let mut controller = ShieldWindowController::with_options(work_area(), 600);
        controller.show(data(), 1_000);
        assert_eq!(controller.state().height, 340.0);
        assert_eq!((controller.state().x, controller.state().y), (510.0, 187.0));
        assert!(!controller.state().visible);
        assert!(controller.state().latest_data.is_some());

        controller.ready(1_000);
        assert!(!controller.state().visible);
        controller.tick(1_300);
        assert!(!controller.state().visible);
        controller.tick(1_600);
        assert!(controller.state().visible);
        assert!(controller.state().focused);
        assert_eq!((controller.state().x, controller.state().y), (510.0, 187.0));
    }

    #[test]
    fn resize_before_ready_reveals_with_the_pending_height() {
        let mut controller = ShieldWindowController::with_options(work_area(), 600);
        controller.show(data(), 0);
        controller.resize(500.0, 0);
        assert!(controller.state().visible);
        assert_eq!(controller.state().height, 500.0);
        let expected = sf_core::shield_position(work_area(), SHIELD_WIDTH, 500.0);
        assert_eq!((controller.state().x, controller.state().y), (expected.x, expected.y));
    }

    #[test]
    fn visible_resize_clamps_and_repositions_and_hide_clears_data() {
        let mut controller = ShieldWindowController::with_options(work_area(), 600);
        controller.show(data(), 0);
        controller.ready(0);
        controller.tick(600);
        controller.resize(100.0, 600);
        assert_eq!(controller.state().height, 140.0);
        let expected = sf_core::shield_position(work_area(), SHIELD_WIDTH, 140.0);
        assert_eq!(controller.state().y, expected.y);
        controller.resize(5000.0, 600);
        assert_eq!(controller.state().height, 900.0);
        let expected = sf_core::shield_position(work_area(), SHIELD_WIDTH, 900.0);
        assert_eq!(controller.state().y, expected.y);
        controller.hide();
        assert!(!controller.state().visible);
        assert!(controller.state().latest_data.is_none());
        assert!(controller.state().reveal_at_ms.is_none());
    }

    #[test]
    fn push_updates_payload_without_changing_visibility() {
        let mut controller = ShieldWindowController::with_options(work_area(), 600);
        controller.show(data(), 0);
        controller.ready(0);
        controller.tick(600);
        let offline = controller.state().latest_data.clone().unwrap().with_offline();
        controller.push(offline.clone());
        assert_eq!(controller.state().latest_data, Some(offline));
        assert!(controller.state().visible);
    }
}
