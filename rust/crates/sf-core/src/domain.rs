use crate::error::{CoreError, Result};
use crate::ids::{
    AttentionBudgetLimitId, BlockId, BlockingPresetId, BlockingUnlockId, CoachMemoryId, CoachMessageId,
    CoachTargetId, CoachThreadId, CompassAssessmentId, CompassRecommendationId, FocusSessionId, GoalId,
    JournalEntryId, LoopId, LoopRunId, MilestoneId, NoticeId, ReportId, SeasonId, SeasonPlanId, SubtaskId,
    SyncSessionId, TaskId,
};
use crate::validation::{
    ensure, ensure_hh_mm, ensure_non_empty, ensure_range,
};
use crate::validation::Validate;
use chrono::{DateTime, FixedOffset, NaiveDate, SecondsFormat, Utc};
use serde::{de, Deserialize, Deserializer, Serialize, Serializer};
use std::collections::BTreeMap;
use std::fmt;
use std::str::FromStr;

pub(crate) fn default_true() -> bool {
    true
}

fn default_weekdays() -> Vec<u8> {
    vec![1, 2, 3, 4, 5]
}

fn default_all_weekdays() -> Vec<u8> {
    vec![0, 1, 2, 3, 4, 5, 6]
}

fn default_time_0800() -> String {
    "08:00".to_string()
}

fn default_time_0900() -> String {
    "09:00".to_string()
}

pub(crate) fn default_local() -> String {
    "local".to_string()
}

pub(crate) fn default_darwin() -> String {
    "darwin".to_string()
}

fn default_hour_height() -> u32 {
    72
}

fn default_wake_up_minutes() -> u32 {
    420
}

fn default_wind_down_minutes() -> u32 {
    1380
}

fn default_lead_seconds() -> u32 {
    120
}

fn default_volume() -> u32 {
    30
}

fn default_season_number() -> u32 {
    1
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct DateKey(String);

impl DateKey {
    pub fn new(value: impl Into<String>) -> Result<Self> {
        let value = value.into();
        let bytes = value.as_bytes();
        let valid = bytes.len() == 10
            && bytes[..4].iter().all(u8::is_ascii_digit)
            && bytes[4] == b'-'
            && bytes[5..7].iter().all(u8::is_ascii_digit)
            && bytes[7] == b'-'
            && bytes[8..].iter().all(u8::is_ascii_digit)
            && NaiveDate::parse_from_str(&value, "%Y-%m-%d").is_ok();
        if valid {
            Ok(Self(value))
        } else {
            Err(CoreError::validation(format!("invalid date key: {value}")))
        }
    }

    pub fn from_naive_date(date: NaiveDate) -> Self {
        Self(date.format("%Y-%m-%d").to_string())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn to_naive_date(&self) -> NaiveDate {
        NaiveDate::parse_from_str(&self.0, "%Y-%m-%d").expect("validated date key")
    }
}

impl fmt::Display for DateKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl FromStr for DateKey {
    type Err = CoreError;

    fn from_str(value: &str) -> Result<Self> {
        Self::new(value)
    }
}

impl TryFrom<&str> for DateKey {
    type Error = CoreError;

    fn try_from(value: &str) -> Result<Self> {
        Self::new(value)
    }
}

impl TryFrom<String> for DateKey {
    type Error = CoreError;

    fn try_from(value: String) -> Result<Self> {
        Self::new(value)
    }
}

impl Serialize for DateKey {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for DateKey {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        Self::new(value).map_err(de::Error::custom)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Timestamp(String);

fn is_strict_iso_datetime(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() < 20 {
        return false;
    }
    let digits = |range: std::ops::Range<usize>| bytes[range].iter().all(u8::is_ascii_digit);
    if !(digits(0..4) && digits(5..7) && digits(8..10) && digits(11..13) && digits(14..16) && digits(17..19)) {
        return false;
    }
    if bytes[4] != b'-' || bytes[7] != b'-' || bytes[10] != b'T' || bytes[13] != b':' || bytes[16] != b':' {
        return false;
    }
    let seconds = (bytes[17] - b'0') * 10 + (bytes[18] - b'0');
    if seconds > 59 {
        return false;
    }
    let mut rest = &bytes[19..];
    if rest.first() == Some(&b'.') {
        rest = &rest[1..];
        let fraction_len = rest.iter().take_while(|byte| byte.is_ascii_digit()).count();
        if fraction_len == 0 {
            return false;
        }
        rest = &rest[fraction_len..];
    }
    let zone_ok = match rest {
        [b'Z'] => true,
        [sign, hour_tens, hour_ones, b':', minute_tens, minute_ones]
            if (*sign == b'+' || *sign == b'-')
                && [hour_tens, hour_ones, minute_tens, minute_ones]
                    .iter()
                    .all(|byte| byte.is_ascii_digit()) =>
        {
            true
        }
        _ => false,
    };
    zone_ok && DateTime::parse_from_rfc3339(value).is_ok()
}

impl Timestamp {
    pub fn new(value: impl Into<String>) -> Result<Self> {
        let value = value.into();
        if !is_strict_iso_datetime(&value) {
            return Err(CoreError::validation(format!("invalid timestamp: {value}")));
        }
        Ok(Self(value))
    }

    pub fn now() -> Self {
        Self::from_utc(Utc::now())
    }

    pub fn from_utc(date: DateTime<Utc>) -> Self {
        Self(date.to_rfc3339_opts(SecondsFormat::Millis, true))
    }

    pub fn from_millis(ms: i64) -> Self {
        let date = DateTime::<Utc>::from_timestamp_millis(ms).unwrap_or_else(Utc::now);
        Self::from_utc(date)
    }

    pub fn to_millis(&self) -> i64 {
        self.to_utc().timestamp_millis()
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn to_datetime(&self) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(&self.0).expect("validated timestamp")
    }

    pub fn to_utc(&self) -> DateTime<Utc> {
        self.to_datetime().with_timezone(&Utc)
    }
}

impl fmt::Display for Timestamp {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl FromStr for Timestamp {
    type Err = CoreError;

    fn from_str(value: &str) -> Result<Self> {
        Self::new(value)
    }
}

impl TryFrom<&str> for Timestamp {
    type Error = CoreError;

    fn try_from(value: &str) -> Result<Self> {
        Self::new(value)
    }
}

impl Serialize for Timestamp {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for Timestamp {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        Self::new(value).map_err(de::Error::custom)
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, PartialOrd)]
pub struct NonNegativeNumber(f64);

impl NonNegativeNumber {
    pub fn new(value: f64) -> Result<Self> {
        if value.is_finite() && value >= 0.0 {
            Ok(Self(value))
        } else {
            Err(CoreError::validation(format!(
                "expected a non-negative number, got {value}"
            )))
        }
    }

    pub fn value(self) -> f64 {
        self.0
    }
}

impl From<u64> for NonNegativeNumber {
    fn from(value: u64) -> Self {
        Self(value as f64)
    }
}

impl Serialize for NonNegativeNumber {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        if self.0.fract() == 0.0 && self.0 <= 9_007_199_254_740_991.0 {
            serializer.serialize_i64(self.0 as i64)
        } else {
            serializer.serialize_f64(self.0)
        }
    }
}

impl<'de> Deserialize<'de> for NonNegativeNumber {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        let value = f64::deserialize(deserializer)?;
        Self::new(value).map_err(de::Error::custom)
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WeekStart {
    #[default]
    Monday,
    Sunday,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SeasonStatus {
    Planning,
    Active,
    Completed,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Season {
    pub id: SeasonId,
    pub name: String,
    #[serde(default = "default_season_number")]
    pub number: u32,
    pub start_date: DateKey,
    pub end_date: DateKey,
    pub status: SeasonStatus,
    pub manifesto: Option<String>,
    pub manifesto_signer_name: Option<String>,
    pub manifesto_signed_at: Option<Timestamp>,
    pub wrapped_at: Option<Timestamp>,
    #[serde(default = "default_true")]
    pub keep_coach_memory: bool,
    pub created_at: Timestamp,
}

impl Validate for Season {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.name, "season.name")?;
        ensure(self.number >= 1, "season.number must be positive")?;
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GoalKind {
    Season,
    Support,
    Inbox,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Goal {
    pub id: GoalId,
    pub name: String,
    pub kind: GoalKind,
    pub color: String,
    pub icon: String,
    pub archived: bool,
    pub completed_at: Option<Timestamp>,
    #[serde(default)]
    pub order: u32,
    pub created_at: Timestamp,
}

impl Validate for Goal {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.name, "goal.name")?;
        ensure_non_empty(&self.color, "goal.color")?;
        ensure_non_empty(&self.icon, "goal.icon")?;
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Milestone {
    pub id: MilestoneId,
    pub goal_id: GoalId,
    pub title: String,
    pub due_date: Option<DateKey>,
    pub completed_at: Option<Timestamp>,
    pub order: u32,
    pub created_at: Timestamp,
}

impl Validate for Milestone {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.title, "milestone.title")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: TaskId,
    pub title: String,
    pub notes: String,
    pub goal_id: Option<GoalId>,
    pub milestone_id: Option<MilestoneId>,
    pub estimated_minutes: Option<u32>,
    pub deadline: Option<DateKey>,
    pub planned_for: Option<DateKey>,
    pub planned_order: Option<u32>,
    pub is_habit: bool,
    pub recurrence: Option<String>,
    pub completed_at: Option<Timestamp>,
    #[serde(default)]
    pub completion_dates: Vec<DateKey>,
    #[serde(default)]
    pub order: u32,
    pub created_at: Timestamp,
}

impl Validate for Task {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.title, "task.title")?;
        if let Some(minutes) = self.estimated_minutes {
            ensure(minutes > 0, "task.estimatedMinutes must be positive")?;
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Subtask {
    pub id: SubtaskId,
    pub task_id: TaskId,
    pub title: String,
    pub completed_at: Option<Timestamp>,
    pub block_id: Option<BlockId>,
    pub order: u32,
}

impl Validate for Subtask {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.title, "subtask.title")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SeasonPlanStep {
    Intro,
    Duration,
    SelectGoals,
    Ramble,
    Followups,
    Review,
    Manifesto,
    Done,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeasonPlanFollowup {
    pub question: String,
    pub answer: String,
}

impl Validate for SeasonPlanFollowup {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.question, "seasonPlanFollowup.question")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SeasonPlanDraftGoalKind {
    Season,
    Support,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeasonPlanDraftGoal {
    pub key: String,
    pub name: String,
    pub kind: SeasonPlanDraftGoalKind,
    pub color: String,
    pub icon: String,
}

impl Validate for SeasonPlanDraftGoal {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.key, "seasonPlanDraftGoal.key")?;
        ensure_non_empty(&self.name, "seasonPlanDraftGoal.name")?;
        ensure_non_empty(&self.color, "seasonPlanDraftGoal.color")?;
        ensure_non_empty(&self.icon, "seasonPlanDraftGoal.icon")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeasonPlan {
    pub id: SeasonPlanId,
    pub step: SeasonPlanStep,
    pub duration_weeks: u32,
    pub start_date: DateKey,
    pub selected_goal_ids: Vec<GoalId>,
    pub draft_goals: Vec<SeasonPlanDraftGoal>,
    pub ramble_text: String,
    pub followups: Vec<SeasonPlanFollowup>,
    pub manifesto_text: String,
    pub signer_name: String,
    pub keep_coach_memory: bool,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Validate for SeasonPlan {
    fn validate(&self) -> Result<()> {
        ensure_range(self.duration_weeks, 1, 52, "seasonPlan.durationWeeks")?;
        for goal in &self.draft_goals {
            goal.validate()?;
        }
        for followup in &self.followups {
            followup.validate()?;
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BlockType {
    Task,
    Event,
    Protected,
    Habit,
    Ritual,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Ritual {
    DailySync,
    WeeklySync,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EnergyRating {
    Energizing,
    Draining,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BlockSource {
    #[default]
    Local,
    SystemCalendar,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Block {
    pub id: BlockId,
    pub title: String,
    pub notes: String,
    #[serde(rename = "type")]
    pub block_type: BlockType,
    pub start_time: Timestamp,
    pub end_time: Timestamp,
    pub goal_id: Option<GoalId>,
    pub task_id: Option<TaskId>,
    pub is_completed: bool,
    pub is_all_day: bool,
    pub ritual: Option<Ritual>,
    pub recurrence: Option<String>,
    #[serde(default)]
    pub recurrence_exceptions: Vec<DateKey>,
    #[serde(default)]
    pub excluded_from_focus_score: bool,
    pub energy_rating: Option<EnergyRating>,
    pub reflection: Option<String>,
    #[serde(default)]
    pub source: BlockSource,
    pub external_id: Option<String>,
}

impl Validate for Block {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.title, "block.title")
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProtectedTimeScope {
    #[default]
    FullWeek,
    RemainingWeek,
    Today,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CalendarView {
    Day,
    ThreeDays,
    Week,
    Month,
}

impl Default for CalendarView {
    fn default() -> Self {
        Self::Week
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum TimeFormat {
    #[serde(rename = "24h")]
    TwentyFourHour,
    #[serde(rename = "12h")]
    TwelveHour,
}

impl Default for TimeFormat {
    fn default() -> Self {
        Self::TwentyFourHour
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarSettings {
    pub id: String,
    #[serde(default)]
    pub view: CalendarView,
    #[serde(default = "default_hour_height")]
    pub hour_height: u32,
    #[serde(default)]
    pub time_format: TimeFormat,
    #[serde(default = "default_wake_up_minutes")]
    pub sleep_wake_up_minutes: u32,
    #[serde(default = "default_wind_down_minutes")]
    pub sleep_wind_down_minutes: u32,
    #[serde(default = "default_true")]
    pub protected_time_visible: bool,
    #[serde(default = "default_true")]
    pub protected_time_moves_blocks: bool,
    #[serde(default)]
    pub protected_time_scope: ProtectedTimeScope,
    #[serde(default = "default_true")]
    pub show_scheduled_tasks: bool,
    #[serde(default = "default_true")]
    pub show_tasks_finished_today: bool,
    #[serde(default)]
    pub show_all_finished_tasks: bool,
    #[serde(default = "default_true")]
    pub show_reality_lane: bool,
}

impl Default for CalendarSettings {
    fn default() -> Self {
        Self {
            id: "calendar".to_string(),
            view: CalendarView::Week,
            hour_height: 72,
            time_format: TimeFormat::TwentyFourHour,
            sleep_wake_up_minutes: 420,
            sleep_wind_down_minutes: 1380,
            protected_time_visible: true,
            protected_time_moves_blocks: true,
            protected_time_scope: ProtectedTimeScope::FullWeek,
            show_scheduled_tasks: true,
            show_tasks_finished_today: true,
            show_all_finished_tasks: false,
            show_reality_lane: true,
        }
    }
}

impl Validate for CalendarSettings {
    fn validate(&self) -> Result<()> {
        ensure(self.id == "calendar", "calendarSettings.id must be \"calendar\"")?;
        ensure(self.hour_height > 0, "calendarSettings.hourHeight must be positive")?;
        ensure_range(self.sleep_wake_up_minutes, 0, 1440, "calendarSettings.sleepWakeUpMinutes")?;
        ensure_range(self.sleep_wind_down_minutes, 0, 1440, "calendarSettings.sleepWindDownMinutes")?;
        Ok(())
    }
}

pub fn default_calendar_settings() -> CalendarSettings {
    CalendarSettings::default()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FocusSessionStatus {
    Active,
    Paused,
    Ended,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pomodoro {
    pub work_minutes: u32,
    pub break_minutes: u32,
}

impl Validate for Pomodoro {
    fn validate(&self) -> Result<()> {
        ensure_range(self.work_minutes, 1, 240, "pomodoro.workMinutes")?;
        ensure_range(self.break_minutes, 1, 120, "pomodoro.breakMinutes")?;
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PomodoroPreference {
    pub enabled: bool,
    pub work_minutes: u32,
    pub break_minutes: u32,
}

impl Default for PomodoroPreference {
    fn default() -> Self {
        Self {
            enabled: false,
            work_minutes: 25,
            break_minutes: 5,
        }
    }
}

impl Validate for PomodoroPreference {
    fn validate(&self) -> Result<()> {
        ensure_range(self.work_minutes, 1, 240, "pomodoro.workMinutes")?;
        ensure_range(self.break_minutes, 1, 120, "pomodoro.breakMinutes")?;
        Ok(())
    }
}

pub fn default_pomodoro_preference() -> PomodoroPreference {
    PomodoroPreference::default()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FocusAssessmentRating {
    Up,
    Down,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusAssessment {
    pub rating: FocusAssessmentRating,
    pub feedback: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FocusPauseReason {
    Manual,
    Break,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusPause {
    pub paused_at: Timestamp,
    pub resumed_at: Option<Timestamp>,
    pub reason: FocusPauseReason,
    pub break_ends_at: Option<Timestamp>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusSession {
    pub id: FocusSessionId,
    pub block_id: Option<BlockId>,
    pub task_id: Option<TaskId>,
    pub status: FocusSessionStatus,
    pub started_at: Timestamp,
    pub planned_duration_ms: Option<u64>,
    pub pauses: Vec<FocusPause>,
    pub ended_at: Option<Timestamp>,
    pub actual_focus_duration_ms: Option<u64>,
    pub pomodoro: Option<Pomodoro>,
    #[serde(default)]
    pub duration_offset_ms: i64,
    pub focus_quality: Option<u8>,
    pub label: Option<String>,
    pub assessment: Option<FocusAssessment>,
    pub energy_rating: Option<EnergyRating>,
    pub reflection: Option<String>,
    pub task_finished: Option<bool>,
    pub summary_dismissed_at: Option<Timestamp>,
    #[serde(default)]
    pub block_end_dismissed: bool,
    pub occurrence_date: Option<DateKey>,
}

impl Validate for FocusSession {
    fn validate(&self) -> Result<()> {
        if let Some(planned) = self.planned_duration_ms {
            ensure(planned > 0, "focusSession.plannedDurationMs must be positive")?;
        }
        if let Some(quality) = self.focus_quality {
            ensure_range(quality as u32, 0, 100, "focusSession.focusQuality")?;
        }
        if let Some(pomodoro) = &self.pomodoro {
            pomodoro.validate()?;
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChimeStyle {
    Off,
    #[serde(rename = "chime")]
    Chime,
    Bowl,
    Wood,
    Kalimba,
    Glass,
    Digital,
}

impl Default for ChimeStyle {
    fn default() -> Self {
        Self::Chime
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusSettings {
    pub id: String,
    #[serde(default)]
    pub pomodoro: PomodoroPreference,
    #[serde(default = "default_true")]
    pub update_block_times: bool,
    #[serde(default = "default_true")]
    pub auto_show_widget: bool,
    #[serde(default = "default_true")]
    pub widget_mini: bool,
    #[serde(default)]
    pub chime_style: ChimeStyle,
}

impl Default for FocusSettings {
    fn default() -> Self {
        Self {
            id: "focus".to_string(),
            pomodoro: PomodoroPreference::default(),
            update_block_times: true,
            auto_show_widget: true,
            widget_mini: true,
            chime_style: ChimeStyle::Chime,
        }
    }
}

impl Validate for FocusSettings {
    fn validate(&self) -> Result<()> {
        ensure(self.id == "focus", "focusSettings.id must be \"focus\"")?;
        self.pomodoro.validate()
    }
}

pub fn default_focus_settings() -> FocusSettings {
    FocusSettings::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DismissedKeys {
    pub day: DateKey,
    pub keys: Vec<String>,
}

impl Default for DismissedKeys {
    fn default() -> Self {
        Self {
            day: DateKey::new("1970-01-01").expect("static date key"),
            keys: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderSettings {
    pub id: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_lead_seconds")]
    pub lead_seconds: u32,
    #[serde(default)]
    pub dismissed: DismissedKeys,
}

impl Default for ReminderSettings {
    fn default() -> Self {
        Self {
            id: "reminders".to_string(),
            enabled: true,
            lead_seconds: 120,
            dismissed: DismissedKeys::default(),
        }
    }
}

impl Validate for ReminderSettings {
    fn validate(&self) -> Result<()> {
        ensure(self.id == "reminders", "reminderSettings.id must be \"reminders\"")?;
        ensure_range(self.lead_seconds, 0, 3600, "reminderSettings.leadSeconds")
    }
}

pub fn default_reminder_settings() -> ReminderSettings {
    ReminderSettings::default()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum MusicStationId {
    Lofi,
    Electronic,
    Synthwave,
    Cinematic,
    Ambient,
    Office,
    DeepFocus,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicSettings {
    pub id: String,
    #[serde(default = "default_volume")]
    pub volume: u32,
    #[serde(default)]
    pub station: Option<MusicStationId>,
    #[serde(default)]
    pub track: Option<String>,
    #[serde(default)]
    pub playing: bool,
}

impl Default for MusicSettings {
    fn default() -> Self {
        Self {
            id: "music".to_string(),
            volume: 30,
            station: None,
            track: None,
            playing: false,
        }
    }
}

impl Validate for MusicSettings {
    fn validate(&self) -> Result<()> {
        ensure(self.id == "music", "musicSettings.id must be \"music\"")?;
        ensure_range(self.volume, 0, 100, "musicSettings.volume")
    }
}

pub fn default_music_settings() -> MusicSettings {
    MusicSettings::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PrivacyBlocklist {
    pub blocked_identifiers: Vec<String>,
    pub url_patterns: Vec<String>,
    pub use_defaults: bool,
}

impl Default for PrivacyBlocklist {
    fn default() -> Self {
        Self {
            blocked_identifiers: Vec::new(),
            url_patterns: Vec::new(),
            use_defaults: true,
        }
    }
}

impl Validate for PrivacyBlocklist {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

pub fn default_privacy_blocklist() -> PrivacyBlocklist {
    PrivacyBlocklist::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TrackingSettings {
    pub privacy_blocklist: PrivacyBlocklist,
    pub did_seed_default_blocked_apps: bool,
    pub did_prompt_screen_recording: bool,
    pub intro_seen: bool,
    pub tracking_since_ms: Option<u64>,
}

impl Default for TrackingSettings {
    fn default() -> Self {
        Self {
            privacy_blocklist: PrivacyBlocklist::default(),
            did_seed_default_blocked_apps: false,
            did_prompt_screen_recording: false,
            intro_seen: false,
            tracking_since_ms: None,
        }
    }
}

impl Validate for TrackingSettings {
    fn validate(&self) -> Result<()> {
        self.privacy_blocklist.validate()
    }
}

pub fn default_tracking_settings() -> TrackingSettings {
    TrackingSettings::default()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SummaryOwner {
    Main,
    Widget,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSettings {
    pub id: String,
    #[serde(default)]
    pub notification_permission_primed: bool,
    #[serde(default)]
    pub budget_heads_up: DismissedKeys,
    #[serde(default)]
    pub summary_owner: Option<SummaryOwner>,
    #[serde(default)]
    pub summary_migration_done: bool,
    #[serde(default)]
    pub tracking: TrackingSettings,
}

impl Default for DesktopSettings {
    fn default() -> Self {
        Self {
            id: "desktop".to_string(),
            notification_permission_primed: false,
            budget_heads_up: DismissedKeys::default(),
            summary_owner: None,
            summary_migration_done: false,
            tracking: TrackingSettings::default(),
        }
    }
}

impl Validate for DesktopSettings {
    fn validate(&self) -> Result<()> {
        ensure(self.id == "desktop", "desktopSettings.id must be \"desktop\"")?;
        self.tracking.validate()
    }
}

pub fn default_desktop_settings() -> DesktopSettings {
    DesktopSettings::default()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NoticeType {
    MeetingReport,
    WritingReport,
    WeeklyReport,
    SeasonReport,
    CoachReminder,
    Budget,
    System,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notice {
    pub id: NoticeId,
    #[serde(rename = "type")]
    pub notice_type: NoticeType,
    pub title: String,
    pub body: String,
    pub route: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report_id: Option<String>,
    pub created_at: Timestamp,
    pub read_at: Option<Timestamp>,
}

impl Validate for Notice {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.title, "notice.title")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum JournalEntryKind {
    Note,
    Reflection,
    UnlockReason,
    Imported,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JournalEntrySource {
    Local,
    DayOne,
    AppleJournal,
    Notion,
    Obsidian,
    Evernote,
    GoogleKeep,
    Daylio,
    Bear,
    AppleNotes,
    Markdown,
    Json,
    Html,
    Csv,
}

impl Default for JournalEntrySource {
    fn default() -> Self {
        Self::Local
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum JournalEntryFormat {
    #[default]
    Plain,
    Markdown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum JournalAttachmentKind {
    Photo,
    Voice,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalAttachment {
    pub id: String,
    pub kind: JournalAttachmentKind,
    pub data_url: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub mime_type: String,
    pub duration_ms: Option<u64>,
    pub transcript: Option<String>,
    pub created_at: Timestamp,
}

impl Validate for JournalAttachment {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.id, "journalAttachment.id")?;
        ensure_non_empty(&self.data_url, "journalAttachment.dataUrl")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalEntry {
    pub id: JournalEntryId,
    pub body: String,
    pub date: DateKey,
    pub kind: JournalEntryKind,
    pub created_at: Timestamp,
    pub updated_at: Option<Timestamp>,
    pub title: Option<String>,
    #[serde(default)]
    pub format: JournalEntryFormat,
    #[serde(default)]
    pub show_on_calendar: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub attachments: Vec<JournalAttachment>,
    #[serde(default)]
    pub source: JournalEntrySource,
    pub external_id: Option<String>,
}

impl Validate for JournalEntry {
    fn validate(&self) -> Result<()> {
        for attachment in &self.attachments {
            attachment.validate()?;
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CoachThreadKind {
    Chat,
    DailySync,
    WeeklySync,
    Loop,
    Kickoff,
}

impl Default for CoachThreadKind {
    fn default() -> Self {
        Self::Chat
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachThread {
    pub id: CoachThreadId,
    pub title: String,
    #[serde(default)]
    pub kind: CoachThreadKind,
    pub loop_id: Option<LoopId>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Validate for CoachThread {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.title, "coachThread.title")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CoachProposalKind {
    CreateBlock,
    MoveBlock,
    CompleteTask,
    CreateTask,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CoachProposalStatus {
    #[default]
    Pending,
    Kept,
    Skipped,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachProposal {
    pub id: String,
    pub kind: CoachProposalKind,
    pub title: String,
    #[serde(default)]
    pub detail: String,
    #[serde(default)]
    pub status: CoachProposalStatus,
    #[serde(default)]
    pub payload: serde_json::Map<String, serde_json::Value>,
}

impl Validate for CoachProposal {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.id, "coachProposal.id")?;
        ensure_non_empty(&self.title, "coachProposal.title")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CoachMessageRole {
    User,
    Coach,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CoachMessageSource {
    #[default]
    Local,
    Llm,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachMessage {
    pub id: CoachMessageId,
    pub thread_id: CoachThreadId,
    pub role: CoachMessageRole,
    pub body: String,
    pub created_at: Timestamp,
    #[serde(default)]
    pub suggestions: Vec<String>,
    pub proposal: Option<CoachProposal>,
    #[serde(default)]
    pub attachments: Vec<JournalAttachment>,
    #[serde(default)]
    pub source: CoachMessageSource,
}

impl Validate for CoachMessage {
    fn validate(&self) -> Result<()> {
        if let Some(proposal) = &self.proposal {
            proposal.validate()?;
        }
        for attachment in &self.attachments {
            attachment.validate()?;
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CoachMemoryKind {
    #[default]
    Fact,
    Preference,
    Correction,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CoachMemorySource {
    Answer,
    Chat,
    #[default]
    Manual,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachMemoryEntry {
    pub id: CoachMemoryId,
    pub question_key: Option<String>,
    pub text: String,
    #[serde(default)]
    pub kind: CoachMemoryKind,
    #[serde(default)]
    pub source: CoachMemorySource,
    pub created_at: Timestamp,
    pub updated_at: Option<Timestamp>,
}

impl Validate for CoachMemoryEntry {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.text, "coachMemoryEntry.text")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CoachSyncKind {
    Daily,
    Weekly,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachSync {
    pub id: String,
    pub kind: CoachSyncKind,
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_time_0800")]
    pub time: String,
    #[serde(default = "default_weekdays")]
    pub weekdays: Vec<u8>,
    #[serde(default)]
    pub instructions: String,
    #[serde(default)]
    pub built_in: bool,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Validate for CoachSync {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.id, "coachSync.id")?;
        ensure_non_empty(&self.name, "coachSync.name")?;
        ensure_hh_mm(&self.time, "coachSync.time")?;
        ensure_weekdays(&self.weekdays, "coachSync.weekdays")?;
        Ok(())
    }
}

pub(crate) fn ensure_weekdays(weekdays: &[u8], field: &str) -> Result<()> {
    ensure(
        weekdays.iter().all(|day| *day <= 6),
        format!("{field} must be weekday numbers 0 through 6"),
    )
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncAnswer {
    pub question: String,
    pub answer: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncSessionStatus {
    #[default]
    InProgress,
    Completed,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSession {
    pub id: SyncSessionId,
    pub kind: CoachSyncKind,
    pub sync_id: Option<String>,
    pub date: DateKey,
    pub thread_id: Option<CoachThreadId>,
    #[serde(default)]
    pub status: SyncSessionStatus,
    #[serde(default)]
    pub answers: Vec<SyncAnswer>,
    pub summary: Option<String>,
    pub started_at: Timestamp,
    pub completed_at: Option<Timestamp>,
}

impl Validate for SyncSession {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReportKind {
    Meeting,
    Writing,
    Weekly,
    Season,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReportSource {
    #[default]
    Paste,
    Fathom,
    Grain,
    Granola,
    Zoom,
    Gmail,
    Slack,
    Coach,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportActionItem {
    pub id: String,
    pub text: String,
    pub task_id: Option<TaskId>,
}

impl Validate for ReportActionItem {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.id, "reportActionItem.id")?;
        ensure_non_empty(&self.text, "reportActionItem.text")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportTargetGrade {
    pub target_id: CoachTargetId,
    pub label: String,
    pub score: u8,
    #[serde(default)]
    pub note: String,
}

impl Validate for ReportTargetGrade {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.label, "reportTargetGrade.label")?;
        ensure_range(self.score as u32, 1, 5, "reportTargetGrade.score")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachReport {
    pub id: ReportId,
    pub kind: ReportKind,
    pub title: String,
    pub occurred_at: Timestamp,
    #[serde(default)]
    pub source: ReportSource,
    #[serde(default)]
    pub source_label: String,
    #[serde(default)]
    pub raw_text: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub went_well: Vec<String>,
    #[serde(default)]
    pub not_well: Vec<String>,
    #[serde(default)]
    pub recommendations: Vec<String>,
    #[serde(default)]
    pub action_items: Vec<ReportActionItem>,
    #[serde(default)]
    pub target_grades: Vec<ReportTargetGrade>,
    #[serde(default)]
    pub why: Vec<String>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Validate for CoachReport {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.title, "coachReport.title")?;
        for item in &self.action_items {
            item.validate()?;
        }
        for grade in &self.target_grades {
            grade.validate()?;
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CoachTargetSource {
    MeetingReport,
    WritingReport,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachTargetGrade {
    pub report_id: ReportId,
    pub score: u8,
    #[serde(default)]
    pub note: String,
    pub graded_at: Timestamp,
}

impl Validate for CoachTargetGrade {
    fn validate(&self) -> Result<()> {
        ensure_range(self.score as u32, 1, 5, "coachTargetGrade.score")
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CoachTargetStatus {
    #[default]
    Active,
    Ended,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachTarget {
    pub id: CoachTargetId,
    pub label: String,
    #[serde(default)]
    pub detail: String,
    pub source: CoachTargetSource,
    #[serde(default)]
    pub status: CoachTargetStatus,
    pub started_at: Timestamp,
    pub ended_at: Option<Timestamp>,
    #[serde(default)]
    pub grades: Vec<CoachTargetGrade>,
}

impl Validate for CoachTarget {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.label, "coachTarget.label")?;
        for grade in &self.grades {
            grade.validate()?;
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CompassActionType {
    ScheduleTask,
    AddTask,
    EditBlock,
    RefineGoal,
    CaptureReflection,
    Other,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CompassRecommendationStatus {
    #[default]
    Pending,
    Applied,
    Dismissed,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompassRecommendation {
    pub id: CompassRecommendationId,
    pub action_type: CompassActionType,
    pub title: String,
    #[serde(default)]
    pub detail: String,
    #[serde(default)]
    pub status: CompassRecommendationStatus,
    #[serde(default)]
    pub payload: serde_json::Map<String, serde_json::Value>,
    pub response: Option<String>,
    pub settled_at: Option<Timestamp>,
}

impl Validate for CompassRecommendation {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.title, "compassRecommendation.title")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompassAnswer {
    pub question: String,
    pub answer: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CompassGoalStatus {
    OnTrack,
    NeedsAttention,
    OffTrack,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompassGoalLine {
    pub goal_id: GoalId,
    pub goal_name: String,
    pub color: String,
    pub status: CompassGoalStatus,
    pub progress: u8,
    pub text: String,
}

impl Validate for CompassGoalLine {
    fn validate(&self) -> Result<()> {
        ensure_range(self.progress as u32, 0, 100, "compassGoalLine.progress")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompassAssessment {
    pub id: CompassAssessmentId,
    pub date: DateKey,
    pub week: DateKey,
    pub season_id: Option<SeasonId>,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub answers: Vec<CompassAnswer>,
    #[serde(default)]
    pub goal_lines: Vec<CompassGoalLine>,
    #[serde(default)]
    pub recommendations: Vec<CompassRecommendation>,
    pub created_at: Timestamp,
}

impl Validate for CompassAssessment {
    fn validate(&self) -> Result<()> {
        for line in &self.goal_lines {
            line.validate()?;
        }
        for recommendation in &self.recommendations {
            recommendation.validate()?;
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CoachKickoffStatus {
    #[default]
    NotStarted,
    InProgress,
    Later,
    Completed,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoachKickoff {
    pub id: String,
    #[serde(default)]
    pub status: CoachKickoffStatus,
    #[serde(default)]
    pub step: u32,
    #[serde(default)]
    pub answers: BTreeMap<String, String>,
    #[serde(default)]
    pub thread_id: Option<CoachThreadId>,
    #[serde(default)]
    pub kickoff_block_id: Option<BlockId>,
    #[serde(default)]
    pub started_at: Option<Timestamp>,
    #[serde(default)]
    pub completed_at: Option<Timestamp>,
}

impl Default for CoachKickoff {
    fn default() -> Self {
        Self {
            id: "kickoff".to_string(),
            status: CoachKickoffStatus::NotStarted,
            step: 0,
            answers: BTreeMap::new(),
            thread_id: None,
            kickoff_block_id: None,
            started_at: None,
            completed_at: None,
        }
    }
}

impl Validate for CoachKickoff {
    fn validate(&self) -> Result<()> {
        ensure(self.id == "kickoff", "coachKickoff.id must be \"kickoff\"")
    }
}

pub fn default_coach_kickoff() -> CoachKickoff {
    CoachKickoff::default()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LoopSchedule {
    Once,
    Daily,
    Weekly,
}

impl Default for LoopSchedule {
    fn default() -> Self {
        Self::Daily
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Loop {
    pub id: LoopId,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub template_id: Option<String>,
    #[serde(default)]
    pub schedule: LoopSchedule,
    #[serde(default = "default_time_0900")]
    pub time: String,
    #[serde(default = "default_weekdays")]
    pub weekdays: Vec<u8>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub instructions: String,
    pub last_run_at: Option<Timestamp>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Validate for Loop {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.name, "loop.name")?;
        ensure_hh_mm(&self.time, "loop.time")?;
        ensure_weekdays(&self.weekdays, "loop.weekdays")
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LoopRunStatus {
    Running,
    Ok,
    SkippedEmpty,
    SkippedApp,
    Failed,
    Capped,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoopRun {
    pub id: LoopRunId,
    pub loop_id: LoopId,
    pub status: LoopRunStatus,
    pub started_at: Timestamp,
    pub ended_at: Option<Timestamp>,
    #[serde(default)]
    pub summary: String,
    pub thread_id: Option<CoachThreadId>,
}

impl Validate for LoopRun {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExtensionId {
    DistractionBlocking,
    AttentionBudget,
    TopThing,
    Pomodoro,
    RealityTracking,
    MeetingsCoach,
    WritingCoach,
    Stack,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ExtensionToggles {
    pub distraction_blocking: bool,
    pub attention_budget: bool,
    pub top_thing: bool,
    pub pomodoro: bool,
    pub reality_tracking: bool,
    pub meetings_coach: bool,
    pub writing_coach: bool,
    pub stack: bool,
}

impl Default for ExtensionToggles {
    fn default() -> Self {
        Self {
            distraction_blocking: false,
            attention_budget: false,
            top_thing: false,
            pomodoro: false,
            reality_tracking: false,
            meetings_coach: false,
            writing_coach: false,
            stack: true,
        }
    }
}

impl Validate for ExtensionToggles {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

pub fn default_extension_toggles() -> ExtensionToggles {
    ExtensionToggles::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SystemCalendarState {
    pub last_imported_at: Option<Timestamp>,
    pub last_file_name: Option<String>,
    pub event_count: u32,
}

impl Default for SystemCalendarState {
    fn default() -> Self {
        Self {
            last_imported_at: None,
            last_file_name: None,
            event_count: 0,
        }
    }
}

impl Validate for SystemCalendarState {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolkitSettings {
    pub id: String,
    #[serde(default)]
    pub extensions: ExtensionToggles,
    #[serde(default)]
    pub system_calendar: SystemCalendarState,
}

impl Default for ToolkitSettings {
    fn default() -> Self {
        Self {
            id: "toolkit".to_string(),
            extensions: ExtensionToggles::default(),
            system_calendar: SystemCalendarState::default(),
        }
    }
}

impl Validate for ToolkitSettings {
    fn validate(&self) -> Result<()> {
        ensure(self.id == "toolkit", "toolkitSettings.id must be \"toolkit\"")?;
        self.extensions.validate()?;
        self.system_calendar.validate()
    }
}

pub fn default_toolkit_settings() -> ToolkitSettings {
    ToolkitSettings::default()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum CoachProviderMode {
    #[serde(rename = "local")]
    Local,
    #[serde(rename = "openai-compatible")]
    OpenAiCompatible,
}

impl Default for CoachProviderMode {
    fn default() -> Self {
        Self::Local
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct CoachProviderSettings {
    pub mode: CoachProviderMode,
    pub base_url: String,
    pub model: String,
    pub api_key: String,
}

impl Default for CoachProviderSettings {
    fn default() -> Self {
        Self {
            mode: CoachProviderMode::Local,
            base_url: String::new(),
            model: String::new(),
            api_key: String::new(),
        }
    }
}

impl Validate for CoachProviderSettings {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

pub fn default_coach_provider_settings() -> CoachProviderSettings {
    CoachProviderSettings::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct CoachSettings {
    pub language: String,
    pub provider: CoachProviderSettings,
}

impl Default for CoachSettings {
    fn default() -> Self {
        Self {
            language: "auto".to_string(),
            provider: CoachProviderSettings::default(),
        }
    }
}

impl Validate for CoachSettings {
    fn validate(&self) -> Result<()> {
        self.provider.validate()
    }
}

pub fn default_coach_settings() -> CoachSettings {
    CoachSettings::default()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum TranscriptionProviderMode {
    #[serde(rename = "local")]
    Local,
    #[serde(rename = "openai-compatible")]
    OpenAiCompatible,
}

impl Default for TranscriptionProviderMode {
    fn default() -> Self {
        Self::Local
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TranscriptionProviderSettings {
    pub mode: TranscriptionProviderMode,
    pub base_url: String,
    pub model: String,
    pub api_key: String,
}

impl Default for TranscriptionProviderSettings {
    fn default() -> Self {
        Self {
            mode: TranscriptionProviderMode::Local,
            base_url: String::new(),
            model: String::new(),
            api_key: String::new(),
        }
    }
}

impl Validate for TranscriptionProviderSettings {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

pub fn default_transcription_provider_settings() -> TranscriptionProviderSettings {
    TranscriptionProviderSettings::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct JournalSettings {
    pub transcription: TranscriptionProviderSettings,
}

impl Default for JournalSettings {
    fn default() -> Self {
        Self {
            transcription: TranscriptionProviderSettings::default(),
        }
    }
}

impl Validate for JournalSettings {
    fn validate(&self) -> Result<()> {
        self.transcription.validate()
    }
}

pub fn default_journal_settings() -> JournalSettings {
    JournalSettings::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ProfileSettings {
    pub display_name: String,
    pub email: String,
}

impl Default for ProfileSettings {
    fn default() -> Self {
        Self {
            display_name: "Friend".to_string(),
            email: String::new(),
        }
    }
}

impl Validate for ProfileSettings {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

pub fn default_profile_settings() -> ProfileSettings {
    ProfileSettings::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TimeSettings {
    pub timezone: String,
    pub week_starts_on: WeekStart,
    pub treat_all_imports_as_events: bool,
    pub auto_assign_goals: bool,
}

impl Default for TimeSettings {
    fn default() -> Self {
        Self {
            timezone: "local".to_string(),
            week_starts_on: WeekStart::Monday,
            treat_all_imports_as_events: false,
            auto_assign_goals: true,
        }
    }
}

impl Validate for TimeSettings {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

pub fn default_time_settings() -> TimeSettings {
    TimeSettings::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct DesktopAppSettings {
    pub open_at_login: bool,
    pub shortcuts: BTreeMap<String, String>,
}

impl Default for DesktopAppSettings {
    fn default() -> Self {
        Self {
            open_at_login: false,
            shortcuts: BTreeMap::new(),
        }
    }
}

impl Validate for DesktopAppSettings {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

pub fn default_desktop_app_settings() -> DesktopAppSettings {
    DesktopAppSettings::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PrivacySettings {
    pub product_analytics: bool,
    pub usage_data_and_ads: bool,
}

impl Default for PrivacySettings {
    fn default() -> Self {
        Self {
            product_analytics: false,
            usage_data_and_ads: false,
        }
    }
}

impl Validate for PrivacySettings {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

pub fn default_privacy_settings() -> PrivacySettings {
    PrivacySettings::default()
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SampleDataChoice {
    #[default]
    Pending,
    Sample,
    Fresh,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct OnboardingState {
    pub completed_at: Option<Timestamp>,
    pub sample_data_choice: SampleDataChoice,
    pub walkthrough_completed_at: Option<Timestamp>,
    pub walkthrough_step: u32,
    pub welcome_seen_at: Option<Timestamp>,
}

impl Default for OnboardingState {
    fn default() -> Self {
        Self {
            completed_at: None,
            sample_data_choice: SampleDataChoice::Pending,
            walkthrough_completed_at: None,
            walkthrough_step: 0,
            welcome_seen_at: None,
        }
    }
}

impl Validate for OnboardingState {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

pub fn default_onboarding_state() -> OnboardingState {
    OnboardingState::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastTaskImport {
    pub source: String,
    pub count: u32,
    pub at: Timestamp,
}

impl Validate for LastTaskImport {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub id: String,
    #[serde(default)]
    pub profile: ProfileSettings,
    #[serde(default)]
    pub time: TimeSettings,
    #[serde(default = "default_true")]
    pub sidebar_tasks_shortcut: bool,
    #[serde(default)]
    pub coach: CoachSettings,
    #[serde(default)]
    pub journal: JournalSettings,
    #[serde(default)]
    pub desktop: DesktopAppSettings,
    #[serde(default)]
    pub privacy: PrivacySettings,
    #[serde(default)]
    pub onboarding: OnboardingState,
    #[serde(default)]
    pub last_task_import: Option<LastTaskImport>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            id: "app".to_string(),
            profile: ProfileSettings::default(),
            time: TimeSettings::default(),
            sidebar_tasks_shortcut: true,
            coach: CoachSettings::default(),
            journal: JournalSettings::default(),
            desktop: DesktopAppSettings::default(),
            privacy: PrivacySettings::default(),
            onboarding: OnboardingState::default(),
            last_task_import: None,
        }
    }
}

impl Validate for AppSettings {
    fn validate(&self) -> Result<()> {
        ensure(self.id == "app", "appSettings.id must be \"app\"")?;
        self.profile.validate()?;
        self.time.validate()?;
        self.coach.validate()?;
        self.journal.validate()?;
        self.desktop.validate()?;
        self.privacy.validate()?;
        self.onboarding.validate()?;
        if let Some(last) = &self.last_task_import {
            last.validate()?;
        }
        Ok(())
    }
}

pub fn default_app_settings() -> AppSettings {
    AppSettings::default()
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BlockingPresetMode {
    #[default]
    Block,
    Allow,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopAppRef {
    pub bundle_id: String,
    pub name: String,
    pub icon: Option<String>,
}

impl Validate for DesktopAppRef {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.bundle_id, "desktopAppRef.bundleId")?;
        ensure_non_empty(&self.name, "desktopAppRef.name")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BlockingLocksDuring {
    pub focus: bool,
    pub sleep: bool,
    pub protected_time: bool,
    pub top_thing: bool,
}

impl Default for BlockingLocksDuring {
    fn default() -> Self {
        Self {
            focus: false,
            sleep: false,
            protected_time: false,
            top_thing: false,
        }
    }
}

impl Validate for BlockingLocksDuring {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

pub fn default_blocking_locks_during() -> BlockingLocksDuring {
    BlockingLocksDuring::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockingPreset {
    pub id: BlockingPresetId,
    pub name: String,
    #[serde(default)]
    pub mode: BlockingPresetMode,
    #[serde(default)]
    pub websites: Vec<String>,
    #[serde(default)]
    pub desktop_apps: Vec<DesktopAppRef>,
    #[serde(default)]
    pub locks_during: BlockingLocksDuring,
    #[serde(default)]
    pub order: u32,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Validate for BlockingPreset {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.name, "blockingPreset.name")?;
        for website in &self.websites {
            ensure_non_empty(website, "blockingPreset.websites[]")?;
        }
        for app in &self.desktop_apps {
            app.validate()?;
        }
        self.locks_during.validate()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "u8", into = "u8")]
pub enum HoldSeconds {
    Ten = 10,
    Twenty = 20,
    Thirty = 30,
    Sixty = 60,
}

impl TryFrom<u8> for HoldSeconds {
    type Error = CoreError;

    fn try_from(value: u8) -> Result<Self> {
        match value {
            10 => Ok(Self::Ten),
            20 => Ok(Self::Twenty),
            30 => Ok(Self::Thirty),
            60 => Ok(Self::Sixty),
            other => Err(CoreError::validation(format!(
                "holdSeconds must be one of 10, 20, 30, 60; got {other}"
            ))),
        }
    }
}

impl From<HoldSeconds> for u8 {
    fn from(value: HoldSeconds) -> u8 {
        value as u8
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct WebsiteBlockingState {
    pub hosts_applied: bool,
    pub last_applied_at: Option<Timestamp>,
    pub extension_generated_at: Option<Timestamp>,
}

impl Default for WebsiteBlockingState {
    fn default() -> Self {
        Self {
            hosts_applied: false,
            last_applied_at: None,
            extension_generated_at: None,
        }
    }
}

impl Validate for WebsiteBlockingState {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockingSettings {
    pub id: String,
    #[serde(default)]
    pub hold_seconds: Option<HoldSeconds>,
    #[serde(default)]
    pub website_blocking: WebsiteBlockingState,
}

impl Default for BlockingSettings {
    fn default() -> Self {
        Self {
            id: "blocking".to_string(),
            hold_seconds: None,
            website_blocking: WebsiteBlockingState::default(),
        }
    }
}

impl Validate for BlockingSettings {
    fn validate(&self) -> Result<()> {
        ensure(self.id == "blocking", "blockingSettings.id must be \"blocking\"")?;
        self.website_blocking.validate()
    }
}

pub fn default_blocking_settings() -> BlockingSettings {
    BlockingSettings::default()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BlockingUnlockKind {
    Timed,
    Reason,
    Local,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockingUnlock {
    pub id: BlockingUnlockId,
    pub window_id: String,
    pub kind: BlockingUnlockKind,
    pub until: Option<Timestamp>,
    pub reason: Option<String>,
    pub created_at: Timestamp,
}

impl Validate for BlockingUnlock {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.window_id, "blockingUnlock.windowId")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum AttentionBudgetItem {
    DesktopApp {
        bundle_id: String,
        name: String,
        #[serde(default)]
        icon: Option<String>,
    },
    Website {
        url_pattern: String,
    },
}

impl Validate for AttentionBudgetItem {
    fn validate(&self) -> Result<()> {
        match self {
            AttentionBudgetItem::DesktopApp { bundle_id, name, .. } => {
                ensure_non_empty(bundle_id, "attentionBudgetItem.bundleId")?;
                ensure_non_empty(name, "attentionBudgetItem.name")
            }
            AttentionBudgetItem::Website { url_pattern } => {
                ensure_non_empty(url_pattern, "attentionBudgetItem.urlPattern")
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttentionBudgetLimit {
    pub id: AttentionBudgetLimitId,
    #[serde(default)]
    pub name: String,
    pub limit_minutes: u32,
    #[serde(default = "default_all_weekdays")]
    pub weekdays: Vec<u8>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub items: Vec<AttentionBudgetItem>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Validate for AttentionBudgetLimit {
    fn validate(&self) -> Result<()> {
        ensure_range(self.limit_minutes, 1, 1440, "attentionBudgetLimit.limitMinutes")?;
        ensure_weekdays(&self.weekdays, "attentionBudgetLimit.weekdays")?;
        for item in &self.items {
            item.validate()?;
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttentionBudgetSettings {
    pub id: String,
    #[serde(default)]
    pub limits: Vec<AttentionBudgetLimit>,
}

impl Default for AttentionBudgetSettings {
    fn default() -> Self {
        Self {
            id: "budget".to_string(),
            limits: Vec::new(),
        }
    }
}

impl Validate for AttentionBudgetSettings {
    fn validate(&self) -> Result<()> {
        ensure(self.id == "budget", "attentionBudgetSettings.id must be \"budget\"")?;
        for limit in &self.limits {
            limit.validate()?;
        }
        Ok(())
    }
}

pub fn default_attention_budget_settings() -> AttentionBudgetSettings {
    AttentionBudgetSettings::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttentionBudgetUnlock {
    pub reason: Option<String>,
    pub at: Timestamp,
}

impl Validate for AttentionBudgetUnlock {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttentionBudgetDay {
    pub id: DateKey,
    pub local_date: DateKey,
    #[serde(default)]
    pub used_ms: BTreeMap<String, NonNegativeNumber>,
    #[serde(default)]
    pub warned: Vec<String>,
    #[serde(default)]
    pub reached: Vec<String>,
    #[serde(default)]
    pub extended_seconds: BTreeMap<String, NonNegativeNumber>,
    #[serde(default)]
    pub unlocked_today: BTreeMap<String, AttentionBudgetUnlock>,
}

impl Validate for AttentionBudgetDay {
    fn validate(&self) -> Result<()> {
        for unlock in self.unlocked_today.values() {
            unlock.validate()?;
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TopThingDayState {
    #[default]
    Planned,
    Done,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopThingDay {
    pub id: DateKey,
    pub date: DateKey,
    #[serde(default)]
    pub state: TopThingDayState,
    pub task_id: TaskId,
    pub preset_id: Option<BlockingPresetId>,
    #[serde(default)]
    pub lock_off: bool,
    pub done_note: Option<String>,
    pub done_at: Option<Timestamp>,
    #[serde(default)]
    pub keep_task_open: bool,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Validate for TopThingDay {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopThingSettings {
    pub id: String,
    #[serde(default = "default_true")]
    pub done_note: bool,
    #[serde(default = "default_true")]
    pub keep_closed: bool,
    #[serde(default)]
    pub preset_id: Option<BlockingPresetId>,
}

impl Default for TopThingSettings {
    fn default() -> Self {
        Self {
            id: "topThing".to_string(),
            done_note: true,
            keep_closed: true,
            preset_id: None,
        }
    }
}

impl Validate for TopThingSettings {
    fn validate(&self) -> Result<()> {
        ensure(self.id == "topThing", "topThingSettings.id must be \"topThing\"")
    }
}

pub fn default_top_thing_settings() -> TopThingSettings {
    TopThingSettings::default()
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileBlockedApp {
    pub package_name: String,
    pub label: String,
}

impl Validate for MobileBlockedApp {
    fn validate(&self) -> Result<()> {
        ensure_non_empty(&self.package_name, "mobileBlockedApp.packageName")?;
        ensure_non_empty(&self.label, "mobileBlockedApp.label")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MobileBlockingSelection {
    pub apps: u32,
    pub categories: u32,
    pub web_domains: u32,
}

impl Default for MobileBlockingSelection {
    fn default() -> Self {
        Self {
            apps: 0,
            categories: 0,
            web_domains: 0,
        }
    }
}

impl Validate for MobileBlockingSelection {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MobileBlockingMode {
    #[default]
    Block,
    Allow,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MobileBlockingSettings {
    pub enabled: bool,
    pub mode: MobileBlockingMode,
    pub apps: Vec<MobileBlockedApp>,
    pub selection: MobileBlockingSelection,
    pub lock_during_focus: bool,
}

impl Default for MobileBlockingSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            mode: MobileBlockingMode::Block,
            apps: Vec::new(),
            selection: MobileBlockingSelection::default(),
            lock_during_focus: true,
        }
    }
}

impl Validate for MobileBlockingSettings {
    fn validate(&self) -> Result<()> {
        for app in &self.apps {
            app.validate()?;
        }
        self.selection.validate()
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MobileQuietHours {
    pub enabled: bool,
    pub start_minutes: u32,
    pub end_minutes: u32,
}

impl Default for MobileQuietHours {
    fn default() -> Self {
        Self {
            enabled: false,
            start_minutes: 1320,
            end_minutes: 420,
        }
    }
}

impl Validate for MobileQuietHours {
    fn validate(&self) -> Result<()> {
        ensure_range(self.start_minutes, 0, 1439, "mobileQuietHours.startMinutes")?;
        ensure_range(self.end_minutes, 0, 1439, "mobileQuietHours.endMinutes")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MobileNotificationSettings {
    pub enabled: bool,
    pub lead_seconds: u32,
    pub quiet_hours: MobileQuietHours,
    pub hide_details: bool,
    pub report_notifications: bool,
}

impl Default for MobileNotificationSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            lead_seconds: 120,
            quiet_hours: MobileQuietHours::default(),
            hide_details: true,
            report_notifications: false,
        }
    }
}

impl Validate for MobileNotificationSettings {
    fn validate(&self) -> Result<()> {
        ensure_range(self.lead_seconds, 0, 3600, "mobileNotificationSettings.leadSeconds")?;
        self.quiet_hours.validate()
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MobileWidgetSettings {
    pub enabled: bool,
}

impl Default for MobileWidgetSettings {
    fn default() -> Self {
        Self { enabled: true }
    }
}

impl Validate for MobileWidgetSettings {
    fn validate(&self) -> Result<()> {
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MobileSettings {
    pub id: String,
    #[serde(default)]
    pub blocking: MobileBlockingSettings,
    #[serde(default)]
    pub notifications: MobileNotificationSettings,
    #[serde(default)]
    pub widgets: MobileWidgetSettings,
}

impl Default for MobileSettings {
    fn default() -> Self {
        Self {
            id: "mobile".to_string(),
            blocking: MobileBlockingSettings::default(),
            notifications: MobileNotificationSettings::default(),
            widgets: MobileWidgetSettings::default(),
        }
    }
}

impl Validate for MobileSettings {
    fn validate(&self) -> Result<()> {
        ensure(self.id == "mobile", "mobileSettings.id must be \"mobile\"")?;
        self.blocking.validate()?;
        self.notifications.validate()?;
        self.widgets.validate()
    }
}

pub fn default_mobile_settings() -> MobileSettings {
    MobileSettings::default()
}

impl_entity_id!(Season);
impl_entity_id!(SeasonPlan);
impl_entity_id!(Goal);
impl_entity_id!(Milestone);
impl_entity_id!(Task);
impl_entity_id!(Subtask);
impl_entity_id!(Block);
impl_entity_id!(FocusSession);
impl_entity_id!(JournalEntry);
impl_entity_id!(CalendarSettings);
impl_entity_id!(FocusSettings);
impl_entity_id!(ReminderSettings);
impl_entity_id!(MusicSettings);
impl_entity_id!(DesktopSettings);
impl_entity_id!(Notice);
impl_entity_id!(CoachThread);
impl_entity_id!(CoachMessage);
impl_entity_id!(CoachMemoryEntry);
impl_entity_id!(CoachSync);
impl_entity_id!(SyncSession);
impl_entity_id!(CoachReport);
impl_entity_id!(CoachTarget);
impl_entity_id!(CompassAssessment);
impl_entity_id!(CoachKickoff);
impl_entity_id!(Loop);
impl_entity_id!(LoopRun);
impl_entity_id!(ToolkitSettings);
impl_entity_id!(AppSettings);
impl_entity_id!(BlockingPreset);
impl_entity_id!(BlockingSettings);
impl_entity_id!(BlockingUnlock);
impl_entity_id!(AttentionBudgetSettings);
impl_entity_id!(AttentionBudgetDay);
impl_entity_id!(TopThingSettings);
impl_entity_id!(TopThingDay);
impl_entity_id!(MobileSettings);

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tracking::TrackingCardKind;

    fn check<T>(value: T, expected: &str)
    where
        T: Serialize + for<'de> Deserialize<'de> + PartialEq + std::fmt::Debug,
    {
        let json = serde_json::to_string(&value).unwrap();
        assert_eq!(json, format!("\"{expected}\""));
        let parsed: T = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed, value);
    }

    #[test]
    fn enum_wire_names_match_typescript_schema() {
        check(WeekStart::Monday, "monday");
        check(WeekStart::Sunday, "sunday");
        check(SeasonStatus::Planning, "planning");
        check(SeasonStatus::Active, "active");
        check(SeasonStatus::Completed, "completed");
        check(GoalKind::Season, "season");
        check(GoalKind::Support, "support");
        check(GoalKind::Inbox, "inbox");
        check(SeasonPlanStep::Intro, "intro");
        check(SeasonPlanStep::Duration, "duration");
        check(SeasonPlanStep::SelectGoals, "select-goals");
        check(SeasonPlanStep::Ramble, "ramble");
        check(SeasonPlanStep::Followups, "followups");
        check(SeasonPlanStep::Review, "review");
        check(SeasonPlanStep::Manifesto, "manifesto");
        check(SeasonPlanStep::Done, "done");
        check(SeasonPlanDraftGoalKind::Season, "season");
        check(SeasonPlanDraftGoalKind::Support, "support");
        check(BlockType::Task, "task");
        check(BlockType::Event, "event");
        check(BlockType::Protected, "protected");
        check(BlockType::Habit, "habit");
        check(BlockType::Ritual, "ritual");
        check(Ritual::DailySync, "dailySync");
        check(Ritual::WeeklySync, "weeklySync");
        check(EnergyRating::Energizing, "energizing");
        check(EnergyRating::Draining, "draining");
        check(BlockSource::Local, "local");
        check(BlockSource::SystemCalendar, "systemCalendar");
        check(ProtectedTimeScope::FullWeek, "full-week");
        check(ProtectedTimeScope::RemainingWeek, "remaining-week");
        check(ProtectedTimeScope::Today, "today");
        check(CalendarView::Day, "day");
        check(CalendarView::ThreeDays, "threeDays");
        check(CalendarView::Week, "week");
        check(CalendarView::Month, "month");
        check(TimeFormat::TwentyFourHour, "24h");
        check(TimeFormat::TwelveHour, "12h");
        check(FocusSessionStatus::Active, "active");
        check(FocusSessionStatus::Paused, "paused");
        check(FocusSessionStatus::Ended, "ended");
        check(FocusAssessmentRating::Up, "up");
        check(FocusAssessmentRating::Down, "down");
        check(FocusPauseReason::Manual, "manual");
        check(FocusPauseReason::Break, "break");
        check(ChimeStyle::Off, "off");
        check(ChimeStyle::Chime, "chime");
        check(ChimeStyle::Bowl, "bowl");
        check(ChimeStyle::Wood, "wood");
        check(ChimeStyle::Kalimba, "kalimba");
        check(ChimeStyle::Glass, "glass");
        check(ChimeStyle::Digital, "digital");
        check(MusicStationId::Lofi, "lofi");
        check(MusicStationId::Electronic, "electronic");
        check(MusicStationId::Synthwave, "synthwave");
        check(MusicStationId::Cinematic, "cinematic");
        check(MusicStationId::Ambient, "ambient");
        check(MusicStationId::Office, "office");
        check(MusicStationId::DeepFocus, "deep-focus");
        check(SummaryOwner::Main, "main");
        check(SummaryOwner::Widget, "widget");
        check(NoticeType::MeetingReport, "meeting_report");
        check(NoticeType::WritingReport, "writing_report");
        check(NoticeType::WeeklyReport, "weekly_report");
        check(NoticeType::SeasonReport, "season_report");
        check(NoticeType::CoachReminder, "coach_reminder");
        check(NoticeType::Budget, "budget");
        check(NoticeType::System, "system");
        check(JournalEntryKind::Note, "note");
        check(JournalEntryKind::Reflection, "reflection");
        check(JournalEntryKind::UnlockReason, "unlockReason");
        check(JournalEntryKind::Imported, "imported");
        check(JournalEntrySource::Local, "local");
        check(JournalEntrySource::DayOne, "day_one");
        check(JournalEntrySource::AppleJournal, "apple_journal");
        check(JournalEntrySource::Notion, "notion");
        check(JournalEntrySource::Obsidian, "obsidian");
        check(JournalEntrySource::Evernote, "evernote");
        check(JournalEntrySource::GoogleKeep, "google_keep");
        check(JournalEntrySource::Daylio, "daylio");
        check(JournalEntrySource::Bear, "bear");
        check(JournalEntrySource::AppleNotes, "apple_notes");
        check(JournalEntrySource::Markdown, "markdown");
        check(JournalEntrySource::Json, "json");
        check(JournalEntrySource::Html, "html");
        check(JournalEntrySource::Csv, "csv");
        check(JournalEntryFormat::Plain, "plain");
        check(JournalEntryFormat::Markdown, "markdown");
        check(JournalAttachmentKind::Photo, "photo");
        check(JournalAttachmentKind::Voice, "voice");
        check(CoachThreadKind::Chat, "chat");
        check(CoachThreadKind::DailySync, "dailySync");
        check(CoachThreadKind::WeeklySync, "weeklySync");
        check(CoachThreadKind::Loop, "loop");
        check(CoachThreadKind::Kickoff, "kickoff");
        check(CoachProposalKind::CreateBlock, "createBlock");
        check(CoachProposalKind::MoveBlock, "moveBlock");
        check(CoachProposalKind::CompleteTask, "completeTask");
        check(CoachProposalKind::CreateTask, "createTask");
        check(CoachProposalStatus::Pending, "pending");
        check(CoachProposalStatus::Kept, "kept");
        check(CoachProposalStatus::Skipped, "skipped");
        check(CoachMessageRole::User, "user");
        check(CoachMessageRole::Coach, "coach");
        check(CoachMessageSource::Local, "local");
        check(CoachMessageSource::Llm, "llm");
        check(CoachMemoryKind::Fact, "fact");
        check(CoachMemoryKind::Preference, "preference");
        check(CoachMemoryKind::Correction, "correction");
        check(CoachMemorySource::Answer, "answer");
        check(CoachMemorySource::Chat, "chat");
        check(CoachMemorySource::Manual, "manual");
        check(CoachSyncKind::Daily, "daily");
        check(CoachSyncKind::Weekly, "weekly");
        check(SyncSessionStatus::InProgress, "in_progress");
        check(SyncSessionStatus::Completed, "completed");
        check(ReportKind::Meeting, "meeting");
        check(ReportKind::Writing, "writing");
        check(ReportKind::Weekly, "weekly");
        check(ReportKind::Season, "season");
        check(ReportSource::Paste, "paste");
        check(ReportSource::Fathom, "fathom");
        check(ReportSource::Grain, "grain");
        check(ReportSource::Granola, "granola");
        check(ReportSource::Zoom, "zoom");
        check(ReportSource::Gmail, "gmail");
        check(ReportSource::Slack, "slack");
        check(ReportSource::Coach, "coach");
        check(CoachTargetSource::MeetingReport, "meeting_report");
        check(CoachTargetSource::WritingReport, "writing_report");
        check(CoachTargetStatus::Active, "active");
        check(CoachTargetStatus::Ended, "ended");
        check(CompassActionType::ScheduleTask, "schedule_task");
        check(CompassActionType::AddTask, "add_task");
        check(CompassActionType::EditBlock, "edit_block");
        check(CompassActionType::RefineGoal, "refine_goal");
        check(CompassActionType::CaptureReflection, "capture_reflection");
        check(CompassActionType::Other, "other");
        check(CompassRecommendationStatus::Pending, "pending");
        check(CompassRecommendationStatus::Applied, "applied");
        check(CompassRecommendationStatus::Dismissed, "dismissed");
        check(CompassGoalStatus::OnTrack, "on_track");
        check(CompassGoalStatus::NeedsAttention, "needs_attention");
        check(CompassGoalStatus::OffTrack, "off_track");
        check(CoachKickoffStatus::NotStarted, "not_started");
        check(CoachKickoffStatus::InProgress, "in_progress");
        check(CoachKickoffStatus::Later, "later");
        check(CoachKickoffStatus::Completed, "completed");
        check(LoopSchedule::Once, "once");
        check(LoopSchedule::Daily, "daily");
        check(LoopSchedule::Weekly, "weekly");
        check(LoopRunStatus::Running, "running");
        check(LoopRunStatus::Ok, "ok");
        check(LoopRunStatus::SkippedEmpty, "skipped_empty");
        check(LoopRunStatus::SkippedApp, "skipped_app");
        check(LoopRunStatus::Failed, "failed");
        check(LoopRunStatus::Capped, "capped");
        check(ExtensionId::DistractionBlocking, "distractionBlocking");
        check(ExtensionId::AttentionBudget, "attentionBudget");
        check(ExtensionId::TopThing, "topThing");
        check(ExtensionId::Pomodoro, "pomodoro");
        check(ExtensionId::RealityTracking, "realityTracking");
        check(ExtensionId::MeetingsCoach, "meetingsCoach");
        check(ExtensionId::WritingCoach, "writingCoach");
        check(ExtensionId::Stack, "stack");
        check(CoachProviderMode::Local, "local");
        check(CoachProviderMode::OpenAiCompatible, "openai-compatible");
        check(TranscriptionProviderMode::Local, "local");
        check(TranscriptionProviderMode::OpenAiCompatible, "openai-compatible");
        check(SampleDataChoice::Pending, "pending");
        check(SampleDataChoice::Sample, "sample");
        check(SampleDataChoice::Fresh, "fresh");
        check(BlockingPresetMode::Block, "block");
        check(BlockingPresetMode::Allow, "allow");
        check(BlockingUnlockKind::Timed, "timed");
        check(BlockingUnlockKind::Reason, "reason");
        check(BlockingUnlockKind::Local, "local");
        check(TopThingDayState::Planned, "planned");
        check(TopThingDayState::Done, "done");
        check(MobileBlockingMode::Block, "block");
        check(MobileBlockingMode::Allow, "allow");
        check(TrackingCardKind::IdleFill, "idle-fill");
        check(TrackingCardKind::Card, "card");
        for (value, expected) in [
            (HoldSeconds::Ten, "10"),
            (HoldSeconds::Twenty, "20"),
            (HoldSeconds::Thirty, "30"),
            (HoldSeconds::Sixty, "60"),
        ] {
            let json = serde_json::to_string(&value).unwrap();
            assert_eq!(json, expected);
            assert_eq!(serde_json::from_str::<HoldSeconds>(&json).unwrap(), value);
        }
        let desktop_app = AttentionBudgetItem::DesktopApp {
            bundle_id: "com.example.app".to_string(),
            name: "Example".to_string(),
            icon: None,
        };
        let desktop_json = serde_json::to_string(&desktop_app).unwrap();
        assert_eq!(
            desktop_json,
            r#"{"kind":"desktop_app","bundleId":"com.example.app","name":"Example","icon":null}"#
        );
        assert_eq!(
            serde_json::from_str::<AttentionBudgetItem>(&desktop_json).unwrap(),
            desktop_app
        );
        let website = AttentionBudgetItem::Website {
            url_pattern: "example.com".to_string(),
        };
        let website_json = serde_json::to_string(&website).unwrap();
        assert_eq!(
            website_json,
            r#"{"kind":"website","urlPattern":"example.com"}"#
        );
        assert_eq!(
            serde_json::from_str::<AttentionBudgetItem>(&website_json).unwrap(),
            website
        );
    }

    #[test]
    fn date_keys_validate_and_round_trip() {
        let key = DateKey::new("2026-12-26").unwrap();
        assert_eq!(serde_json::to_string(&key).unwrap(), "\"2026-12-26\"");
        let parsed: DateKey = serde_json::from_str("\"2026-12-26\"").unwrap();
        assert_eq!(parsed, key);
        assert!(DateKey::new("2026-02-30").is_err());
        assert!(DateKey::new("2026-1-1").is_err());
        assert!(serde_json::from_str::<DateKey>("\"not-a-date\"").is_err());
    }

    #[test]
    fn timestamps_keep_their_exact_string() {
        let raw = "\"2026-12-26T15:00:00.000Z\"";
        let parsed: Timestamp = serde_json::from_str(raw).unwrap();
        assert_eq!(parsed.as_str(), "2026-12-26T15:00:00.000Z");
        assert_eq!(serde_json::to_string(&parsed).unwrap(), raw);
        let with_offset: Timestamp = serde_json::from_str("\"2026-12-26T07:00:00-08:00\"").unwrap();
        assert_eq!(with_offset.as_str(), "2026-12-26T07:00:00-08:00");
        assert!(Timestamp::new("2026-12-26T15:00:00.123456Z").is_ok());
        assert!(Timestamp::new("2026-12-26T15:00:00+00:00").is_ok());
        assert!(Timestamp::new("2026-12-26").is_err());
        assert!(Timestamp::new("2026-12-26t15:00:00.000Z").is_err());
        assert!(Timestamp::new("2026-12-26 15:00:00Z").is_err());
        assert!(Timestamp::new("2026-12-26T15:00:00z").is_err());
        assert!(Timestamp::new("2026-12-26T15:00:00+0000").is_err());
        assert!(Timestamp::new("2026-12-26T23:59:60Z").is_err());
        assert!(Timestamp::new("2026-12-26T15:00:00").is_err());
        assert!(Timestamp::new("2026-02-30T15:00:00Z").is_err());
        assert!(serde_json::from_str::<Timestamp>("\"2026-12-26\"").is_err());
        assert!(Timestamp::now().as_str().ends_with('Z'));
    }

    #[test]
    fn non_negative_numbers_serialize_like_javascript() {
        let whole: NonNegativeNumber = serde_json::from_str("1500").unwrap();
        assert_eq!(serde_json::to_string(&whole).unwrap(), "1500");
        let fractional: NonNegativeNumber = serde_json::from_str("1.25").unwrap();
        assert_eq!(serde_json::to_string(&fractional).unwrap(), "1.25");
        assert!(serde_json::from_str::<NonNegativeNumber>("-1").is_err());
    }

    #[test]
    fn settings_defaults_match_the_typescript_app() {
        let calendar = CalendarSettings::default();
        assert_eq!(calendar.id, "calendar");
        assert_eq!(calendar.view, CalendarView::Week);
        assert_eq!(calendar.hour_height, 72);
        assert_eq!(calendar.time_format, TimeFormat::TwentyFourHour);
        assert_eq!(calendar.sleep_wake_up_minutes, 420);
        assert_eq!(calendar.sleep_wind_down_minutes, 1380);
        assert!(calendar.protected_time_visible);
        assert!(calendar.protected_time_moves_blocks);
        assert_eq!(calendar.protected_time_scope, ProtectedTimeScope::FullWeek);
        assert!(calendar.show_scheduled_tasks);
        assert!(calendar.show_tasks_finished_today);
        assert!(!calendar.show_all_finished_tasks);
        assert!(calendar.show_reality_lane);

        let focus = FocusSettings::default();
        assert_eq!(focus.id, "focus");
        assert_eq!(focus.pomodoro, PomodoroPreference { enabled: false, work_minutes: 25, break_minutes: 5 });
        assert!(focus.update_block_times);
        assert!(focus.auto_show_widget);
        assert!(focus.widget_mini);
        assert_eq!(focus.chime_style, ChimeStyle::Chime);

        let reminders = ReminderSettings::default();
        assert_eq!(reminders.id, "reminders");
        assert!(reminders.enabled);
        assert_eq!(reminders.lead_seconds, 120);
        assert_eq!(reminders.dismissed.day.as_str(), "1970-01-01");
        assert!(reminders.dismissed.keys.is_empty());

        let music = MusicSettings::default();
        assert_eq!(music.id, "music");
        assert_eq!(music.volume, 30);
        assert_eq!(music.station, None);
        assert_eq!(music.track, None);
        assert!(!music.playing);

        let desktop = DesktopSettings::default();
        assert_eq!(desktop.id, "desktop");
        assert!(!desktop.notification_permission_primed);
        assert_eq!(desktop.budget_heads_up.day.as_str(), "1970-01-01");
        assert_eq!(desktop.summary_owner, None);
        assert!(!desktop.summary_migration_done);
        assert!(desktop.tracking.privacy_blocklist.use_defaults);
        assert_eq!(desktop.tracking.privacy_blocklist.blocked_identifiers, Vec::<String>::new());
        assert_eq!(desktop.tracking.privacy_blocklist.url_patterns, Vec::<String>::new());
        assert!(!desktop.tracking.did_seed_default_blocked_apps);
        assert!(!desktop.tracking.did_prompt_screen_recording);
        assert!(!desktop.tracking.intro_seen);
        assert_eq!(desktop.tracking.tracking_since_ms, None);

        let kickoff = CoachKickoff::default();
        assert_eq!(kickoff.id, "kickoff");
        assert_eq!(kickoff.status, CoachKickoffStatus::NotStarted);
        assert_eq!(kickoff.step, 0);
        assert!(kickoff.answers.is_empty());

        let toolkit = ToolkitSettings::default();
        assert_eq!(toolkit.id, "toolkit");
        assert!(!toolkit.extensions.distraction_blocking);
        assert!(!toolkit.extensions.attention_budget);
        assert!(!toolkit.extensions.top_thing);
        assert!(!toolkit.extensions.pomodoro);
        assert!(!toolkit.extensions.reality_tracking);
        assert!(!toolkit.extensions.meetings_coach);
        assert!(!toolkit.extensions.writing_coach);
        assert!(toolkit.extensions.stack);
        assert_eq!(toolkit.system_calendar.last_imported_at, None);
        assert_eq!(toolkit.system_calendar.last_file_name, None);
        assert_eq!(toolkit.system_calendar.event_count, 0);

        let app = AppSettings::default();
        assert_eq!(app.id, "app");
        assert_eq!(app.profile.display_name, "Friend");
        assert_eq!(app.profile.email, "");
        assert_eq!(app.time.timezone, "local");
        assert_eq!(app.time.week_starts_on, WeekStart::Monday);
        assert!(!app.time.treat_all_imports_as_events);
        assert!(app.time.auto_assign_goals);
        assert!(app.sidebar_tasks_shortcut);
        assert_eq!(app.coach.language, "auto");
        assert_eq!(app.coach.provider.mode, CoachProviderMode::Local);
        assert_eq!(app.coach.provider.base_url, "");
        assert_eq!(app.coach.provider.model, "");
        assert_eq!(app.coach.provider.api_key, "");
        assert_eq!(app.journal.transcription.mode, TranscriptionProviderMode::Local);
        assert!(!app.desktop.open_at_login);
        assert!(app.desktop.shortcuts.is_empty());
        assert!(!app.privacy.product_analytics);
        assert!(!app.privacy.usage_data_and_ads);
        assert_eq!(app.onboarding.completed_at, None);
        assert_eq!(app.onboarding.sample_data_choice, SampleDataChoice::Pending);
        assert_eq!(app.onboarding.walkthrough_completed_at, None);
        assert_eq!(app.onboarding.walkthrough_step, 0);
        assert_eq!(app.onboarding.welcome_seen_at, None);
        assert_eq!(app.last_task_import, None);

        let blocking = BlockingSettings::default();
        assert_eq!(blocking.id, "blocking");
        assert_eq!(blocking.hold_seconds, None);
        assert!(!blocking.website_blocking.hosts_applied);
        assert_eq!(blocking.website_blocking.last_applied_at, None);
        assert_eq!(blocking.website_blocking.extension_generated_at, None);

        let budget = AttentionBudgetSettings::default();
        assert_eq!(budget.id, "budget");
        assert!(budget.limits.is_empty());

        let top_thing = TopThingSettings::default();
        assert_eq!(top_thing.id, "topThing");
        assert!(top_thing.done_note);
        assert!(top_thing.keep_closed);
        assert_eq!(top_thing.preset_id, None);

        let mobile = MobileSettings::default();
        assert_eq!(mobile.id, "mobile");
        assert!(!mobile.blocking.enabled);
        assert_eq!(mobile.blocking.mode, MobileBlockingMode::Block);
        assert!(mobile.blocking.apps.is_empty());
        assert_eq!(mobile.blocking.selection.apps, 0);
        assert_eq!(mobile.blocking.selection.categories, 0);
        assert_eq!(mobile.blocking.selection.web_domains, 0);
        assert!(mobile.blocking.lock_during_focus);
        assert!(mobile.notifications.enabled);
        assert_eq!(mobile.notifications.lead_seconds, 120);
        assert!(!mobile.notifications.quiet_hours.enabled);
        assert_eq!(mobile.notifications.quiet_hours.start_minutes, 1320);
        assert_eq!(mobile.notifications.quiet_hours.end_minutes, 420);
        assert!(mobile.notifications.hide_details);
        assert!(!mobile.notifications.report_notifications);
        assert!(mobile.widgets.enabled);
    }

    #[test]
    fn missing_fields_fall_back_to_schema_defaults() {
        let calendar: CalendarSettings = serde_json::from_str(r#"{"id":"calendar"}"#).unwrap();
        assert_eq!(calendar, CalendarSettings::default());
        let focus: FocusSettings = serde_json::from_str(r#"{"id":"focus"}"#).unwrap();
        assert_eq!(focus, FocusSettings::default());
        let reminders: ReminderSettings = serde_json::from_str(r#"{"id":"reminders"}"#).unwrap();
        assert_eq!(reminders, ReminderSettings::default());
        let music: MusicSettings = serde_json::from_str(r#"{"id":"music"}"#).unwrap();
        assert_eq!(music, MusicSettings::default());
        let desktop: DesktopSettings = serde_json::from_str(r#"{"id":"desktop"}"#).unwrap();
        assert_eq!(desktop, DesktopSettings::default());
        let kickoff: CoachKickoff = serde_json::from_str(r#"{"id":"kickoff"}"#).unwrap();
        assert_eq!(kickoff, CoachKickoff::default());
        let toolkit: ToolkitSettings = serde_json::from_str(r#"{"id":"toolkit"}"#).unwrap();
        assert_eq!(toolkit, ToolkitSettings::default());
        let app: AppSettings = serde_json::from_str(r#"{"id":"app"}"#).unwrap();
        assert_eq!(app, AppSettings::default());
        let blocking: BlockingSettings = serde_json::from_str(r#"{"id":"blocking"}"#).unwrap();
        assert_eq!(blocking, BlockingSettings::default());
        let budget: AttentionBudgetSettings = serde_json::from_str(r#"{"id":"budget"}"#).unwrap();
        assert_eq!(budget, AttentionBudgetSettings::default());
        let top_thing: TopThingSettings = serde_json::from_str(r#"{"id":"topThing"}"#).unwrap();
        assert_eq!(top_thing, TopThingSettings::default());
        let mobile: MobileSettings = serde_json::from_str(r#"{"id":"mobile"}"#).unwrap();
        assert_eq!(mobile, MobileSettings::default());

        assert!(serde_json::from_str::<CalendarSettings>("{}").is_err());
        assert!(serde_json::from_str::<FocusSettings>("{}").is_err());
        assert!(serde_json::from_str::<ReminderSettings>("{}").is_err());
        assert!(serde_json::from_str::<MusicSettings>("{}").is_err());
        assert!(serde_json::from_str::<DesktopSettings>("{}").is_err());
        assert!(serde_json::from_str::<CoachKickoff>("{}").is_err());
        assert!(serde_json::from_str::<ToolkitSettings>("{}").is_err());
        assert!(serde_json::from_str::<AppSettings>("{}").is_err());
        assert!(serde_json::from_str::<BlockingSettings>("{}").is_err());
        assert!(serde_json::from_str::<AttentionBudgetSettings>("{}").is_err());
        assert!(serde_json::from_str::<TopThingSettings>("{}").is_err());
        assert!(serde_json::from_str::<MobileSettings>("{}").is_err());

        let block: Block = serde_json::from_str(
            r#"{
                "id": "11111111-1111-4111-8111-111111111111",
                "title": "Deep work",
                "notes": "",
                "type": "protected",
                "startTime": "2026-12-21T17:00:00.000Z",
                "endTime": "2026-12-21T19:00:00.000Z",
                "goalId": null,
                "taskId": null,
                "isCompleted": false,
                "isAllDay": false,
                "ritual": null,
                "recurrence": null
            }"#,
        )
        .unwrap();
        assert!(block.recurrence_exceptions.is_empty());
        assert!(!block.excluded_from_focus_score);
        assert_eq!(block.energy_rating, None);
        assert_eq!(block.reflection, None);
        assert_eq!(block.source, BlockSource::Local);
        assert_eq!(block.external_id, None);
    }

    #[test]
    fn unknown_fields_are_ignored_like_zod() {
        let task: Task = serde_json::from_str(
            r#"{
                "id": "11111111-1111-4111-8111-111111111111",
                "title": "Draft",
                "notes": "",
                "goalId": null,
                "milestoneId": null,
                "estimatedMinutes": null,
                "deadline": null,
                "plannedFor": null,
                "plannedOrder": null,
                "isHabit": false,
                "recurrence": null,
                "completedAt": null,
                "createdAt": "2026-12-26T12:00:00.000Z",
                "extra": "ignored"
            }"#,
        )
        .unwrap();
        task.validate().unwrap();
        let value = serde_json::to_value(&task).unwrap();
        assert!(value.get("extra").is_none());
        assert_eq!(value.get("completionDates"), Some(&serde_json::json!([])));
        assert_eq!(value.get("order"), Some(&serde_json::json!(0)));
    }

    #[test]
    fn validation_rejects_invalid_entities() {
        let mut task = Task {
            id: TaskId::new(),
            title: String::new(),
            notes: String::new(),
            goal_id: None,
            milestone_id: None,
            estimated_minutes: None,
            deadline: None,
            planned_for: None,
            planned_order: None,
            is_habit: false,
            recurrence: None,
            completed_at: None,
            completion_dates: Vec::new(),
            order: 0,
            created_at: Timestamp::new("2026-12-26T12:00:00.000Z").unwrap(),
        };
        assert!(task.validate().is_err());
        task.title = "Draft".to_string();
        task.validate().unwrap();
        task.estimated_minutes = Some(0);
        assert!(task.validate().is_err());

        let mut calendar = CalendarSettings::default();
        calendar.id = "other".to_string();
        assert!(calendar.validate().is_err());

        let mut reminder = ReminderSettings::default();
        reminder.lead_seconds = 3601;
        assert!(reminder.validate().is_err());

        let mut pomodoro = PomodoroPreference::default();
        pomodoro.work_minutes = 241;
        assert!(pomodoro.validate().is_err());

        let mut focus = FocusSettings::default();
        focus.pomodoro.break_minutes = 0;
        assert!(focus.validate().is_err());

        let mut sync = CoachSync {
            id: "sync-1".to_string(),
            kind: CoachSyncKind::Daily,
            name: "Daily sync".to_string(),
            enabled: true,
            time: "8:00".to_string(),
            weekdays: vec![1, 2, 3, 4, 5],
            instructions: String::new(),
            built_in: false,
            created_at: Timestamp::now(),
            updated_at: Timestamp::now(),
        };
        assert!(sync.validate().is_err());
        sync.time = "08:00".to_string();
        sync.weekdays = vec![7];
        assert!(sync.validate().is_err());

        let item: AttentionBudgetItem =
            serde_json::from_str(r#"{"kind":"website","urlPattern":"x.com"}"#).unwrap();
        item.validate().unwrap();
        let empty_app: AttentionBudgetItem =
            serde_json::from_str(r#"{"kind":"desktop_app","bundleId":"","name":"Slack"}"#).unwrap();
        assert!(empty_app.validate().is_err());

        let hold: Result<HoldSeconds> = serde_json::from_str("15").map_err(|e| CoreError::validation(e.to_string()));
        assert!(hold.is_err());
        let hold: HoldSeconds = serde_json::from_str("20").unwrap();
        assert_eq!(hold, HoldSeconds::Twenty);
        assert_eq!(serde_json::to_string(&hold).unwrap(), "20");
    }

    #[test]
    fn enums_and_structures_serialize_with_typescript_names() {
        assert_eq!(serde_json::to_string(&BlockSource::SystemCalendar).unwrap(), "\"systemCalendar\"");
        assert_eq!(serde_json::to_string(&Ritual::DailySync).unwrap(), "\"dailySync\"");
        assert_eq!(serde_json::to_string(&ProtectedTimeScope::RemainingWeek).unwrap(), "\"remaining-week\"");
        assert_eq!(serde_json::to_string(&MusicStationId::DeepFocus).unwrap(), "\"deep-focus\"");
        assert_eq!(serde_json::to_string(&NoticeType::MeetingReport).unwrap(), "\"meeting_report\"");
        assert_eq!(serde_json::to_string(&JournalEntrySource::DayOne).unwrap(), "\"day_one\"");
        assert_eq!(serde_json::to_string(&JournalEntryKind::UnlockReason).unwrap(), "\"unlockReason\"");
        assert_eq!(serde_json::to_string(&CoachProviderMode::OpenAiCompatible).unwrap(), "\"openai-compatible\"");
        assert_eq!(serde_json::to_string(&TimeFormat::TwelveHour).unwrap(), "\"12h\"");
        assert_eq!(serde_json::to_string(&CompassActionType::CaptureReflection).unwrap(), "\"capture_reflection\"");
        assert_eq!(serde_json::to_string(&LoopRunStatus::SkippedApp).unwrap(), "\"skipped_app\"");
        assert_eq!(serde_json::to_string(&ExtensionId::RealityTracking).unwrap(), "\"realityTracking\"");

        let item = AttentionBudgetItem::DesktopApp {
            bundle_id: "com.tinyspeck.slackmacgap".to_string(),
            name: "Slack".to_string(),
            icon: None,
        };
        let value = serde_json::to_value(&item).unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "kind": "desktop_app",
                "bundleId": "com.tinyspeck.slackmacgap",
                "name": "Slack",
                "icon": null
            })
        );
        let parsed: AttentionBudgetItem = serde_json::from_value(value).unwrap();
        assert_eq!(parsed, item);
    }

    #[test]
    fn notice_report_id_is_omitted_when_absent() {
        let notice: Notice = serde_json::from_str(
            r#"{
                "id": "11111111-1111-4111-8111-111111111111",
                "type": "weekly_report",
                "title": "Weekly report",
                "body": "Ready",
                "route": null,
                "createdAt": "2026-12-26T12:00:00.000Z"
            }"#,
        )
        .unwrap();
        notice.validate().unwrap();
        let value = serde_json::to_value(&notice).unwrap();
        assert!(value.get("reportId").is_none());
        assert_eq!(value.get("readAt"), Some(&serde_json::json!(null)));
    }
}
