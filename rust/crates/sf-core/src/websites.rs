//! Website normalisation, managed hosts blocks, the MV3 browser extension and
//! the local shield page (port of `packages/core/src/websites.ts`).

use serde::{Deserialize, Serialize};

pub const HOSTS_BLOCK_START: &str = "# superfocus-clone website blocking start";
pub const HOSTS_BLOCK_END: &str = "# superfocus-clone website blocking end";

pub fn normalize_website(input: &str) -> Option<String> {
    let trimmed = input.trim().to_ascii_lowercase();
    if trimmed.is_empty() {
        return None;
    }
    let candidate = if has_scheme(&trimmed) {
        trimmed.clone()
    } else {
        format!("https://{trimmed}")
    };
    let (scheme, rest) = candidate.split_once("://")?;
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    let host_port = authority.rsplit('@').next().unwrap_or(authority);
    let host = match host_port.rsplit_once(':') {
        Some((host, port)) if !port.is_empty() && port.bytes().all(|byte| byte.is_ascii_digit()) => host,
        Some(_) if host_port.starts_with('[') => host_port,
        _ => host_port,
    };
    let host = host.trim_start_matches("www.").trim_end_matches('.');
    if host.is_empty() || !host.contains('.') {
        return None;
    }
    if !host
        .bytes()
        .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'.' || byte == b'-')
    {
        return None;
    }
    if host.starts_with('.') || host.ends_with('.') || host.contains("..") {
        return None;
    }
    Some(host.to_string())
}

fn has_scheme(value: &str) -> bool {
    let mut bytes = value.bytes();
    let Some(first) = bytes.next() else {
        return false;
    };
    if !first.is_ascii_lowercase() {
        return false;
    }
    let mut index = 0;
    for byte in value.bytes() {
        index += 1;
        if byte == b':' {
            return value[index..].starts_with("//");
        }
        if !(byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'+' || byte == b'.' || byte == b'-') {
            return false;
        }
    }
    false
}

pub fn website_matches(host: &str, pattern: &str) -> bool {
    let host_lower = host.trim().to_ascii_lowercase();
    let pattern_lower = pattern.trim().to_ascii_lowercase();
    let normalized_host = strip_www(host_lower.as_str());
    let normalized_pattern = strip_www(pattern_lower.as_str());
    if normalized_host.is_empty() || normalized_pattern.is_empty() {
        return false;
    }
    normalized_host == normalized_pattern || normalized_host.ends_with(&format!(".{normalized_pattern}"))
}

fn strip_www(value: &str) -> &str {
    value.strip_prefix("www.").unwrap_or(value)
}

pub fn unique_websites(websites: &[String]) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut result = Vec::new();
    for website in websites {
        let Some(normalized) = normalize_website(website) else {
            continue;
        };
        if seen.insert(normalized.clone()) {
            result.push(normalized);
        }
    }
    result.sort();
    result
}

pub fn hosts_block_lines(websites: &[String]) -> Vec<String> {
    let mut lines = Vec::new();
    for host in unique_websites(websites) {
        lines.push(format!("0.0.0.0 {host}"));
        lines.push(format!("0.0.0.0 www.{host}"));
    }
    lines
}

pub fn hosts_has_block(contents: &str) -> bool {
    let Some(start) = contents.find(HOSTS_BLOCK_START) else {
        return false;
    };
    contents[start + HOSTS_BLOCK_START.len()..]
        .find(HOSTS_BLOCK_END)
        .is_some()
}

fn trim_trailing_newlines(value: &str) -> &str {
    value.trim_end_matches('\n')
}

pub fn strip_hosts_block(contents: &str) -> String {
    let Some(start) = contents.find(HOSTS_BLOCK_START) else {
        return contents.to_string();
    };
    let before = trim_trailing_newlines(&contents[..start]);
    let end = contents[start..].find(HOSTS_BLOCK_END).map(|offset| start + offset);
    let Some(end) = end else {
        return if before.is_empty() {
            String::new()
        } else {
            format!("{before}\n")
        };
    };
    let after = contents[end + HOSTS_BLOCK_END.len()..].trim_start_matches('\n');
    if before.is_empty() {
        return after.to_string();
    }
    if after.is_empty() {
        return format!("{before}\n");
    }
    format!("{before}\n{after}")
}

pub fn merge_hosts_file(existing: &str, websites: &[String]) -> String {
    let stripped = strip_hosts_block(existing);
    let base = trim_trailing_newlines(&stripped);
    let lines = hosts_block_lines(websites);
    if lines.is_empty() {
        return if base.is_empty() {
            String::new()
        } else {
            format!("{base}\n")
        };
    }
    let mut block = vec![HOSTS_BLOCK_START.to_string()];
    block.extend(lines);
    block.push(HOSTS_BLOCK_END.to_string());
    let block = block.join("\n");
    if base.is_empty() {
        format!("{block}\n")
    } else {
        format!("{base}\n\n{block}\n")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionRuleAction {
    #[serde(rename = "type")]
    pub action_type: String,
    pub redirect: ExtensionRedirect,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ExtensionRedirect {
    pub url: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionCondition {
    pub request_domains: Vec<String>,
    pub resource_types: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ExtensionRule {
    pub id: u32,
    pub priority: u32,
    pub action: ExtensionRuleAction,
    pub condition: ExtensionCondition,
}

pub fn build_extension_rules(websites: &[String], shield_url: &str) -> Vec<ExtensionRule> {
    unique_websites(websites)
        .into_iter()
        .enumerate()
        .map(|(index, host)| ExtensionRule {
            id: index as u32 + 1,
            priority: 1,
            action: ExtensionRuleAction {
                action_type: "redirect".to_string(),
                redirect: ExtensionRedirect {
                    url: format!("{shield_url}?site={}", encode_uri_component(&host)),
                },
            },
            condition: ExtensionCondition {
                request_domains: vec![host],
                resource_types: vec!["main_frame".to_string()],
            },
        })
        .collect()
}

fn encode_uri_component(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        let allowed = byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')');
        if allowed {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExtensionFiles {
    pub manifest_json: String,
    pub background_js: String,
}

#[derive(Serialize)]
struct ExtensionManifest {
    manifest_version: u32,
    name: &'static str,
    version: &'static str,
    description: &'static str,
    permissions: Vec<&'static str>,
    host_permissions: Vec<&'static str>,
    background: ExtensionBackground,
}

#[derive(Serialize)]
struct ExtensionBackground {
    service_worker: &'static str,
}

pub fn build_extension_files(websites: &[String], config_url: &str, shield_url: &str) -> ExtensionFiles {
    let rules = build_extension_rules(websites, shield_url);
    let manifest = ExtensionManifest {
        manifest_version: 3,
        name: "Superfocus Clone Website Blocking",
        version: "1.0.0",
        description: "Redirects blocked sites to the Superfocus Clone shield while a lock or budget is active.",
        permissions: vec!["declarativeNetRequest", "alarms"],
        host_permissions: vec!["<all_urls>"],
        background: ExtensionBackground {
            service_worker: "background.js",
        },
    };
    let manifest_json = format!(
        "{}\n",
        serde_json::to_string_pretty(&manifest).expect("manifest serializes")
    );
    let config_json = serde_json::to_string(config_url).expect("config url serializes");
    let rules_json = serde_json::to_string(&rules).expect("rules serialize");
    let background_js = format!(
        "const CONFIG_URL = {config_json};\n\
const INITIAL_RULES = {rules_json};\n\
const REFRESH_ALARM = 'superfocus-refresh';\n\
\n\
async function applyRules(rules) {{\n\
  const existing = await chrome.declarativeNetRequest.getDynamicRules();\n\
  await chrome.declarativeNetRequest.updateDynamicRules({{\n\
    removeRuleIds: existing.map((rule) => rule.id),\n\
    addRules: rules,\n\
  }});\n\
}}\n\
\n\
async function refresh() {{\n\
  try {{\n\
    const response = await fetch(CONFIG_URL, {{ cache: 'no-store' }});\n\
    if (!response.ok) throw new Error('Bad response');\n\
    const data = await response.json();\n\
    if (Array.isArray(data.rules)) await applyRules(data.rules);\n\
  }} catch {{\n\
    // The desktop app may be closed; stop redirecting until it is back.\n\
    try {{\n\
      await applyRules([]);\n\
    }} catch {{\n\
      // Ignore rule updates while the extension is shutting down.\n\
    }}\n\
  }}\n\
}}\n\
\n\
function scheduleRefresh() {{\n\
  chrome.alarms.create(REFRESH_ALARM, {{ periodInMinutes: 0.5 }});\n\
}}\n\
\n\
chrome.runtime.onInstalled.addListener(() => {{\n\
  scheduleRefresh();\n\
  void applyRules(INITIAL_RULES).then(refresh).catch(() => undefined);\n\
}});\n\
chrome.runtime.onStartup.addListener(() => {{\n\
  scheduleRefresh();\n\
  void refresh();\n\
}});\n\
chrome.alarms.onAlarm.addListener((alarm) => {{\n\
  if (alarm.name === REFRESH_ALARM) void refresh();\n\
}});\n\
scheduleRefresh();\n\
void refresh();\n"
    );
    ExtensionFiles {
        manifest_json,
        background_js,
    }
}

pub fn build_shield_page_html(site: Option<&str>) -> String {
    let safe_site: String = site
        .unwrap_or("")
        .chars()
        .filter(|character| !matches!(character, '<' | '>' | '&' | '"' | '\''))
        .collect();
    let heading = if safe_site.is_empty() {
        "Distractions blocked".to_string()
    } else {
        format!("{safe_site} is blocked")
    };
    format!(
        "<!doctype html>\n\
<html lang=\"en\">\n\
  <head>\n\
    <meta charset=\"utf-8\" />\n\
    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n\
    <title>{heading}</title>\n\
    <style>\n\
      :root {{ color-scheme: light dark; }}\n\
      body {{ margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif; background: #f5f5f5; color: #171717; }}\n\
      main {{ max-width: 420px; padding: 32px; border-radius: 16px; border: 1px solid #e5e5e5; background: #fff; text-align: center; box-shadow: 0 8px 24px rgba(0,0,0,.08); }}\n\
      h1 {{ font-size: 20px; margin: 0 0 8px; }}\n\
      p {{ margin: 0; color: #737373; font-size: 14px; line-height: 1.5; }}\n\
      @media (prefers-color-scheme: dark) {{ body {{ background: #0a0a0a; color: #fafafa; }} main {{ background: #171717; border-color: #262626; }} p {{ color: #a3a3a3; }} }}\n\
    </style>\n\
  </head>\n\
  <body>\n\
    <main>\n\
      <h1>{heading}</h1>\n\
      <p>This site is closed right now by Superfocus Clone. Open the app to unlock it for 5 minutes or tell your coach why.</p>\n\
    </main>\n\
  </body>\n\
</html>\n"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| value.to_string()).collect()
    }

    #[test]
    fn extracts_bare_hostnames_from_urls_and_input() {
        assert_eq!(normalize_website("x.com").as_deref(), Some("x.com"));
        assert_eq!(
            normalize_website("  https://www.X.com/home?ref=1 ").as_deref(),
            Some("x.com")
        );
        assert_eq!(normalize_website("http://mobile.x.com").as_deref(), Some("mobile.x.com"));
        assert_eq!(normalize_website("x.com.").as_deref(), Some("x.com"));
        assert_eq!(normalize_website(""), None);
        assert_eq!(normalize_website("localhost"), None);
        assert_eq!(normalize_website("not a site"), None);
        assert_eq!(normalize_website("ftp://x.com"), None);
        assert_eq!(normalize_website("javascript:alert(1)"), None);
    }

    #[test]
    fn matches_subdomains_but_not_lookalike_domains() {
        assert!(website_matches("x.com", "x.com"));
        assert!(website_matches("www.x.com", "x.com"));
        assert!(website_matches("mobile.x.com", "x.com"));
        assert!(!website_matches("notx.com", "x.com"));
        assert!(!website_matches("x.com", "mobile.x.com"));
    }

    #[test]
    fn deduplicates_and_sorts_websites() {
        assert_eq!(
            unique_websites(&list(&["www.x.com", "x.com", "https://youtube.com/watch", "bad"])),
            list(&["x.com", "youtube.com"])
        );
    }

    #[test]
    fn builds_hosts_lines_for_each_site_and_www_variant() {
        assert_eq!(
            hosts_block_lines(&list(&["x.com", "youtube.com"])),
            list(&[
                "0.0.0.0 x.com",
                "0.0.0.0 www.x.com",
                "0.0.0.0 youtube.com",
                "0.0.0.0 www.youtube.com",
            ])
        );
        assert!(hosts_block_lines(&[]).is_empty());
    }

    #[test]
    fn merges_a_managed_block_preserves_existing_entries_and_is_idempotent() {
        let existing = "127.0.0.1 localhost\n255.255.255.255 broadcasthost\n";
        let merged = merge_hosts_file(existing, &list(&["x.com"]));
        assert!(merged.contains("127.0.0.1 localhost"));
        assert!(merged.contains(HOSTS_BLOCK_START));
        assert!(merged.contains("0.0.0.0 x.com"));
        assert!(merged.contains(HOSTS_BLOCK_END));
        assert!(hosts_has_block(&merged));
        assert_eq!(merge_hosts_file(&merged, &list(&["x.com"])), merged);
        let replaced = merge_hosts_file(&merged, &list(&["youtube.com"]));
        assert!(!replaced.contains("0.0.0.0 x.com"));
        assert!(replaced.contains("0.0.0.0 youtube.com"));
    }

    #[test]
    fn strips_the_managed_block_and_restores_the_original_file() {
        let existing = "127.0.0.1 localhost\n";
        let merged = merge_hosts_file(existing, &list(&["x.com"]));
        assert_eq!(strip_hosts_block(&merged), existing);
        assert_eq!(strip_hosts_block("127.0.0.1 localhost\n"), "127.0.0.1 localhost\n");
        assert_eq!(merge_hosts_file(&merged, &[]), existing);
        assert_eq!(
            merge_hosts_file("", &list(&["x.com"])),
            format!("{HOSTS_BLOCK_START}\n0.0.0.0 x.com\n0.0.0.0 www.x.com\n{HOSTS_BLOCK_END}\n")
        );
    }

    #[test]
    fn reports_a_block_only_when_the_end_marker_follows_the_start_marker() {
        assert!(!hosts_has_block(&format!("{HOSTS_BLOCK_END}\n{HOSTS_BLOCK_START}\n")));
        assert!(hosts_has_block(&format!(
            "{HOSTS_BLOCK_START}\n0.0.0.0 x.com\n{HOSTS_BLOCK_END}\n"
        )));
    }

    #[test]
    fn drops_a_partial_managed_block_without_deleting_entries_before_it() {
        let partial = format!("127.0.0.1 localhost\n{HOSTS_BLOCK_START}\n0.0.0.0 x.com\n");
        assert_eq!(strip_hosts_block(&partial), "127.0.0.1 localhost\n");
        assert_eq!(
            merge_hosts_file(&partial, &list(&["youtube.com"])),
            format!(
                "127.0.0.1 localhost\n\n{HOSTS_BLOCK_START}\n0.0.0.0 youtube.com\n0.0.0.0 www.youtube.com\n{HOSTS_BLOCK_END}\n"
            )
        );
    }

    #[test]
    fn builds_redirect_rules_pointing_at_the_local_shield_page() {
        let rules = build_extension_rules(&list(&["x.com", "youtube.com"]), "http://127.0.0.1:4567/shield");
        let value = serde_json::to_value(&rules).unwrap();
        assert_eq!(
            value,
            serde_json::json!([
                {
                    "id": 1,
                    "priority": 1,
                    "action": { "type": "redirect", "redirect": { "url": "http://127.0.0.1:4567/shield?site=x.com" } },
                    "condition": { "requestDomains": ["x.com"], "resourceTypes": ["main_frame"] }
                },
                {
                    "id": 2,
                    "priority": 1,
                    "action": { "type": "redirect", "redirect": { "url": "http://127.0.0.1:4567/shield?site=youtube.com" } },
                    "condition": { "requestDomains": ["youtube.com"], "resourceTypes": ["main_frame"] }
                }
            ])
        );
    }

    #[test]
    fn generates_a_manifest_v3_extension_that_polls_the_local_config() {
        let files = build_extension_files(
            &list(&["x.com"]),
            "http://127.0.0.1:4567/blocked-sites.json",
            "http://127.0.0.1:4567/shield",
        );
        let manifest: serde_json::Value = serde_json::from_str(&files.manifest_json).unwrap();
        assert_eq!(manifest["manifest_version"], 3);
        assert_eq!(manifest["name"], "Superfocus Clone Website Blocking");
        assert_eq!(manifest["version"], "1.0.0");
        assert_eq!(manifest["background"]["service_worker"], "background.js");
        let permissions: Vec<&str> = manifest["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|value| value.as_str().unwrap())
            .collect();
        assert!(permissions.contains(&"declarativeNetRequest"));
        assert!(permissions.contains(&"alarms"));
        assert!(files.background_js.contains("const CONFIG_URL = \"http://127.0.0.1:4567/blocked-sites.json\";"));
        assert!(files.background_js.contains("\"url\":\"http://127.0.0.1:4567/shield?site=x.com\""));
        assert!(files.background_js.contains("periodInMinutes: 0.5"));
        assert!(files.background_js.contains("getDynamicRules"));
    }

    #[test]
    fn renders_a_shield_page_and_strips_markup_from_the_site_name() {
        let html = build_shield_page_html(Some("x.com"));
        assert!(html.contains("<h1>x.com is blocked</h1>"));
        assert!(html.contains("<title>x.com is blocked</title>"));
        let bare = build_shield_page_html(None);
        assert!(bare.contains("<h1>Distractions blocked</h1>"));
        let unsafe_site = build_shield_page_html(Some("<script>alert(\"x\")</script>"));
        assert!(!unsafe_site.contains("<script>"));
        assert!(unsafe_site.contains("scriptalert(x)/script is blocked"));
    }
}
