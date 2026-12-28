use crate::commands::git_machine::{run_locally, Reply};
use crate::commands::ssh::{remote_path_arg, shell_quote};
use crate::AppError;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

// Each changed file shows its full content hash, so a changed binary file needs no more than its header line.
const DIFF: [&str; 11] = [
    "-c", "diff.relative=false", "-c", "diff.autoRefreshIndex=true", "diff", "--full-index", "--no-color", "--no-ext-diff",
    "--no-textconv", "--no-renames", "--submodule=diff",
];
const UNTRACKED: [&str; 4] = ["ls-files", "-o", "--exclude-standard", "-z"];
/// What a repository without a commit is compared with.
const EMPTY_TREE: [&str; 4] = ["hash-object", "-t", "tree", "--stdin"];

/// Prints the name of each file, its link target or whether it can be executed, and the hashes of their contents.
const DESCRIBE_FILES: &str = r#"for f do shift; printf '%s\n' "$f"; if [ -L "$f" ]; then readlink "$f"; elif [ -f "$f" ]; then [ ! -x "$f" ] || echo x; set -- "$@" "$f"; fi; done; [ $# -eq 0 ] || exec git hash-object --no-filters -- "$@""#;

/// A pipe only reports its last command, so a failure before it goes through descriptor 3.
pub(crate) fn work_state_script(dir: &str) -> String {
    format!(
        "( top=$(git -C {} rev-parse --show-toplevel) && cd \"$top\" && base=$(git rev-parse -q --verify HEAD || git {}) && \
         {{ [ -z \"$({{ {{ {{ echo \"$base\"; git {} \"$base\" -- && git {} | xargs -0 sh -c {} sh; }} || echo failed >&3; }} \
         | git hash-object --stdin >&4; }} 3>&1)\" ]; }} 4>&1 )",
        remote_path_arg(dir),
        EMPTY_TREE.join(" "),
        DIFF.join(" "),
        UNTRACKED.join(" "),
        shell_quote(DESCRIBE_FILES),
    )
}

pub(crate) fn local_work_state(dir: &str) -> Result<(Reply, String), AppError> {
    let hash = hash_work(dir)?;
    Ok((Reply { code: i32::from(hash.is_none()), out: hash.unwrap_or_default().into_bytes() }, String::new()))
}

fn hash_work(dir: &str) -> Result<Option<String>, AppError> {
    let git = |dir: &str, args: &[&str]| -> Result<Option<Vec<u8>>, AppError> {
        let output = run_locally(dir, args)?;
        Ok(output.status.success().then_some(output.stdout))
    };
    let line = |out: Vec<u8>| String::from_utf8_lossy(&out).trim_end_matches(['\n', '\r']).to_string();

    let Some(top) = git(dir, &["rev-parse", "--show-toplevel"])?.map(line) else { return Ok(None) };
    let head = git(&top, &["rev-parse", "-q", "--verify", "HEAD"])?;
    let Some(base) = head.map_or_else(|| git(&top, &EMPTY_TREE), |head| Ok(Some(head)))?.map(line) else { return Ok(None) };
    let Some(changes) = git(&top, &[&DIFF[..], &[&base, "--"]].concat())? else { return Ok(None) };
    let Some(untracked) = git(&top, &UNTRACKED)? else { return Ok(None) };

    let mut hasher = Sha256::new();
    hasher.update(format!("{base}\n{}\n", changes.len()));
    hasher.update(&changes);
    for name in untracked.split(|byte| *byte == 0).filter(|name| !name.is_empty()) {
        hasher.update(name);
        if hash_file(&Path::new(&top).join(path_of(name)), &mut hasher).is_err() {
            return Ok(None);
        }
    }
    Ok(Some(format!("{:x}", hasher.finalize())))
}

fn hash_file(path: &Path, hasher: &mut Sha256) -> std::io::Result<()> {
    let metadata = std::fs::symlink_metadata(path)?;
    if metadata.is_symlink() {
        hasher.update([0, b'l']);
        hasher.update(std::fs::read_link(path)?.as_os_str().as_encoded_bytes());
    } else if metadata.is_file() {
        hasher.update([0, if is_executable(&metadata) { b'x' } else { b'f' }]);
        let mut content = Sha256::new();
        std::io::copy(&mut std::fs::File::open(path)?, &mut content)?;
        hasher.update(content.finalize());
    }
    hasher.update([0]);
    Ok(())
}

#[cfg(unix)]
fn is_executable(metadata: &std::fs::Metadata) -> bool {
    std::os::unix::fs::PermissionsExt::mode(&metadata.permissions()) & 0o111 != 0
}

#[cfg(not(unix))]
fn is_executable(_metadata: &std::fs::Metadata) -> bool {
    false
}

#[cfg(unix)]
fn path_of(name: &[u8]) -> PathBuf {
    <std::ffi::OsStr as std::os::unix::ffi::OsStrExt>::from_bytes(name).into()
}

#[cfg(not(unix))]
fn path_of(name: &[u8]) -> PathBuf {
    String::from_utf8_lossy(name).into_owned().into()
}

#[cfg(test)]
mod tests {
    use crate::commands::git_machine::{Ask, GitMachine, ThisMachine};
    use crate::commands::git_test_support::{commit_test_files, diff_test_repo, run_git, unique_test_dir};
    use std::path::Path;

    fn machines() -> Vec<Box<dyn GitMachine>> {
        vec![
            Box::new(ThisMachine),
            #[cfg(unix)]
            Box::new(crate::commands::git_machine::ScriptsRunHere),
        ]
    }

    fn state(machine: &dyn GitMachine, dir: &Path) -> Option<String> {
        machine.ask(&[Ask::WorkState(dir.to_str().unwrap().to_string())]).unwrap().0[0].text_if_ok()
    }

    #[test]
    fn changes_with_the_commit_and_the_uncommitted_content_only() {
        for machine in machines() {
            let dir = diff_test_repo("work-state");
            commit_test_files(&dir, &[(".gitignore", "*.log\n"), ("sub/kept.txt", "a\n")]);
            let mut seen = vec![state(&*machine, &dir).unwrap()];
            let mut expect_new = |what: &str| {
                let now = state(&*machine, &dir).unwrap();
                assert!(!seen.contains(&now), "{what}");
                assert_eq!(state(&*machine, &dir.join("sub")).as_ref(), Some(&now), "{what}, from a subfolder");
                seen.push(now);
            };
            std::fs::write(dir.join("tracked.txt"), "line one\nline 222\n").unwrap();
            expect_new("a tracked file");
            std::fs::write(dir.join("tracked.txt"), "line one\nline 333\n").unwrap();
            expect_new("the same size");
            std::fs::write(dir.join("it's new.bin"), [0, 159, 1]).unwrap();
            expect_new("an untracked file");
            std::fs::write(dir.join("it's new.bin"), [0, 159, 2]).unwrap();
            expect_new("an untracked file of the same size");
            std::fs::remove_file(dir.join("sub/kept.txt")).unwrap();
            std::fs::write(dir.join("sub/other.txt"), "").unwrap();
            expect_new("a removed file");

            let before = seen.last().cloned();
            std::fs::write(dir.join("ignored.log"), "x").unwrap();
            assert_eq!(state(&*machine, &dir), before, "an ignored file");
            run_git(&dir, &["add", "tracked.txt"]);
            assert_eq!(state(&*machine, &dir), before, "a staged change of a tracked file");
            std::fs::write(dir.join(".git/index.lock"), "").unwrap();
            assert_eq!(state(&*machine, &dir), before, "while something else holds the index");
            std::fs::remove_file(dir.join(".git/index.lock")).unwrap();

            commit_test_files(&dir, &[("tracked.txt", "line one\nline 333\n")]);
            assert_ne!(state(&*machine, &dir), before, "a commit");
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn a_changed_binary_file_counts_even_at_the_same_size() {
        for machine in machines() {
            let dir = diff_test_repo("work-state-binary");
            std::fs::write(dir.join("tracked.txt"), [0, 1]).unwrap();
            let before = state(&*machine, &dir).unwrap();
            std::fs::write(dir.join("tracked.txt"), [0, 2]).unwrap();
            assert_ne!(state(&*machine, &dir).unwrap(), before);
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn reads_a_repository_without_a_commit_and_during_a_conflict() {
        for machine in machines() {
            let dir = unique_test_dir("work-state-unborn");
            run_git(&dir, &["init", "-q"]);
            let empty = state(&*machine, &dir).unwrap();
            std::fs::write(dir.join("a.txt"), "a").unwrap();
            run_git(&dir, &["add", "a.txt"]);
            let added = state(&*machine, &dir).unwrap();
            assert_ne!(added, empty);
            std::fs::remove_dir_all(&dir).ok();

            let dir = diff_test_repo("work-state-conflict");
            let blob = git2::Repository::open(&dir).unwrap().blob(b"theirs\n").unwrap();
            let repo = git2::Repository::open(&dir).unwrap();
            let mut index = repo.index().unwrap();
            let mut entry = index.get_path(Path::new("tracked.txt"), 0).unwrap();
            index.remove_path(Path::new("tracked.txt")).unwrap();
            for stage in 1..=3u16 {
                entry.flags = (entry.flags & !0x3000) | (stage << 12);
                entry.id = if stage == 3 { blob } else { entry.id };
                index.add(&entry).unwrap();
            }
            index.write().unwrap();
            let conflict = state(&*machine, &dir).unwrap();
            std::fs::write(dir.join("tracked.txt"), "line one\nline 222\n").unwrap();
            assert_ne!(state(&*machine, &dir).unwrap(), conflict);
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[cfg(unix)]
    #[test]
    fn follows_no_link_and_gives_up_on_a_file_it_cannot_read() {
        use std::os::unix::fs::PermissionsExt;
        for machine in machines() {
            let dir = diff_test_repo("work-state-unix");
            std::os::unix::fs::symlink("nowhere", dir.join("link")).unwrap();
            let linked = state(&*machine, &dir).unwrap();
            std::fs::remove_file(dir.join("link")).unwrap();
            std::os::unix::fs::symlink("elsewhere", dir.join("link")).unwrap();
            assert_ne!(state(&*machine, &dir).unwrap(), linked);

            let script = dir.join("run.sh");
            std::fs::write(&script, "x").unwrap();
            let plain = state(&*machine, &dir).unwrap();
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
            assert_ne!(state(&*machine, &dir).unwrap(), plain);

            for name in ["run.sh", "tracked.txt"] {
                let path = dir.join(name);
                std::fs::write(&path, "changed, and closed to everyone").unwrap();
                std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0)).unwrap();
                // Root reads it all the same.
                if std::fs::read(&path).is_err() {
                    assert_eq!(state(&*machine, &dir), None, "{name}");
                }
                std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
            }
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn a_folder_outside_a_repository_has_none() {
        for machine in machines() {
            let dir = unique_test_dir("work-state-none");
            assert_eq!(state(&*machine, &dir), None);
            assert_eq!(state(&*machine, &dir.join("absent")), None);
            std::fs::remove_dir_all(&dir).ok();
        }
    }
}
