use std::fs;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::claude_config_dir::{local_credentials_path, remote_credentials_path};
use super::usage::{cat_forcing_newline, ssh_capture};

/// Undocumented endpoint the Claude Code CLI itself calls to render its own
/// rate-limit status. No public spec — degrade to `Unavailable` on anything
/// unexpected rather than surfacing a hard error, since this can change or
/// disappear without notice.
const OAUTH_USAGE_URL: &str = "https://api.anthropic.com/api/oauth/usage";
const OAUTH_BETA_HEADER: &str = "oauth-2025-04-20";
/// Claude Code sends its own version here; the endpoint 403s without a
/// `claude-code/*` user agent at all, but does not appear to validate the
/// version number itself.
const CLAUDE_CODE_USER_AGENT: &str = "claude-code/2.1.0";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RateLimitWindow {
    pub percent: Option<f64>,
    pub resets_at: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", tag = "status")]
pub enum RateLimitStatus {
    #[serde(rename = "available", rename_all = "camelCase")]
    Available { five_hour: Option<RateLimitWindow>, seven_day: Option<RateLimitWindow> },
    #[serde(rename = "unavailable")]
    Unavailable { reason: String },
}

fn unavailable(reason: impl Into<String>) -> RateLimitStatus {
    RateLimitStatus::Unavailable { reason: reason.into() }
}

/// `resets_at` has been observed as both an ISO-8601 string and a bare epoch
/// number depending on caller — normalize either shape to a string so the
/// frontend has one type to render.
#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "snake_case")]
struct RawUsageWindow {
    utilization: Option<f64>,
    resets_at: Option<Value>,
}

impl From<RawUsageWindow> for RateLimitWindow {
    fn from(raw: RawUsageWindow) -> Self {
        RateLimitWindow {
            percent: raw.utilization,
            resets_at: raw.resets_at.map(|v| match v {
                Value::String(s) => s,
                other => other.to_string(),
            }),
        }
    }
}

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "snake_case")]
struct RawUsageResponse {
    five_hour: Option<RawUsageWindow>,
    seven_day: Option<RawUsageWindow>,
}

/// Extract the OAuth access token Claude Code itself stores after `claude
/// login`. Returns `None` for API-key-only setups (no `claudeAiOauth` key) or
/// unparseable/missing files — both are ordinary, not error, states here.
fn extract_oauth_token(credentials_json: &str) -> Option<String> {
    let v: Value = serde_json::from_str(credentials_json).ok()?;
    v["claudeAiOauth"]["accessToken"].as_str().map(str::to_string)
}

/// Pure parse of the HTTP response, split out from `fetch_oauth_usage` so the
/// success/malformed/non-2xx branches are unit-testable without a network
/// call.
fn parse_usage_response(status: u16, body: &str) -> RateLimitStatus {
    if !(200..300).contains(&status) {
        return unavailable(format!("http {status}"));
    }
    match serde_json::from_str::<RawUsageResponse>(body) {
        Ok(raw) => RateLimitStatus::Available {
            five_hour: raw.five_hour.map(Into::into),
            seven_day: raw.seven_day.map(Into::into),
        },
        Err(e) => unavailable(e.to_string()),
    }
}

fn fetch_oauth_usage(token: &str) -> RateLimitStatus {
    let client = match reqwest::blocking::Client::builder().timeout(REQUEST_TIMEOUT).build() {
        Ok(c) => c,
        Err(e) => return unavailable(e.to_string()),
    };
    let response = client
        .get(OAUTH_USAGE_URL)
        .bearer_auth(token)
        .header("anthropic-beta", OAUTH_BETA_HEADER)
        .header(reqwest::header::USER_AGENT, CLAUDE_CODE_USER_AGENT)
        .send();
    let response = match response {
        Ok(r) => r,
        Err(e) => return unavailable(e.to_string()),
    };
    let status = response.status().as_u16();
    match response.text() {
        Ok(body) => parse_usage_response(status, &body),
        Err(e) => unavailable(e.to_string()),
    }
}

fn rate_limits_for_credentials_content(content: Option<String>, missing_reason: &str) -> RateLimitStatus {
    let Some(content) = content else {
        return unavailable(missing_reason);
    };
    match extract_oauth_token(&content) {
        Some(token) => fetch_oauth_usage(&token),
        None => unavailable("no OAuth access token in credentials (API key only?)"),
    }
}

#[tauri::command]
pub async fn read_local_rate_limits(config_dir: Option<String>) -> Result<RateLimitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let content = fs::read_to_string(local_credentials_path(config_dir.as_deref())).ok();
        rate_limits_for_credentials_content(content, "no local OAuth credentials file")
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn read_remote_rate_limits(host: String, config_dir: Option<String>) -> Result<RateLimitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = remote_credentials_path(config_dir.as_deref());
        let content = ssh_capture(&host, &cat_forcing_newline(&path), None).ok();
        rate_limits_for_credentials_content(content, "no remote OAuth credentials file")
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_token_from_valid_credentials() {
        let json = r#"{"claudeAiOauth":{"accessToken":"sk-ant-oat01-abc","refreshToken":"r","expiresAt":123}}"#;
        assert_eq!(extract_oauth_token(json), Some("sk-ant-oat01-abc".to_string()));
    }

    #[test]
    fn no_token_when_api_key_only() {
        assert_eq!(extract_oauth_token("{}"), None);
        assert_eq!(extract_oauth_token(r#"{"claudeAiOauth":{}}"#), None);
    }

    #[test]
    fn no_token_when_credentials_unparseable() {
        assert_eq!(extract_oauth_token("not json"), None);
    }

    #[test]
    fn parses_successful_response_with_both_windows() {
        let body = r#"{
            "five_hour": {"utilization": 42.5, "resets_at": "2026-07-23T18:00:00Z"},
            "seven_day": {"utilization": 10.0, "resets_at": "2026-07-28T00:00:00Z"}
        }"#;
        let status = parse_usage_response(200, body);
        assert_eq!(
            status,
            RateLimitStatus::Available {
                five_hour: Some(RateLimitWindow {
                    percent: Some(42.5),
                    resets_at: Some("2026-07-23T18:00:00Z".to_string()),
                }),
                seven_day: Some(RateLimitWindow {
                    percent: Some(10.0),
                    resets_at: Some("2026-07-28T00:00:00Z".to_string()),
                }),
            }
        );
    }

    #[test]
    fn normalizes_numeric_resets_at_to_a_string() {
        let body = r#"{"five_hour": {"utilization": 5.0, "resets_at": 1785000000}}"#;
        let status = parse_usage_response(200, body);
        let RateLimitStatus::Available { five_hour, .. } = status else {
            panic!("expected Available");
        };
        assert_eq!(five_hour.unwrap().resets_at, Some("1785000000".to_string()));
    }

    #[test]
    fn missing_windows_are_none_not_an_error() {
        let status = parse_usage_response(200, "{}");
        assert_eq!(status, RateLimitStatus::Available { five_hour: None, seven_day: None });
    }

    #[test]
    fn non_2xx_status_is_unavailable() {
        let status = parse_usage_response(401, r#"{"error":"unauthorized"}"#);
        assert_eq!(status, unavailable("http 401"));
    }

    #[test]
    fn malformed_json_on_200_is_unavailable_not_a_panic() {
        let status = parse_usage_response(200, "not json");
        assert!(matches!(status, RateLimitStatus::Unavailable { .. }));
    }

    #[test]
    fn missing_credentials_file_is_unavailable() {
        let status = rate_limits_for_credentials_content(None, "no local OAuth credentials file");
        assert_eq!(status, unavailable("no local OAuth credentials file"));
    }

    #[test]
    fn credentials_without_oauth_token_is_unavailable() {
        let status = rate_limits_for_credentials_content(Some("{}".to_string()), "unused");
        assert_eq!(status, unavailable("no OAuth access token in credentials (API key only?)"));
    }
}
