//! Attention budget limits, daily usage, status and heads-up logic (port of
//! `packages/core/src/budget.ts`).

use crate::date::from_date_key;
use crate::domain::{
    default_attention_budget_settings, AttentionBudgetDay, AttentionBudgetItem, AttentionBudgetLimit,
    AttentionBudgetSettings, AttentionBudgetUnlock, DateKey, DesktopAppRef, NonNegativeNumber, Timestamp,
};
use crate::error::Result;
use crate::ids::AttentionBudgetLimitId;
use crate::reminders::BUDGET_HEADS_UP_MINUTES;
use crate::store::LocalStore;
use crate::websites::{normalize_website, website_matches};
use chrono::Datelike;
use std::collections::BTreeMap;

pub const BUDGET_EXTEND_SECONDS: i64 = 5 * 60;
pub const BUDGET_HEADS_UP_SECONDS: i64 = BUDGET_HEADS_UP_MINUTES * 60;
pub const BUDGET_FORCE_UNLOCK_REASON: &str = "Force unlock from Troubleshooting";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BudgetLimitState {
    Open,
    Reached,
    UnlockedForToday,
    NotToday,
}

impl BudgetLimitState {
    pub fn as_str(self) -> &'static str {
        match self {
            BudgetLimitState::Open => "open",
            BudgetLimitState::Reached => "reached",
            BudgetLimitState::UnlockedForToday => "unlocked_for_today",
            BudgetLimitState::NotToday => "not_today",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct BudgetLimitStatus {
    pub limit: AttentionBudgetLimit,
    pub title: String,
    pub state: BudgetLimitState,
    pub active_today: bool,
    pub used_seconds: i64,
    pub allowed_seconds: i64,
    pub remaining_seconds: i64,
    pub extended_seconds: i64,
    pub unlocked_reason: Option<String>,
}

pub fn get_attention_budget_settings(store: &LocalStore) -> Result<AttentionBudgetSettings> {
    Ok(store
        .attention_budget_settings
        .get("budget")?
        .unwrap_or_else(default_attention_budget_settings))
}

pub fn save_attention_budget_settings(
    store: &LocalStore,
    settings: &AttentionBudgetSettings,
) -> Result<AttentionBudgetSettings> {
    let next = AttentionBudgetSettings {
        id: "budget".to_string(),
        limits: settings.limits.clone(),
    };
    store.attention_budget_settings.save(&next)?;
    Ok(next)
}

#[derive(Clone, Debug, Default)]
pub struct CreateBudgetLimitInput {
    pub name: Option<String>,
    pub limit_minutes: u32,
    pub weekdays: Option<Vec<u8>>,
    pub enabled: Option<bool>,
    pub items: Option<Vec<AttentionBudgetItem>>,
}

#[derive(Clone, Debug, Default)]
pub struct BudgetLimitPatch {
    pub name: Option<String>,
    pub limit_minutes: Option<u32>,
    pub weekdays: Option<Vec<u8>>,
    pub enabled: Option<bool>,
    pub items: Option<Vec<AttentionBudgetItem>>,
}

pub fn create_budget_limit(
    store: &LocalStore,
    input: CreateBudgetLimitInput,
    now: &Timestamp,
) -> Result<AttentionBudgetLimit> {
    let current = get_attention_budget_settings(store)?;
    let limit = AttentionBudgetLimit {
        id: AttentionBudgetLimitId::new(),
        name: input.name.unwrap_or_default(),
        limit_minutes: input.limit_minutes,
        weekdays: input.weekdays.unwrap_or_else(|| vec![0, 1, 2, 3, 4, 5, 6]),
        enabled: input.enabled.unwrap_or(true),
        items: input.items.unwrap_or_default(),
        created_at: now.clone(),
        updated_at: now.clone(),
    };
    let mut limits = current.limits;
    limits.push(limit.clone());
    save_attention_budget_settings(
        store,
        &AttentionBudgetSettings {
            id: "budget".to_string(),
            limits,
        },
    )?;
    Ok(limit)
}

pub fn update_budget_limit(
    store: &LocalStore,
    id: AttentionBudgetLimitId,
    patch: BudgetLimitPatch,
    now: &Timestamp,
) -> Result<Option<AttentionBudgetLimit>> {
    let current = get_attention_budget_settings(store)?;
    let id_text = id.to_string();
    let Some(existing) = current.limits.iter().find(|limit| limit.id.to_string() == id_text) else {
        return Ok(None);
    };
    let next = AttentionBudgetLimit {
        id,
        name: patch.name.unwrap_or_else(|| existing.name.clone()),
        limit_minutes: patch.limit_minutes.unwrap_or(existing.limit_minutes),
        weekdays: patch.weekdays.unwrap_or_else(|| existing.weekdays.clone()),
        enabled: patch.enabled.unwrap_or(existing.enabled),
        items: patch.items.unwrap_or_else(|| existing.items.clone()),
        created_at: existing.created_at.clone(),
        updated_at: now.clone(),
    };
    let limits: Vec<AttentionBudgetLimit> = current
        .limits
        .iter()
        .map(|limit| if limit.id.to_string() == id_text { next.clone() } else { limit.clone() })
        .collect();
    save_attention_budget_settings(
        store,
        &AttentionBudgetSettings {
            id: "budget".to_string(),
            limits,
        },
    )?;
    Ok(Some(next))
}

pub fn delete_budget_limit(store: &LocalStore, id: AttentionBudgetLimitId) -> Result<bool> {
    let current = get_attention_budget_settings(store)?;
    let id_text = id.to_string();
    if !current.limits.iter().any(|limit| limit.id.to_string() == id_text) {
        return Ok(false);
    }
    let limits = current
        .limits
        .into_iter()
        .filter(|limit| limit.id.to_string() != id_text)
        .collect();
    save_attention_budget_settings(
        store,
        &AttentionBudgetSettings {
            id: "budget".to_string(),
            limits,
        },
    )?;
    Ok(true)
}

pub fn empty_budget_day(date_key: &DateKey) -> AttentionBudgetDay {
    AttentionBudgetDay {
        id: date_key.clone(),
        local_date: date_key.clone(),
        used_ms: BTreeMap::new(),
        warned: Vec::new(),
        reached: Vec::new(),
        extended_seconds: BTreeMap::new(),
        unlocked_today: BTreeMap::new(),
    }
}

pub fn get_attention_budget_day(store: &LocalStore, date_key: &DateKey) -> Result<AttentionBudgetDay> {
    Ok(store
        .attention_budget_days
        .get(date_key.as_str())?
        .unwrap_or_else(|| empty_budget_day(date_key)))
}

pub fn save_attention_budget_day(store: &LocalStore, day: &AttentionBudgetDay) -> Result<()> {
    store.attention_budget_days.save(day)
}

pub fn budget_limit_title(limit: &AttentionBudgetLimit) -> String {
    let name = limit.name.trim();
    if !name.is_empty() {
        return name.to_string();
    }
    let names: Vec<&str> = limit
        .items
        .iter()
        .map(|item| match item {
            AttentionBudgetItem::Website { url_pattern } => url_pattern.as_str(),
            AttentionBudgetItem::DesktopApp { name, .. } => name.as_str(),
        })
        .collect();
    if names.is_empty() {
        return "Budget".to_string();
    }
    if names.len() <= 2 {
        return names.join(", ");
    }
    format!("{}, {} +{}", names[0], names[1], names.len() - 2)
}

pub fn budget_limit_websites(limit: &AttentionBudgetLimit) -> Vec<String> {
    limit
        .items
        .iter()
        .filter_map(|item| match item {
            AttentionBudgetItem::Website { url_pattern } => Some(url_pattern.clone()),
            _ => None,
        })
        .collect()
}

pub fn budget_limit_apps(limit: &AttentionBudgetLimit) -> Vec<DesktopAppRef> {
    limit
        .items
        .iter()
        .filter_map(|item| match item {
            AttentionBudgetItem::DesktopApp {
                bundle_id,
                name,
                icon,
            } => Some(DesktopAppRef {
                bundle_id: bundle_id.clone(),
                name: name.clone(),
                icon: icon.clone(),
            }),
            _ => None,
        })
        .collect()
}

pub fn weekday_of_date_key(date_key: &DateKey) -> u8 {
    from_date_key(date_key).weekday().num_days_from_sunday() as u8
}

pub fn is_budget_limit_active_on(limit: &AttentionBudgetLimit, date_key: &DateKey) -> bool {
    limit.enabled && limit.weekdays.contains(&weekday_of_date_key(date_key))
}

pub fn budget_status_for_day(
    settings: &AttentionBudgetSettings,
    day: &AttentionBudgetDay,
    date_key: &DateKey,
) -> Vec<BudgetLimitStatus> {
    settings
        .limits
        .iter()
        .map(|limit| {
            let id = limit.id.to_string();
            let active_today = is_budget_limit_active_on(limit, date_key);
            let used_ms = day.used_ms.get(&id).map(|value| value.value()).unwrap_or(0.0);
            let used_seconds = (used_ms / 1000.0).floor() as i64;
            let extended_seconds = day
                .extended_seconds
                .get(&id)
                .map(|value| value.value() as i64)
                .unwrap_or(0);
            let allowed_seconds = limit.limit_minutes as i64 * 60 + extended_seconds;
            let unlocked = day.unlocked_today.get(&id);
            let state = if !active_today {
                BudgetLimitState::NotToday
            } else if unlocked.is_some() {
                BudgetLimitState::UnlockedForToday
            } else if used_seconds >= allowed_seconds {
                BudgetLimitState::Reached
            } else {
                BudgetLimitState::Open
            };
            BudgetLimitStatus {
                limit: limit.clone(),
                title: budget_limit_title(limit),
                state,
                active_today,
                used_seconds,
                allowed_seconds,
                remaining_seconds: (allowed_seconds - used_seconds).max(0),
                extended_seconds,
                unlocked_reason: unlocked.and_then(|unlock| unlock.reason.clone()),
            }
        })
        .collect()
}

pub fn budget_limit_for_app(statuses: &[BudgetLimitStatus], bundle_id: &str) -> Option<BudgetLimitStatus> {
    let id = bundle_id.to_lowercase();
    statuses
        .iter()
        .find(|status| {
            status.state == BudgetLimitState::Reached
                && status.limit.items.iter().any(|item| match item {
                    AttentionBudgetItem::DesktopApp { bundle_id, .. } => bundle_id.to_lowercase() == id,
                    _ => false,
                })
        })
        .cloned()
}

pub fn budget_limit_for_website(statuses: &[BudgetLimitStatus], host: &str) -> Option<BudgetLimitStatus> {
    statuses
        .iter()
        .find(|status| {
            status.state == BudgetLimitState::Reached
                && status.limit.items.iter().any(|item| match item {
                    AttentionBudgetItem::Website { url_pattern } => website_matches(host, url_pattern),
                    _ => false,
                })
        })
        .cloned()
}

#[derive(Clone, Debug, PartialEq)]
pub struct BudgetSnapshot {
    pub date_key: DateKey,
    pub day: AttentionBudgetDay,
    pub statuses: Vec<BudgetLimitStatus>,
    pub closed_apps: Vec<ClosedBudgetApp>,
}

pub fn limit_has_app(status: &BudgetLimitStatus, bundle_id: &str) -> bool {
    let id = bundle_id.to_lowercase();
    status.limit.items.iter().any(|item| match item {
        AttentionBudgetItem::DesktopApp { bundle_id, .. } => bundle_id.to_lowercase() == id,
        _ => false,
    })
}

#[derive(Clone, Debug, PartialEq)]
pub struct ClosedBudgetApp {
    pub bundle_id: String,
    pub name: String,
    pub icon: Option<String>,
    pub limit_id: AttentionBudgetLimitId,
    pub limit_title: String,
    pub allowed_seconds: i64,
}

pub fn budget_closed_apps(statuses: &[BudgetLimitStatus]) -> Vec<ClosedBudgetApp> {
    let mut closed = Vec::new();
    for status in statuses {
        if status.state != BudgetLimitState::Reached {
            continue;
        }
        for item in &status.limit.items {
            if let AttentionBudgetItem::DesktopApp {
                bundle_id,
                name,
                icon,
            } = item
            {
                closed.push(ClosedBudgetApp {
                    bundle_id: bundle_id.clone(),
                    name: name.clone(),
                    icon: icon.clone(),
                    limit_id: status.limit.id,
                    limit_title: status.title.clone(),
                    allowed_seconds: status.allowed_seconds,
                });
            }
        }
    }
    closed
}

pub fn budget_closed_websites(statuses: &[BudgetLimitStatus]) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut result = Vec::new();
    for status in statuses.iter().filter(|status| status.state == BudgetLimitState::Reached) {
        for website in budget_limit_websites(&status.limit) {
            if seen.insert(website.clone()) {
                result.push(website);
            }
        }
    }
    result
}

#[derive(Clone, Debug, PartialEq)]
pub struct BudgetHeadsUpCandidate {
    pub limit_id: AttentionBudgetLimitId,
    pub title: String,
    pub minutes_left: i64,
    pub message: String,
}

pub fn budget_heads_up_candidates(
    statuses: &[BudgetLimitStatus],
    day: &AttentionBudgetDay,
) -> Vec<BudgetHeadsUpCandidate> {
    let mut candidates = Vec::new();
    for status in statuses {
        if status.state != BudgetLimitState::Open || !status.active_today {
            continue;
        }
        let id = status.limit.id.to_string();
        if day.warned.contains(&id) {
            continue;
        }
        if status.remaining_seconds <= 0 || status.remaining_seconds > BUDGET_HEADS_UP_SECONDS {
            continue;
        }
        let minutes_left = ((status.remaining_seconds + 59) / 60).max(1);
        let unit = if minutes_left == 1 { "minute" } else { "minutes" };
        candidates.push(BudgetHeadsUpCandidate {
            limit_id: status.limit.id,
            title: status.title.clone(),
            minutes_left,
            message: format!("{minutes_left} {unit} left on {} today", status.title),
        });
    }
    candidates
}

pub fn accrue_budget_usage(
    day: &AttentionBudgetDay,
    limit_ids: &[AttentionBudgetLimitId],
    elapsed_ms: i64,
) -> AttentionBudgetDay {
    if elapsed_ms <= 0 || limit_ids.is_empty() {
        return day.clone();
    }
    let mut used_ms = day.used_ms.clone();
    for limit_id in limit_ids {
        let key = limit_id.to_string();
        let current = used_ms.get(&key).map(|value| value.value()).unwrap_or(0.0);
        if let Ok(next) = NonNegativeNumber::new(current + elapsed_ms as f64) {
            used_ms.insert(key, next);
        }
    }
    AttentionBudgetDay {
        used_ms,
        ..day.clone()
    }
}

pub fn extend_budget_limit(
    day: &AttentionBudgetDay,
    limit_id: AttentionBudgetLimitId,
    seconds: i64,
) -> AttentionBudgetDay {
    let key = limit_id.to_string();
    let mut extended_seconds = day.extended_seconds.clone();
    let current = extended_seconds.get(&key).map(|value| value.value()).unwrap_or(0.0);
    if let Ok(next) = NonNegativeNumber::new(current + seconds.max(0) as f64) {
        extended_seconds.insert(key.clone(), next);
    }
    AttentionBudgetDay {
        extended_seconds,
        reached: day.reached.iter().filter(|id| **id != key).cloned().collect(),
        ..day.clone()
    }
}

pub fn unlock_budget_limit_today(
    day: &AttentionBudgetDay,
    limit_id: AttentionBudgetLimitId,
    reason: Option<&str>,
    now: &Timestamp,
) -> AttentionBudgetDay {
    let trimmed = reason.unwrap_or("").trim();
    let mut unlocked_today = day.unlocked_today.clone();
    unlocked_today.insert(
        limit_id.to_string(),
        AttentionBudgetUnlock {
            reason: if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            },
            at: now.clone(),
        },
    );
    AttentionBudgetDay {
        unlocked_today,
        ..day.clone()
    }
}

pub fn force_unlock_budget_today(
    settings: &AttentionBudgetSettings,
    day: &AttentionBudgetDay,
    date_key: &DateKey,
    now: &Timestamp,
) -> AttentionBudgetDay {
    let mut next = day.clone();
    for limit in &settings.limits {
        if !is_budget_limit_active_on(limit, date_key) {
            continue;
        }
        next = unlock_budget_limit_today(&next, limit.id, Some(BUDGET_FORCE_UNLOCK_REASON), now);
    }
    next
}

pub fn budget_limit_for_website_input(limit: &AttentionBudgetLimit, host: &str) -> bool {
    let Some(normalized) = normalize_website(host) else {
        return false;
    };
    budget_limit_websites(limit)
        .iter()
        .any(|pattern| website_matches(&normalized, pattern))
}

const WEEKDAY_LABELS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

pub fn budget_weekdays_label(weekdays: &[u8]) -> String {
    let mut sorted: Vec<u8> = weekdays.to_vec();
    sorted.sort_unstable();
    sorted.dedup();
    let joined = sorted
        .iter()
        .map(|day| day.to_string())
        .collect::<Vec<_>>()
        .join(",");
    if joined == "0,1,2,3,4,5,6" {
        return "Every day".to_string();
    }
    if joined == "1,2,3,4,5" {
        return "Weekdays".to_string();
    }
    if joined == "0,6" {
        return "Weekends".to_string();
    }
    if sorted.is_empty() {
        return "No days".to_string();
    }
    sorted
        .iter()
        .filter_map(|day| WEEKDAY_LABELS.get(*day as usize))
        .copied()
        .collect::<Vec<_>>()
        .join(", ")
}

pub fn format_budget_minutes(seconds: i64) -> String {
    let total_minutes = ((seconds.max(0) as f64) / 60.0).round() as i64;
    if total_minutes < 60 {
        return format!("{total_minutes} min");
    }
    let hours = total_minutes / 60;
    let minutes = total_minutes % 60;
    if minutes == 0 {
        format!("{hours} h")
    } else {
        format!("{hours} h {minutes} min")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::date::to_date_key;
        use crate::ids::AttentionBudgetLimitId;
    use crate::storage::MemoryStorageAdapter;
    use crate::store::create_local_store;
    use chrono::NaiveDate;

    fn now() -> Timestamp {
        Timestamp::new("2026-12-27T10:00:00.000Z").unwrap()
    }

    fn today() -> DateKey {
        DateKey::new("2026-12-27").unwrap()
    }

    fn limit(overrides: impl FnOnce(&mut AttentionBudgetLimit)) -> AttentionBudgetLimit {
        let mut limit = AttentionBudgetLimit {
            id: AttentionBudgetLimitId::new(),
            name: String::new(),
            limit_minutes: 30,
            weekdays: vec![0, 1, 2, 3, 4, 5, 6],
            enabled: true,
            items: vec![
                AttentionBudgetItem::DesktopApp {
                    bundle_id: "com.tinyspeck.slackmacgap".to_string(),
                    name: "Slack".to_string(),
                    icon: None,
                },
                AttentionBudgetItem::Website {
                    url_pattern: "x.com".to_string(),
                },
            ],
            created_at: now(),
            updated_at: now(),
        };
        overrides(&mut limit);
        limit
    }

    fn day_with(overrides: impl FnOnce(&mut AttentionBudgetDay)) -> AttentionBudgetDay {
        let mut day = empty_budget_day(&today());
        overrides(&mut day);
        day
    }

    fn ms(day: &mut AttentionBudgetDay, id: &AttentionBudgetLimitId, value: i64) {
        day.used_ms
            .insert(id.to_string(), NonNegativeNumber::new(value as f64).unwrap());
    }

    #[test]
    fn creates_updates_and_deletes_limits_in_the_store() {
        let store = create_local_store(MemoryStorageAdapter::new());
        assert!(get_attention_budget_settings(&store).unwrap().limits.is_empty());
        let created = create_budget_limit(
            &store,
            CreateBudgetLimitInput {
                limit_minutes: 20,
                items: Some(vec![
                    AttentionBudgetItem::DesktopApp {
                        bundle_id: "com.tinyspeck.slackmacgap".to_string(),
                        name: "Slack".to_string(),
                        icon: None,
                    },
                    AttentionBudgetItem::Website {
                        url_pattern: "x.com".to_string(),
                    },
                ]),
                ..Default::default()
            },
            &now(),
        )
        .unwrap();
        assert_eq!(created.limit_minutes, 20);
        assert_eq!(created.weekdays, vec![0, 1, 2, 3, 4, 5, 6]);
        let updated = update_budget_limit(
            &store,
            created.id,
            BudgetLimitPatch {
                name: Some("Social".to_string()),
                limit_minutes: Some(45),
                ..Default::default()
            },
            &now(),
        )
        .unwrap()
        .unwrap();
        assert_eq!(updated.name, "Social");
        assert_eq!(updated.limit_minutes, 45);
        assert!(update_budget_limit(
            &store,
            AttentionBudgetLimitId::new(),
            BudgetLimitPatch {
                name: Some("Nope".to_string()),
                ..Default::default()
            },
            &now(),
        )
        .unwrap()
        .is_none());
        assert!(delete_budget_limit(&store, created.id).unwrap());
        assert!(!delete_budget_limit(&store, created.id).unwrap());
        assert!(get_attention_budget_settings(&store).unwrap().limits.is_empty());
    }

    #[test]
    fn builds_titles_item_lists_and_weekday_labels() {
        let named = limit(|limit| limit.name = "  Social  ".to_string());
        assert_eq!(budget_limit_title(&named), "Social");
        let default_limit = limit(|_| {});
        assert_eq!(budget_limit_title(&default_limit), "Slack, x.com");
        let three_sites = limit(|limit| {
            limit.items = vec![
                AttentionBudgetItem::Website {
                    url_pattern: "a.com".to_string(),
                },
                AttentionBudgetItem::Website {
                    url_pattern: "b.com".to_string(),
                },
                AttentionBudgetItem::Website {
                    url_pattern: "c.com".to_string(),
                },
            ]
        });
        assert_eq!(budget_limit_title(&three_sites), "a.com, b.com +1");
        assert_eq!(budget_limit_title(&limit(|limit| limit.items = vec![])), "Budget");
        assert_eq!(budget_limit_websites(&default_limit), vec!["x.com"]);
        assert_eq!(
            budget_limit_apps(&default_limit),
            vec![DesktopAppRef {
                bundle_id: "com.tinyspeck.slackmacgap".to_string(),
                name: "Slack".to_string(),
                icon: None,
            }]
        );
        assert_eq!(budget_weekdays_label(&[0, 1, 2, 3, 4, 5, 6]), "Every day");
        assert_eq!(budget_weekdays_label(&[1, 2, 3, 4, 5]), "Weekdays");
        assert_eq!(budget_weekdays_label(&[0, 6]), "Weekends");
        assert_eq!(budget_weekdays_label(&[1, 3, 5]), "Mon, Wed, Fri");
        assert_eq!(budget_weekdays_label(&[]), "No days");
        assert_eq!(format_budget_minutes(90), "2 min");
        assert_eq!(format_budget_minutes(3600), "1 h");
        assert_eq!(format_budget_minutes(5400), "1 h 30 min");
    }

    #[test]
    fn checks_active_weekdays_and_website_matching() {
        let weekday_only = limit(|limit| limit.weekdays = vec![1, 2, 3, 4, 5]);
        assert!(is_budget_limit_active_on(
            &weekday_only,
            &DateKey::new("2026-12-28").unwrap()
        ));
        assert!(!is_budget_limit_active_on(&weekday_only, &today()));
        assert!(!is_budget_limit_active_on(
            &limit(|limit| limit.enabled = false),
            &DateKey::new("2026-12-28").unwrap()
        ));
        let default_limit = limit(|_| {});
        assert!(budget_limit_for_website_input(&default_limit, "https://www.x.com/home"));
        assert!(budget_limit_for_website_input(&default_limit, "mobile.x.com"));
        assert!(!budget_limit_for_website_input(&default_limit, "notx.com"));
    }

    #[test]
    fn computes_open_reached_unlocked_and_not_today_states() {
        let open = limit(|limit| limit.name = "Open".to_string());
        let reached = limit(|limit| {
            limit.name = "Reached".to_string();
            limit.limit_minutes = 5;
        });
        let unlocked = limit(|limit| {
            limit.name = "Unlocked".to_string();
            limit.limit_minutes = 5;
        });
        let weekend = limit(|limit| {
            limit.name = "Weekend".to_string();
            limit.weekdays = vec![1, 2, 3, 4, 5];
        });
        let settings = AttentionBudgetSettings {
            id: "budget".to_string(),
            limits: vec![open.clone(), reached.clone(), unlocked.clone(), weekend.clone()],
        };
        let day = day_with(|day| {
            ms(day, &open.id, 10 * 60_000);
            ms(day, &reached.id, 5 * 60_000);
            ms(day, &unlocked.id, 5 * 60_000);
            day.unlocked_today.insert(
                unlocked.id.to_string(),
                AttentionBudgetUnlock {
                    reason: Some("Work".to_string()),
                    at: now(),
                },
            );
        });
        let statuses = budget_status_for_day(&settings, &day, &today());
        let by_id = |id: AttentionBudgetLimitId| {
            statuses
                .iter()
                .find(|status| status.limit.id == id)
                .expect("status")
                .clone()
        };
        let open_status = by_id(open.id);
        assert_eq!(open_status.state, BudgetLimitState::Open);
        assert_eq!(open_status.used_seconds, 600);
        assert_eq!(open_status.allowed_seconds, 1800);
        assert_eq!(open_status.remaining_seconds, 1200);
        let reached_status = by_id(reached.id);
        assert_eq!(reached_status.state, BudgetLimitState::Reached);
        assert_eq!(reached_status.remaining_seconds, 0);
        let unlocked_status = by_id(unlocked.id);
        assert_eq!(unlocked_status.state, BudgetLimitState::UnlockedForToday);
        assert_eq!(unlocked_status.unlocked_reason.as_deref(), Some("Work"));
        let weekend_status = by_id(weekend.id);
        assert_eq!(weekend_status.state, BudgetLimitState::NotToday);
        assert!(!weekend_status.active_today);
    }

    #[test]
    fn adds_extended_seconds_to_the_allowance() {
        let l = limit(|limit| limit.limit_minutes = 5);
        let settings = AttentionBudgetSettings {
            id: "budget".to_string(),
            limits: vec![l.clone()],
        };
        let day = day_with(|day| {
            ms(day, &l.id, 5 * 60_000);
            day.extended_seconds.insert(
                l.id.to_string(),
                NonNegativeNumber::new(BUDGET_EXTEND_SECONDS as f64).unwrap(),
            );
        });
        let statuses = budget_status_for_day(&settings, &day, &today());
        assert_eq!(statuses[0].state, BudgetLimitState::Open);
        assert_eq!(statuses[0].allowed_seconds, 600);
        assert_eq!(statuses[0].remaining_seconds, 300);
    }

    #[test]
    fn finds_closed_limits_for_apps_and_websites() {
        let l = limit(|limit| limit.limit_minutes = 5);
        let settings = AttentionBudgetSettings {
            id: "budget".to_string(),
            limits: vec![l.clone()],
        };
        let day = day_with(|day| ms(day, &l.id, 5 * 60_000));
        let closed = budget_status_for_day(&settings, &day, &today());
        assert_eq!(
            budget_limit_for_app(&closed, "COM.TINYSPECK.SLACKMACGAP")
                .unwrap()
                .limit
                .id,
            l.id
        );
        assert!(budget_limit_for_app(&closed, "com.apple.Safari").is_none());
        assert_eq!(budget_limit_for_website(&closed, "www.x.com").unwrap().limit.id, l.id);
        assert!(budget_limit_for_website(&closed, "example.com").is_none());
        assert_eq!(
            budget_closed_apps(&closed),
            vec![ClosedBudgetApp {
                bundle_id: "com.tinyspeck.slackmacgap".to_string(),
                name: "Slack".to_string(),
                icon: None,
                limit_id: l.id,
                limit_title: "Slack, x.com".to_string(),
                allowed_seconds: 300,
            }]
        );
        assert_eq!(budget_closed_websites(&closed), vec!["x.com"]);
        let open = budget_status_for_day(&settings, &empty_budget_day(&today()), &today());
        assert!(budget_limit_for_app(&open, "com.tinyspeck.slackmacgap").is_none());
        assert!(budget_closed_apps(&open).is_empty());
    }

    #[test]
    fn raises_a_heads_up_once_when_five_minutes_or_less_remain() {
        let l = limit(|limit| limit.limit_minutes = 30);
        let settings = AttentionBudgetSettings {
            id: "budget".to_string(),
            limits: vec![l.clone()],
        };
        let at25 = budget_status_for_day(
            &settings,
            &day_with(|day| ms(day, &l.id, 25 * 60_000)),
            &today(),
        );
        let candidates = budget_heads_up_candidates(&at25, &empty_budget_day(&today()));
        assert_eq!(
            candidates,
            vec![BudgetHeadsUpCandidate {
                limit_id: l.id,
                title: "Slack, x.com".to_string(),
                minutes_left: 5,
                message: "5 minutes left on Slack, x.com today".to_string(),
            }]
        );
        assert!(budget_heads_up_candidates(
            &at25,
            &day_with(|day| day.warned.push(l.id.to_string()))
        )
        .is_empty());
        let at20 = budget_status_for_day(
            &settings,
            &day_with(|day| ms(day, &l.id, 20 * 60_000)),
            &today(),
        );
        assert!(budget_heads_up_candidates(&at20, &empty_budget_day(&today())).is_empty());
        let reached = budget_status_for_day(
            &settings,
            &day_with(|day| ms(day, &l.id, 30 * 60_000)),
            &today(),
        );
        assert!(budget_heads_up_candidates(&reached, &empty_budget_day(&today())).is_empty());
        let at26 = budget_status_for_day(
            &settings,
            &day_with(|day| ms(day, &l.id, 26 * 60_000 + 30_000)),
            &today(),
        );
        assert_eq!(
            budget_heads_up_candidates(&at26, &empty_budget_day(&today()))[0].minutes_left,
            4
        );
        let at29 = budget_status_for_day(
            &settings,
            &day_with(|day| ms(day, &l.id, 29 * 60_000)),
            &today(),
        );
        assert_eq!(
            budget_heads_up_candidates(&at29, &empty_budget_day(&today()))[0].message,
            "1 minute left on Slack, x.com today"
        );
    }

    #[test]
    fn accrues_usage_extends_unlocks_and_force_unlocks() {
        let l = limit(|limit| limit.limit_minutes = 5);
        let base = empty_budget_day(&today());
        let accrued = accrue_budget_usage(&base, &[l.id], 10_000);
        assert_eq!(accrued.used_ms[&l.id.to_string()].value(), 10_000.0);
        assert_eq!(accrue_budget_usage(&accrued, &[l.id], 0), accrued);
        assert_eq!(accrue_budget_usage(&accrued, &[], 10_000), accrued);

        let extended = extend_budget_limit(&accrued, l.id, BUDGET_EXTEND_SECONDS);
        assert_eq!(extended.extended_seconds[&l.id.to_string()].value(), 300.0);
        assert_eq!(
            extend_budget_limit(&extended, l.id, 60).extended_seconds[&l.id.to_string()].value(),
            360.0
        );
        let reached_day = day_with(|day| day.reached.push(l.id.to_string()));
        assert!(extend_budget_limit(&reached_day, l.id, BUDGET_EXTEND_SECONDS)
            .reached
            .is_empty());

        let unlocked = unlock_budget_limit_today(&accrued, l.id, Some("  Work call  "), &now());
        let unlock = unlocked.unlocked_today[&l.id.to_string()].clone();
        assert_eq!(unlock.reason.as_deref(), Some("Work call"));
        assert_eq!(unlock.at, now());
        assert!(unlock_budget_limit_today(&accrued, l.id, Some("   "), &now()).unlocked_today
            [&l.id.to_string()]
            .reason
            .is_none());

        let settings = AttentionBudgetSettings {
            id: "budget".to_string(),
            limits: vec![l.clone(), limit(|limit| limit.weekdays = vec![1])],
        };
        let forced = force_unlock_budget_today(&settings, &accrued, &today(), &now());
        assert_eq!(
            forced.unlocked_today[&l.id.to_string()].reason.as_deref(),
            Some(BUDGET_FORCE_UNLOCK_REASON)
        );
        assert_eq!(forced.unlocked_today.len(), 1);
    }

    #[test]
    fn stores_and_loads_the_day_record() {
        let store = create_local_store(MemoryStorageAdapter::new());
        let empty = get_attention_budget_day(&store, &today()).unwrap();
        assert_eq!(empty, empty_budget_day(&today()));
        let mut next = empty.clone();
        ms(&mut next, &limit(|_| {}).id, 1000);
        let key = next.used_ms.keys().next().unwrap().clone();
        save_attention_budget_day(&store, &next).unwrap();
        assert_eq!(
            get_attention_budget_day(&store, &today()).unwrap().used_ms[&key].value(),
            1000.0
        );
        assert!(get_attention_budget_day(&store, &DateKey::new("2026-12-28").unwrap())
            .unwrap()
            .used_ms
            .is_empty());
    }

    #[test]
    fn weekday_helpers_match_local_dates() {
        let date = NaiveDate::from_ymd_opt(2026, 12, 27).unwrap();
        assert_eq!(weekday_of_date_key(&to_date_key(date)), 0);
    }
}
