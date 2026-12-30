//! Attention budget accrual, heads-up and reached events (port of `budgetTracker.ts`).

use sf_core::{
    accrue_budget_usage, budget_heads_up_candidates, budget_status_for_day,
    date_key_of_timestamp, limit_has_app, AttentionBudgetItem, AttentionBudgetLimitId,
    AttentionBudgetDay, BudgetHeadsUpCandidate, BudgetLimitState, BudgetLimitStatus, BudgetSnapshot,
    DateKey, Timestamp, Workspace,
};

pub const BUDGET_TRACK_INTERVAL_MS: u64 = 10_000;
pub const BUDGET_MAX_ACCRUAL_GAP_MS: i64 = 60_000;
pub const BUDGET_IDLE_SECONDS: f64 = 300.0;

#[derive(Clone, Debug, PartialEq)]
pub enum BudgetEvent {
    HeadsUp(BudgetHeadsUpCandidate),
    Reached {
        status: BudgetLimitStatus,
        app_name: Option<String>,
    },
}

#[derive(Clone, Debug, Default)]
pub struct BudgetTickOutcome {
    pub events: Vec<BudgetEvent>,
    pub saved: bool,
}

pub struct BudgetTracker {
    front: Option<String>,
    tracked_limit_ids: Vec<AttentionBudgetLimitId>,
    last_tick_at: Option<i64>,
    locked: bool,
    suspended: bool,
    idle_threshold_seconds: f64,
    max_accrual_gap_ms: i64,
}

impl Default for BudgetTracker {
    fn default() -> Self {
        Self::new()
    }
}

impl BudgetTracker {
    pub fn new() -> Self {
        Self {
            front: None,
            tracked_limit_ids: Vec::new(),
            last_tick_at: None,
            locked: false,
            suspended: false,
            idle_threshold_seconds: BUDGET_IDLE_SECONDS,
            max_accrual_gap_ms: BUDGET_MAX_ACCRUAL_GAP_MS,
        }
    }

    pub fn with_limits(mut self, idle_threshold_seconds: f64, max_accrual_gap_ms: i64) -> Self {
        self.idle_threshold_seconds = idle_threshold_seconds;
        self.max_accrual_gap_ms = max_accrual_gap_ms;
        self
    }

    pub fn front(&self) -> Option<&str> {
        self.front.as_deref()
    }

    pub fn tracking(&self) -> bool {
        !self.tracked_limit_ids.is_empty()
    }

    pub fn locked(&self) -> bool {
        self.locked
    }

    pub fn suspended(&self) -> bool {
        self.suspended
    }

    pub fn set_front(&mut self, bundle_id: Option<&str>) -> bool {
        let next = bundle_id
            .map(|id| id.to_lowercase())
            .filter(|id| !id.is_empty());
        if next == self.front {
            return false;
        }
        self.front = next;
        true
    }

    pub fn set_locked(&mut self, locked: bool) -> bool {
        if locked == self.locked {
            return false;
        }
        self.locked = locked;
        true
    }

    pub fn set_suspended(&mut self, suspended: bool) -> bool {
        if suspended == self.suspended {
            return false;
        }
        self.suspended = suspended;
        true
    }

    pub fn stop(&mut self) {
        self.tracked_limit_ids.clear();
        self.last_tick_at = None;
    }

    /// Runs one tick against the workspace cache/store and returns the
    /// heads-up and reached events that fired.
    pub fn tick(&mut self, ws: &mut Workspace, now_ms: i64, idle_seconds: f64) -> BudgetTickOutcome {
        let now = Timestamp::from_millis(now_ms);
        let date_key = date_key_of_timestamp(&now);
        let settings = ws.attention_budget_settings.clone();
        let enabled = ws.toolkit_settings.extensions.attention_budget;
        let stored_day = ws.budget_day(&date_key);
        let mut day = stored_day.clone();
        let idle = if idle_seconds.is_finite() && idle_seconds >= 0.0 {
            idle_seconds
        } else {
            0.0
        };
        let counting = enabled && !self.locked && !self.suspended && idle < self.idle_threshold_seconds;
        if counting && !self.tracked_limit_ids.is_empty() {
            if let Some(last) = self.last_tick_at {
                let idle_ms = ((idle - self.idle_threshold_seconds).max(0.0) * 1000.0) as i64;
                let elapsed = (now_ms - idle_ms - last).clamp(0, self.max_accrual_gap_ms);
                day = accrue_budget_usage(&day, &self.tracked_limit_ids, elapsed);
            }
        }
        self.last_tick_at = Some(now_ms);
        let statuses = budget_status_for_day(&settings, &day, &date_key);
        let front = self.front.clone();
        self.tracked_limit_ids = if counting && front.is_some() {
            statuses
                .iter()
                .filter(|status| status.state == BudgetLimitState::Open && status.active_today)
                .filter(|status| limit_has_app(status, front.as_deref().unwrap_or("")))
                .map(|status| status.limit.id)
                .collect()
        } else {
            Vec::new()
        };

        let heads_up = if enabled {
            budget_heads_up_candidates(&statuses, &day)
        } else {
            Vec::new()
        };
        if !heads_up.is_empty() {
            for candidate in &heads_up {
                let key = candidate.limit_id.to_string();
                if !day.warned.contains(&key) {
                    day.warned.push(key);
                }
            }
        }
        let reached_now: Vec<BudgetLimitStatus> = if enabled {
            statuses
                .iter()
                .filter(|status| {
                    status.state == BudgetLimitState::Reached
                        && !day.reached.contains(&status.limit.id.to_string())
                })
                .cloned()
                .collect()
        } else {
            Vec::new()
        };
        if !reached_now.is_empty() {
            for status in &reached_now {
                let key = status.limit.id.to_string();
                if !day.reached.contains(&key) {
                    day.reached.push(key);
                }
            }
        }
        let mut saved = false;
        if day != stored_day {
            saved = ws.save_attention_budget_day(&day);
        }
        let mut events = Vec::new();
        for candidate in heads_up {
            events.push(BudgetEvent::HeadsUp(candidate));
        }
        for status in reached_now {
            let app_name = front.as_deref().and_then(|front| {
                status.limit.items.iter().find_map(|item| match item {
                    AttentionBudgetItem::DesktopApp { bundle_id, name, .. }
                        if bundle_id.to_lowercase() == front =>
                    {
                        Some(name.clone())
                    }
                    _ => None,
                })
            });
            if app_name.is_some() {
                events.push(BudgetEvent::Reached { status, app_name });
            }
        }
        BudgetTickOutcome { events, saved }
    }

    pub fn snapshot(&self, ws: &Workspace, date_key: &DateKey) -> BudgetSnapshot {
        ws.budget_snapshot(date_key)
    }

    pub fn extend(&mut self, ws: &mut Workspace, limit_id: AttentionBudgetLimitId, date_key: &DateKey) -> AttentionBudgetDay {
        ws.extend_budget_limit(limit_id, date_key)
    }

    pub fn unlock_today(
        &mut self,
        ws: &mut Workspace,
        limit_id: AttentionBudgetLimitId,
        date_key: &DateKey,
        reason: Option<&str>,
        now: &Timestamp,
    ) -> AttentionBudgetDay {
        ws.unlock_budget_limit_today(limit_id, date_key, reason, now)
    }

    pub fn force_unlock(&mut self, ws: &mut Workspace, date_key: &DateKey, now: &Timestamp) -> AttentionBudgetDay {
        ws.force_unlock_budget_today(date_key, now)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sf_core::{
        create_local_store, Clock, CreateBudgetLimitInput, MemoryStorageAdapter, TestClock, Workspace,
    };
    use std::sync::Arc;

    const SLACK: &str = "com.tinyspeck.slackmacgap";

    struct Harness {
        ws: Workspace,
        clock: TestClock,
        limit_id: AttentionBudgetLimitId,
        tracker: BudgetTracker,
        now_ms: i64,
        idle: f64,
    }

    fn harness(limit_minutes: u32) -> Harness {
        let clock = TestClock::at_local_date(&DateKey::new("2026-12-27").unwrap(), 10, 0);
        let store = create_local_store(MemoryStorageAdapter::new());
        let mut ws = Workspace::open_at(store, Arc::new(clock.clone())).expect("workspace");
        ws.save_toolkit_settings(sf_core::ToolkitSettings {
            extensions: sf_core::ExtensionToggles {
                distraction_blocking: true,
                attention_budget: true,
                top_thing: true,
                ..Default::default()
            },
            ..Default::default()
        });
        let now = clock.now();
        let limit = ws
            .create_budget_limit(
                CreateBudgetLimitInput {
                    name: Some("Social".to_string()),
                    limit_minutes,
                    items: Some(vec![AttentionBudgetItem::DesktopApp {
                        bundle_id: SLACK.to_string(),
                        name: "Slack".to_string(),
                        icon: None,
                    }]),
                    ..Default::default()
                },
                &now,
            )
            .expect("limit");
        Harness {
            ws,
            clock,
            limit_id: limit.id,
            tracker: BudgetTracker::new().with_limits(300.0, 600_000),
            now_ms: now.to_millis(),
            idle: 0.0,
        }
    }

    impl Harness {
        fn advance(&mut self, ms: i64) {
            self.now_ms += ms;
        }

        fn tick(&mut self) -> BudgetTickOutcome {
            self.tracker.tick(&mut self.ws, self.now_ms, self.idle)
        }

        fn day(&self) -> AttentionBudgetDay {
            let date = date_key_of_timestamp(&Timestamp::from_millis(self.now_ms));
            self.ws.budget_day(&date)
        }

        fn used_ms(&self) -> i64 {
            self.day()
                .used_ms
                .get(&self.limit_id.to_string())
                .map(|value| value.value() as i64)
                .unwrap_or(0)
        }
    }

    #[test]
    fn accrues_only_while_a_budgeted_app_is_frontmost() {
        let mut h = harness(10);
        h.tick();
        h.tracker.set_front(Some(SLACK));
        h.tick();
        h.advance(10_000);
        h.tick();
        assert_eq!(h.used_ms(), 10_000);

        h.tracker.set_front(Some("com.apple.finder"));
        h.tick();
        h.advance(10_000);
        h.tick();
        assert_eq!(h.used_ms(), 10_000);

        h.tracker.set_front(Some(SLACK));
        h.tick();
        h.advance(5_000);
        h.tick();
        assert_eq!(h.used_ms(), 15_000);
    }

    #[test]
    fn caps_a_single_accrual_gap() {
        let mut h = harness(30);
        h.tracker = BudgetTracker::new().with_limits(300.0, 60_000);
        h.tracker.set_front(Some(SLACK));
        h.tick();
        h.advance(5 * 60_000);
        h.tick();
        assert_eq!(h.used_ms(), 60_000);
    }

    #[test]
    fn pauses_accrual_while_idle_locked_or_suspended() {
        let mut h = harness(10);
        h.tracker.set_front(Some(SLACK));
        h.tick();
        h.idle = 400.0;
        h.advance(10_000);
        h.tick();
        assert_eq!(h.used_ms(), 0);

        h.idle = 0.0;
        h.tracker.set_locked(true);
        h.tick();
        h.advance(10_000);
        h.tick();
        assert_eq!(h.used_ms(), 0);

        h.tracker.set_locked(false);
        h.tracker.set_suspended(true);
        h.tick();
        h.advance(10_000);
        h.tick();
        assert_eq!(h.used_ms(), 0);

        h.tracker.set_suspended(false);
        h.tick();
        h.advance(10_000);
        h.tick();
        assert_eq!(h.used_ms(), 10_000);
    }

    #[test]
    fn warns_once_per_limit_when_five_minutes_remain() {
        let mut h = harness(10);
        h.tracker.set_front(Some(SLACK));
        h.tick();
        h.advance(4 * 60_000);
        assert!(h.tick().events.is_empty());

        h.advance(60_000);
        let outcome = h.tick();
        assert_eq!(outcome.events.len(), 1);
        match &outcome.events[0] {
            BudgetEvent::HeadsUp(candidate) => {
                assert_eq!(candidate.limit_id, h.limit_id);
                assert_eq!(candidate.minutes_left, 5);
                assert_eq!(candidate.title, "Social");
            }
            other => panic!("expected heads-up, got {other:?}"),
        }
        assert!(outcome.saved);

        h.advance(10_000);
        assert!(h.tick().events.is_empty());
        assert!(h.day().warned.contains(&h.limit_id.to_string()));
    }

    #[test]
    fn reports_reached_once_and_closes_apps_in_snapshot() {
        let mut h = harness(10);
        h.tracker.set_front(Some(SLACK));
        h.tick();
        h.advance(10 * 60_000);
        let outcome = h.tick();
        let reached: Vec<_> = outcome
            .events
            .iter()
            .filter(|event| matches!(event, BudgetEvent::Reached { .. }))
            .collect();
        assert_eq!(reached.len(), 1);
        match reached[0] {
            BudgetEvent::Reached { status, app_name } => {
                assert_eq!(status.state, BudgetLimitState::Reached);
                assert_eq!(app_name.as_deref(), Some("Slack"));
            }
            _ => unreachable!(),
        }

        h.advance(10_000);
        let again = h.tick();
        assert!(!again.events.iter().any(|event| matches!(event, BudgetEvent::Reached { .. })));

        let date = date_key_of_timestamp(&Timestamp::from_millis(h.now_ms));
        let snapshot = h.tracker.snapshot(&h.ws, &date);
        assert_eq!(snapshot.closed_apps.len(), 1);
        assert_eq!(snapshot.closed_apps[0].bundle_id, SLACK);
        assert_eq!(snapshot.statuses[0].state, BudgetLimitState::Reached);
    }

    #[test]
    fn extend_unlock_and_force_unlock_update_the_day() {
        let mut h = harness(10);
        h.tracker.set_front(Some(SLACK));
        h.tick();
        h.advance(10 * 60_000);
        h.tick();
        let date = date_key_of_timestamp(&Timestamp::from_millis(h.now_ms));
        let extended = h.tracker.extend(&mut h.ws, h.limit_id, &date);
        assert_eq!(
            extended.extended_seconds.get(&h.limit_id.to_string()).map(|value| value.value()),
            Some(sf_core::BUDGET_EXTEND_SECONDS as f64)
        );
        let status = h.ws.budget_snapshot(&date).statuses.remove(0);
        assert_eq!(status.state, BudgetLimitState::Open);

        h.tracker.unlock_today(&mut h.ws, h.limit_id, &date, Some("work"), &h.clock.now());
        let day = h.ws.budget_day(&date);
        assert!(day.unlocked_today.contains_key(&h.limit_id.to_string()));
        let status = h.ws.budget_snapshot(&date).statuses.remove(0);
        assert_eq!(status.state, BudgetLimitState::UnlockedForToday);

        let cleared = h.tracker.force_unlock(&mut h.ws, &date, &h.clock.now());
        assert!(cleared.unlocked_today.contains_key(&h.limit_id.to_string()));
    }
}
