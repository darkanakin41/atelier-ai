use crate::commands::ssh::ssh_command;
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

fn enumerate_scope(base: &Path, scope: &str) -> Vec<LocalSkill> {
    let root = skills_root(base);
    let Ok(entries) = std::fs::read_dir(&root) else { return vec![] };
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
        });
    }
    skills
}

fn home_dir() -> PathBuf {
    dirs::home_dir().unwrap_or_else(|| PathBuf::from("."))
}

#[tauri::command]
pub async fn read_local_skills(folder: String) -> Vec<LocalSkill> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = enumerate_scope(&home_dir(), "user");
        out.extend(enumerate_scope(Path::new(&folder), "project"));
        out
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn read_local_skill_tree(folder: String, scope: String, name: String) -> Result<Vec<SkillFilePayload>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = if scope == "user" { home_dir() } else { PathBuf::from(&folder) };
        let dir = skills_root(&base).join(&name);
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
    tauri::async_runtime::spawn_blocking(move || {
        let base = if scope == "user" { home_dir() } else { PathBuf::from(&folder) };
        let dir = skills_root(&base).join(&name);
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
    let output = ssh_command()
        .args(["-o", "ConnectTimeout=5", "-o", "BatchMode=no",
               "-o", "StrictHostKeyChecking=accept-new", "--", host, remote_cmd])
        .output()
        .map_err(AppError::io)?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(AppError::ssh(if stderr.is_empty() {
            format!("ssh exited with status {}", output.status)
        } else { stderr }));
    }
    Ok(output.stdout)
}

fn remote_read_tree(host: &str, base_expr: &str, name: &str) -> Result<Vec<(String, Vec<u8>)>, AppError> {
    let cmd = format!(
        "cd {base}/.claude/skills/'{name}' 2>/dev/null && tar cf - . | base64 -w0",
        base = base_expr, name = name.replace('\'', "'\\''"),
    );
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
        let safe = folder.replace('\'', "'\\''");
        let mut out = Vec::new();
        for (base_expr, scope) in [("$HOME".to_string(), "user"), (format!("'{}'", safe), "project")] {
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
        let safe = folder.replace('\'', "'\\''");
        let base_expr = if scope == "user" { "$HOME".to_string() } else { format!("'{}'", safe) };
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
        let safe = folder.replace('\'', "'\\''");
        let base_expr = if scope == "user" { "$HOME".to_string() } else { format!("'{}'", safe) };
        let safe_name = name.replace('\'', "'\\''");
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
        let dir = format!("{base}/.claude/skills/'{name}'", base = base_expr, name = safe_name);
        let remote_cmd = format!("rm -rf {dir} && mkdir -p {dir} && base64 -d | tar xf - -C {dir}", dir = dir);
        let mut child = ssh_command()
            .args(["-o", "ConnectTimeout=5", "-o", "BatchMode=no",
                   "-o", "StrictHostKeyChecking=accept-new", "--", &host, &remote_cmd])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn().map_err(AppError::io)?;
        use std::io::Write;
        child.stdin.take().unwrap().write_all(b64.as_bytes()).map_err(AppError::io)?;
        let output = child.wait_with_output().map_err(AppError::io)?;
        if !output.status.success() {
            return Err(AppError::ssh(String::from_utf8_lossy(&output.stderr).trim().to_string()));
        }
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
    fn skill_file_payload_serializes_camelcase() {
        let p = SkillFilePayload { rel_path: "SKILL.md".into(), content: "aGk=".into(), mode: None };
        let json = serde_json::to_string(&p).unwrap();
        assert!(json.contains("\"relPath\""), "expected camelCase relPath, got {json}");
        assert!(!json.contains("rel_path"), "should not contain snake_case rel_path: {json}");
    }
}
