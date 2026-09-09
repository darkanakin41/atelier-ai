use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec};
use crate::AppError;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// Canonical skill content-hash — MUST match apps/backend/src/lib/skillHash.ts.
/// For each file sorted by rel_path: u64_LE(len(rel)) ‖ rel ‖ u64_LE(len(content)) ‖ content.
pub fn hash_skill_files(files: &[(String, Vec<u8>)]) -> String {
    let mut sorted: Vec<&(String, Vec<u8>)> = files.iter().collect();
    sorted.sort_by(|a, b| a.0.cmp(&b.0));
    let mut h = Sha256::new();
    for (rel, content) in sorted {
        h.update((rel.len() as u64).to_le_bytes());
        h.update(rel.as_bytes());
        h.update((content.len() as u64).to_le_bytes());
        h.update(content);
    }
    format!("{:x}", h.finalize())
}

#[derive(Serialize)]
pub struct LocalSkill {
    pub name: String,
    pub scope: String,
    pub description: String,
    pub hash: String,
    #[serde(rename = "pluginName")]
    pub plugin_name: Option<String>,
    #[serde(rename = "pluginMarketplace")]
    pub plugin_marketplace: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillFilePayload {
    pub rel_path: String,
    pub content: String,
    pub mode: Option<u32>,
}

/// Pulls the `description:` line out of YAML frontmatter; "" when missing.
pub fn parse_skill_description(md: &str) -> String {
    let mut lines = md.lines();
    if lines.next().map(|l| l.trim()) != Some("---") {
        return String::new();
    }
    for line in lines {
        let t = line.trim();
        if t == "---" {
            break;
        }
        if let Some(rest) = t.strip_prefix("description:") {
            return rest.trim().trim_matches('"').to_string();
        }
    }
    String::new()
}

fn skills_root(base: &Path) -> PathBuf {
    base.join(".claude").join("skills")
}

fn read_tree(dir: &Path) -> Vec<(String, Vec<u8>)> {
    fn walk(root: &Path, cur: &Path, out: &mut Vec<(String, Vec<u8>)>) {
        let Ok(entries) = std::fs::read_dir(cur) else { return };
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(root, &p, out);
            } else if let Ok(bytes) = std::fs::read(&p) {
                if let Ok(rel) = p.strip_prefix(root) {
                    out.push((rel.to_string_lossy().replace('\\', "/"), bytes));
                }
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out);
    out
}

fn enumerate_skills_in(root: &Path, scope: &str, plugin: Option<(&str, &str)>) -> Vec<LocalSkill> {
    let Ok(entries) = std::fs::read_dir(root) else { return vec![] };
    let mut skills = Vec::new();
    for e in entries.flatten() {
        let dir = e.path();
        if !dir.is_dir() {
            continue;
        }
        let name = e.file_name().to_string_lossy().to_string();
        let files = read_tree(&dir);
        if files.is_empty() {
            continue;
        }
        let description = files
            .iter()
            .find(|(rel, _)| rel == "SKILL.md")
            .map(|(_, b)| parse_skill_description(&String::from_utf8_lossy(b)))
            .unwrap_or_default();
        skills.push(LocalSkill {
            name,
            scope: scope.to_string(),
            description,
            hash: hash_skill_files(&files),
            plugin_name: plugin.map(|(name, _)| name.to_string()),
            plugin_marketplace: plugin.map(|(_, marketplace)| marketplace.to_string()),
        });
    }
    skills
}

fn enumerate_scope(base: &Path, scope: &str) -> Vec<LocalSkill> {
    enumerate_skills_in(&skills_root(base), scope, None)
}

#[derive(Deserialize)]
struct InstalledPluginEntry {
    #[serde(rename = "installPath")]
    install_path: String,
}

#[derive(Deserialize)]
struct InstalledPluginsFile {
    plugins: std::collections::HashMap<String, Vec<InstalledPluginEntry>>,
}

#[derive(Deserialize, Default)]
struct SettingsFile {
    #[serde(rename = "enabledPlugins", default)]
    enabled_plugins: std::collections::HashMap<String, bool>,
}

/// (skills dir, plugin name, marketplace) for every installed plugin whose
/// `enabledPlugins` entry in settings.json isn't explicitly `false` — absent
/// from that map means enabled (see settings.json where several installed
/// plugins carry no entry at all). Sorted by (plugin, marketplace, path) so
/// a skill name that collides across plugins resolves the same installed
/// plugin every time, rather than whichever `HashMap` iteration turned up
/// first.
fn plugin_skill_roots(home: &Path) -> Vec<(PathBuf, String, String)> {
    let installed_path = home.join(".claude").join("plugins").join("installed_plugins.json");
    let Ok(installed_raw) = std::fs::read_to_string(&installed_path) else { return vec![] };
    let Ok(installed) = serde_json::from_str::<InstalledPluginsFile>(&installed_raw) else { return vec![] };

    let settings_path = home.join(".claude").join("settings.json");
    let enabled_plugins = std::fs::read_to_string(&settings_path)
        .ok()
        .and_then(|raw| serde_json::from_str::<SettingsFile>(&raw).ok())
        .map(|s| s.enabled_plugins)
        .unwrap_or_default();

    let mut out = Vec::new();
    for (key, entries) in installed.plugins {
        if enabled_plugins.get(&key) == Some(&false) {
            continue;
        }
        let Some((plugin_name, marketplace)) = key.split_once('@') else { continue };
        for entry in entries {
            out.push((PathBuf::from(&entry.install_path).join("skills"), plugin_name.to_string(), marketplace.to_string()));
        }
    }
    out.sort_by(|a, b| (&a.1, &a.2, &a.0).cmp(&(&b.1, &b.2, &b.0)));
    out
}

fn enumerate_plugin_skills(home: &Path) -> Vec<LocalSkill> {
    plugin_skill_roots(home)
        .iter()
        .flat_map(|(root, name, marketplace)| enumerate_skills_in(root, "plugin", Some((name, marketplace))))
        .collect()
}

fn find_plugin_skill_dir(home: &Path, name: &str) -> Option<PathBuf> {
    plugin_skill_roots(home)
        .into_iter()
        .map(|(root, _, _)| root.join(name))
        .find(|dir| dir.is_dir())
}

fn home_dir() -> PathBuf {
    dirs::home_dir().unwrap_or_else(|| PathBuf::from("."))
}

fn local_skill_dir(folder: &str, scope: &str, name: &str) -> PathBuf {
    if scope == "plugin" {
        return find_plugin_skill_dir(&home_dir(), name).unwrap_or_default();
    }
    let base = if scope == "user" { home_dir() } else { PathBuf::from(folder) };
    skills_root(&base).join(name)
}

/// Absolute local path to a skill's directory — used by the frontend to open
/// a skill in the default editor or reveal it in the file manager. Remote
/// skills have no local path, so callers gate this on `!remoteHost`.
#[tauri::command]
pub fn skill_path(folder: String, scope: String, name: String) -> Result<String, AppError> {
    if scope == "plugin" {
        return find_plugin_skill_dir(&home_dir(), &name)
            .map(|dir| dir.to_string_lossy().to_string())
            .ok_or_else(|| AppError::new("not_found", "plugin skill not found"));
    }
    Ok(local_skill_dir(&folder, &scope, &name).to_string_lossy().to_string())
}

#[tauri::command]
pub async fn read_local_skills(folder: String) -> Vec<LocalSkill> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = home_dir();
        let mut out = enumerate_scope(&home, "user");
        out.extend(enumerate_scope(Path::new(&folder), "project"));
        out.extend(enumerate_plugin_skills(&home));
        out
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn read_local_skill_tree(folder: String, scope: String, name: String) -> Result<Vec<SkillFilePayload>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = local_skill_dir(&folder, &scope, &name);
        let files = read_tree(&dir);
        if files.is_empty() {
            return Err(AppError::io(std::io::Error::new(std::io::ErrorKind::NotFound, "skill not found")));
        }
        Ok(files.into_iter().map(|(rel_path, bytes)| SkillFilePayload {
            rel_path, content: STANDARD.encode(bytes), mode: None,
        }).collect())
    })
    .await
    .map_err(AppError::io)?
}

#[tauri::command]
pub async fn write_local_skill_tree(folder: String, scope: String, name: String, files: Vec<SkillFilePayload>) -> Result<(), AppError> {
    if scope == "plugin" {
        return Err(AppError::new("read_only", "plugin skills are managed by the plugin, not editable here"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dir = local_skill_dir(&folder, &scope, &name);
        let _ = std::fs::remove_dir_all(&dir);
        for f in files {
            let bytes = STANDARD.decode(&f.content).map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::InvalidData, e)))?;
            let target = dir.join(&f.rel_path);
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent).map_err(AppError::io)?;
            }
            std::fs::write(&target, bytes).map_err(AppError::io)?;
        }
        Ok(())
    })
    .await
    .map_err(AppError::io)?
}

pub(crate) fn ssh_run(host: &str, remote_cmd: &str) -> Result<Vec<u8>, AppError> {
    let output = ssh_exec(host, remote_cmd).output().map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok(output.stdout)
}

fn skill_dir(base_expr: &str, name: &str) -> String {
    format!("{base}/.claude/skills/{name}", base = base_expr, name = shell_quote(name))
}

fn remote_read_tree_cmd(base_expr: &str, name: &str) -> String {
    format!("cd {} 2>/dev/null && tar cf - . | base64 -w0", skill_dir(base_expr, name))
}

fn remote_read_tree(host: &str, base_expr: &str, name: &str) -> Result<Vec<(String, Vec<u8>)>, AppError> {
    let cmd = remote_read_tree_cmd(base_expr, name);
    let stdout = ssh_run(host, &cmd)?;
    let tar_bytes = STANDARD.decode(String::from_utf8_lossy(&stdout).trim().as_bytes())
        .map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::InvalidData, e)))?;
    let mut archive = tar::Archive::new(std::io::Cursor::new(tar_bytes));
    let mut out = Vec::new();
    for entry in archive.entries().map_err(AppError::io)? {
        let mut entry = entry.map_err(AppError::io)?;
        if entry.header().entry_type().is_dir() { continue; }
        let rel = entry.path().map_err(AppError::io)?.to_string_lossy().trim_start_matches("./").replace('\\', "/");
        let mut buf = Vec::new();
        std::io::Read::read_to_end(&mut entry, &mut buf).map_err(AppError::io)?;
        out.push((rel, buf));
    }
    Ok(out)
}

#[tauri::command]
pub async fn read_remote_skills(host: String, folder: String) -> Result<Vec<LocalSkill>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::new();
        for (base_expr, scope) in [("$HOME".to_string(), "user"), (remote_path_arg(&folder), "project")] {
            let cmd = format!(
                "for d in {base}/.claude/skills/*/; do [ -d \"$d\" ] || continue; basename \"$d\"; done",
                base = base_expr,
            );
            let stdout = match ssh_run(&host, &cmd) { Ok(o) => o, Err(_) => continue };
            for name in String::from_utf8_lossy(&stdout).lines() {
                let name = name.trim();
                if name.is_empty() { continue; }
                let files = remote_read_tree(&host, &base_expr, name)?;
                if files.is_empty() { continue; }
                let description = files.iter()
                    .find(|(rel, _)| rel == "SKILL.md")
                    .map(|(_, b)| parse_skill_description(&String::from_utf8_lossy(b)))
                    .unwrap_or_default();
                out.push(LocalSkill {
                    name: name.to_string(),
                    scope: scope.to_string(),
                    description,
                    hash: hash_skill_files(&files),
                    plugin_name: None,
                    plugin_marketplace: None,
                });
            }
        }
        Ok(out)
    })
    .await
    .map_err(AppError::io)?
}

#[tauri::command]
pub async fn read_remote_skill_tree(host: String, folder: String, scope: String, name: String) -> Result<Vec<SkillFilePayload>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let base_expr = if scope == "user" { "$HOME".to_string() } else { remote_path_arg(&folder) };
        let files = remote_read_tree(&host, &base_expr, &name)?;
        Ok(files.into_iter().map(|(rel_path, bytes)| SkillFilePayload {
            rel_path, content: STANDARD.encode(bytes), mode: None,
        }).collect())
    })
    .await
    .map_err(AppError::io)?
}

#[tauri::command]
pub async fn write_remote_skill_tree(host: String, folder: String, scope: String, name: String, files: Vec<SkillFilePayload>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let base_expr = if scope == "user" { "$HOME".to_string() } else { remote_path_arg(&folder) };
        let mut builder = tar::Builder::new(Vec::new());
        for f in &files {
            let bytes = STANDARD.decode(&f.content)
                .map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::InvalidData, e)))?;
            let mut header = tar::Header::new_gnu();
            header.set_size(bytes.len() as u64);
            header.set_mode(f.mode.unwrap_or(0o644));
            header.set_cksum();
            builder.append_data(&mut header, &f.rel_path, std::io::Cursor::new(bytes)).map_err(AppError::io)?;
        }
        let tar_bytes = builder.into_inner().map_err(AppError::io)?;
        let b64 = STANDARD.encode(&tar_bytes);
        let dir = skill_dir(&base_expr, &name);
        let remote_cmd = format!("rm -rf {dir} && mkdir -p {dir} && base64 -d | tar xf - -C {dir}", dir = dir);
        let mut child = ssh_exec(&host, &remote_cmd)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn().map_err(AppError::io)?;
        use std::io::Write;
        child.stdin.take().unwrap().write_all(b64.as_bytes()).map_err(AppError::io)?;
        let output = child.wait_with_output().map_err(AppError::io)?;
        check_ssh_output(&output).map_err(AppError::ssh)?;
        Ok(())
    })
    .await
    .map_err(AppError::io)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    const VECTOR: &str =
        include_str!("../../../../../packages/shared/src/fixtures/skillHashVector.json");

    #[test]
    fn matches_shared_fixture_vector() {
        let v: Value = serde_json::from_str(VECTOR).unwrap();
        let files: Vec<(String, Vec<u8>)> = v["files"].as_array().unwrap().iter().map(|f| {
            let rel = f["relPath"].as_str().unwrap().to_string();
            let content = STANDARD.decode(f["content"].as_str().unwrap()).unwrap();
            (rel, content)
        }).collect();
        assert_eq!(hash_skill_files(&files), v["expectedHash"].as_str().unwrap());
    }

    #[test]
    fn is_order_independent() {
        let a = vec![("a.md".to_string(), b"x".to_vec()), ("b.md".to_string(), b"y".to_vec())];
        let mut b = a.clone();
        b.reverse();
        assert_eq!(hash_skill_files(&a), hash_skill_files(&b));
    }

    #[test]
    fn parses_description_from_frontmatter() {
        let md = "---\nname: pdf-tools\ndescription: Extract & fill PDF forms\n---\nbody\n";
        assert_eq!(parse_skill_description(md), "Extract & fill PDF forms");
    }

    #[test]
    fn returns_empty_description_when_absent() {
        assert_eq!(parse_skill_description("no frontmatter here"), "");
    }

    #[test]
    fn local_skill_dir_uses_home_for_user_scope() {
        let dir = local_skill_dir("/proj", "user", "pdf-tools");
        assert_eq!(dir, home_dir().join(".claude").join("skills").join("pdf-tools"));
    }

    #[test]
    fn local_skill_dir_uses_folder_for_project_scope() {
        let dir = local_skill_dir("/proj", "project", "pdf-tools");
        assert_eq!(dir, PathBuf::from("/proj").join(".claude").join("skills").join("pdf-tools"));
    }

    #[test]
    fn skill_dir_quotes_a_plain_name() {
        assert_eq!(skill_dir("$HOME", "pdf-tools"), "$HOME/.claude/skills/'pdf-tools'");
    }

    #[test]
    fn skill_dir_escapes_a_name_with_a_single_quote() {
        assert_eq!(skill_dir("$HOME", "it's-a-skill"), "$HOME/.claude/skills/'it'\\''s-a-skill'");
    }

    #[test]
    fn remote_read_tree_cmd_wraps_the_quoted_dir() {
        assert_eq!(
            remote_read_tree_cmd("$HOME", "it's-a-skill"),
            "cd $HOME/.claude/skills/'it'\\''s-a-skill' 2>/dev/null && tar cf - . | base64 -w0"
        );
    }

    #[test]
    fn skill_file_payload_serializes_camelcase() {
        let p = SkillFilePayload { rel_path: "SKILL.md".into(), content: "aGk=".into(), mode: None };
        let json = serde_json::to_string(&p).unwrap();
        assert!(json.contains("\"relPath\""), "expected camelCase relPath, got {json}");
        assert!(!json.contains("rel_path"), "should not contain snake_case rel_path: {json}");
    }

    fn fake_home(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("atelier-skills-test-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_installed_plugins(home: &Path, install_path: &Path, keys: &[&str]) {
        let dir = home.join(".claude").join("plugins");
        std::fs::create_dir_all(&dir).unwrap();
        let plugins: std::collections::HashMap<&str, Value> = keys.iter().map(|k| {
            (*k, serde_json::json!([{ "installPath": install_path.to_string_lossy() }]))
        }).collect();
        let body = serde_json::json!({ "version": 2, "plugins": plugins });
        std::fs::write(dir.join("installed_plugins.json"), serde_json::to_string(&body).unwrap()).unwrap();
    }

    fn write_settings(home: &Path, enabled_plugins: &Value) {
        let body = serde_json::json!({ "enabledPlugins": enabled_plugins });
        std::fs::write(home.join(".claude").join("settings.json"), serde_json::to_string(&body).unwrap()).unwrap();
    }

    fn write_plugin_skill(install_path: &Path, name: &str, description: &str) {
        let dir = install_path.join("skills").join(name);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("SKILL.md"), format!("---\ndescription: {description}\n---\nbody\n")).unwrap();
    }

    #[test]
    fn plugin_skill_roots_excludes_explicitly_disabled_plugins() {
        let home = fake_home("roots-disabled");
        let install_path = home.join("plugin-cache").join("foo");
        write_installed_plugins(&home, &install_path, &["foo@dark-tools"]);
        write_settings(&home, &serde_json::json!({ "foo@dark-tools": false }));

        assert!(plugin_skill_roots(&home).is_empty());
    }

    #[test]
    fn plugin_skill_roots_treats_absent_settings_entry_as_enabled() {
        let home = fake_home("roots-absent");
        let install_path = home.join("plugin-cache").join("foo");
        write_installed_plugins(&home, &install_path, &["foo@dark-tools"]);
        write_settings(&home, &serde_json::json!({ "other@dark-tools": true }));

        let roots = plugin_skill_roots(&home);
        assert_eq!(roots.len(), 1);
        assert_eq!(roots[0].0, install_path.join("skills"));
        assert_eq!(roots[0].1, "foo");
        assert_eq!(roots[0].2, "dark-tools");
    }

    #[test]
    fn plugin_skill_roots_returns_empty_when_installed_plugins_missing() {
        let home = fake_home("roots-missing-file");
        assert!(plugin_skill_roots(&home).is_empty());
    }

    #[test]
    fn plugin_skill_roots_sorts_deterministically_by_plugin_then_marketplace() {
        let home = fake_home("roots-sorted");
        let dir = home.join(".claude").join("plugins");
        std::fs::create_dir_all(&dir).unwrap();
        let body = serde_json::json!({
            "version": 2,
            "plugins": {
                "zeta@dark-tools": [{ "installPath": home.join("plugin-cache").join("zeta").to_string_lossy() }],
                "alpha@other-market": [{ "installPath": home.join("plugin-cache").join("alpha").to_string_lossy() }],
                "alpha@dark-tools": [{ "installPath": home.join("plugin-cache").join("alpha2").to_string_lossy() }],
            },
        });
        std::fs::write(dir.join("installed_plugins.json"), serde_json::to_string(&body).unwrap()).unwrap();

        let roots = plugin_skill_roots(&home);
        let names: Vec<(&str, &str)> = roots.iter().map(|(_, n, m)| (n.as_str(), m.as_str())).collect();
        assert_eq!(names, vec![("alpha", "dark-tools"), ("alpha", "other-market"), ("zeta", "dark-tools")]);
    }

    #[test]
    fn enumerate_plugin_skills_tags_scope_name_and_marketplace() {
        let home = fake_home("enumerate");
        let install_path = home.join("plugin-cache").join("capture-note");
        write_installed_plugins(&home, &install_path, &["capture-note@dark-tools"]);
        write_plugin_skill(&install_path, "capture-note", "Save a note");

        let skills = enumerate_plugin_skills(&home);
        assert_eq!(skills.len(), 1);
        assert_eq!(skills[0].name, "capture-note");
        assert_eq!(skills[0].scope, "plugin");
        assert_eq!(skills[0].description, "Save a note");
        assert_eq!(skills[0].plugin_name.as_deref(), Some("capture-note"));
        assert_eq!(skills[0].plugin_marketplace.as_deref(), Some("dark-tools"));
    }

    #[test]
    fn find_plugin_skill_dir_locates_an_installed_skill() {
        let home = fake_home("find-hit");
        let install_path = home.join("plugin-cache").join("capture-note");
        write_installed_plugins(&home, &install_path, &["capture-note@dark-tools"]);
        write_plugin_skill(&install_path, "capture-note", "Save a note");

        assert_eq!(find_plugin_skill_dir(&home, "capture-note"), Some(install_path.join("skills").join("capture-note")));
    }

    #[test]
    fn find_plugin_skill_dir_returns_none_when_absent() {
        let home = fake_home("find-miss");
        assert_eq!(find_plugin_skill_dir(&home, "does-not-exist"), None);
    }

    #[tokio::test]
    async fn write_local_skill_tree_rejects_plugin_scope() {
        let err = write_local_skill_tree("/proj".into(), "plugin".into(), "capture-note".into(), vec![])
            .await
            .unwrap_err();
        assert_eq!(err.code, "read_only");
    }
}
