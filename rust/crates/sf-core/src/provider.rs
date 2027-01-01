//! OpenAI-compatible coach LLM provider and system prompt (port of the provider seam
//! in `packages/core/src/coach.ts`).

use crate::coach::{compute_daily_plan, CoachContext};
use crate::domain::{CoachProviderMode, CoachProviderSettings, GoalKind};
use crate::error::{CoreError, Result};
use crate::tasks::sort_goals;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;

#[allow(deprecated)]
fn ring_provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CoachProviderMessage {
    pub role: String,
    pub content: String,
    pub images: Vec<(String, String)>,
}

#[derive(Clone, Debug)]
pub struct CoachProviderRequest {
    pub system: String,
    pub messages: Vec<CoachProviderMessage>,
    pub settings: CoachProviderSettings,
    pub timeout_ms: Option<u64>,
}

pub const PROVIDER_ID: &str = "openai-compatible";

fn agent(timeout_ms: u64) -> ureq::Agent {
    let tls = ureq::tls::TlsConfig::builder()
        .provider(ureq::tls::TlsProvider::Rustls)
        // ring rather than the aws-lc default keeps the build free of a C toolchain.
        .unversioned_rustls_crypto_provider(ring_provider())
        .build();
    let config = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_millis(timeout_ms)))
        .http_status_as_error(false)
        .tls_config(tls)
        .build();
    ureq::Agent::new_with_config(config)
}

fn endpoint(settings: &CoachProviderSettings) -> Result<(String, String)> {
    let base_url = settings.base_url.trim().trim_end_matches('/').to_string();
    let lower = base_url.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err(CoreError::validation("Add an http(s) endpoint URL for your provider."));
    }
    let model = settings.model.trim().to_string();
    if model.is_empty() {
        return Err(CoreError::validation("Add a model name for your provider."));
    }
    Ok((format!("{base_url}/chat/completions"), model))
}

fn request_body(request: &CoachProviderRequest, model: &str) -> Value {
    let messages: Vec<Value> = std::iter::once(json!({"role": "system", "content": request.system}))
        .chain(request.messages.iter().map(|message| {
            let content = if message.images.is_empty() {
                json!(message.content)
            } else {
                let text = if message.content.is_empty() { "Shared a photo".to_string() } else { message.content.clone() };
                let mut parts = vec![json!({"type": "text", "text": text})];
                for (data_url, _) in &message.images {
                    parts.push(json!({"type": "image_url", "image_url": {"url": data_url}}));
                }
                json!(parts)
            };
            json!({"role": message.role, "content": content})
        }))
        .collect();
    json!({"model": model, "messages": messages, "temperature": 0.4})
}

pub fn open_ai_compatible_complete(request: &CoachProviderRequest) -> Result<String> {
    let (url, model) = endpoint(&request.settings)?;
    let body = request_body(request, &model);
    let mut call = agent(request.timeout_ms.unwrap_or(15_000))
        .post(&url)
        .header("Content-Type", "application/json");
    let api_key = request.settings.api_key.trim();
    if !api_key.is_empty() {
        call = call.header("Authorization", &format!("Bearer {api_key}"));
    }
    let payload = serde_json::to_string(&body).map_err(|error| CoreError::validation(error.to_string()))?;
    let mut response = call
        .send(payload)
        .map_err(|error| CoreError::validation(format!("Provider request failed: {error}")))?;
    let status = response.status().as_u16();
    if status >= 400 {
        return Err(CoreError::validation(format!("Provider returned {status}")));
    }
    let text = response
        .body_mut()
        .read_to_string()
        .map_err(|error| CoreError::validation(format!("Provider returned unreadable JSON: {error}")))?;
    let data: Value = serde_json::from_str(&text)
        .map_err(|error| CoreError::validation(format!("Provider returned unreadable JSON: {error}")))?;
    let content = data["choices"][0]["message"]["content"].as_str().unwrap_or("").trim().to_string();
    if content.is_empty() {
        return Err(CoreError::validation("Provider returned an empty answer."));
    }
    Ok(content)
}

pub fn provider_configured(settings: &CoachProviderSettings) -> bool {
    settings.mode == CoachProviderMode::OpenAiCompatible
        && !settings.base_url.trim().is_empty()
        && !settings.model.trim().is_empty()
}

pub fn build_coach_system_prompt(ctx: &CoachContext) -> String {
    let plan = compute_daily_plan(ctx);
    let goals: String = sort_goals(&ctx.goals.iter().filter(|g| !g.archived).cloned().collect::<Vec<_>>())
        .iter()
        .map(|goal| format!("- {} ({})", goal.name, goal_kind_label(goal.kind)))
        .collect::<Vec<_>>()
        .join("\n");
    let memory = ctx.memory.iter().map(|entry| format!("- {}", entry.text)).collect::<Vec<_>>().join("\n");
    let today_blocks = plan
        .today_blocks
        .iter()
        .map(|occurrence| {
            let minutes = occurrence.start_minutes.round() as i64;
            format!("- {:02}:{:02} {}", minutes / 60, minutes % 60, occurrence.block.title)
        })
        .collect::<Vec<_>>()
        .join("\n");
    let open_tasks = plan.open_tasks.iter().take(12).map(|task| format!("- {}", task.title)).collect::<Vec<_>>().join("\n");
    let language = if ctx.language == "auto" {
        "Answer in the language the user writes in.".to_string()
    } else {
        format!("Answer in language code {}.", ctx.language)
    };
    let season_line = match &ctx.season {
        Some(season) => format!("Active season: {} ({} to {}).", season.name, season.start_date, season.end_date),
        None => "No active season.".to_string(),
    };
    let parts = vec![
        format!("You are the Superfocus coach for {}. You are local-first and concise.", ctx.profile_name),
        language,
        season_line,
        format!("Today is {}.", ctx.today_key),
        if goals.is_empty() { "No goals yet.".to_string() } else { format!("Goals:\n{goals}") },
        if today_blocks.is_empty() { "No open blocks today.".to_string() } else { format!("Today's open blocks:\n{today_blocks}") },
        if open_tasks.is_empty() { "No open tasks.".to_string() } else { format!("Open tasks:\n{open_tasks}") },
        if memory.is_empty() {
            "You have no memory notes about the user yet.".to_string()
        } else {
            format!("What you know about the user:\n{memory}")
        },
        "Suggest concrete, small next steps grounded in this data. Never invent tasks or blocks that are not listed.".to_string(),
    ];
    parts.join("\n\n")
}

fn goal_kind_label(kind: GoalKind) -> &'static str {
    match kind {
        GoalKind::Season => "season",
        GoalKind::Support => "support",
        GoalKind::Inbox => "inbox",
    }
}
