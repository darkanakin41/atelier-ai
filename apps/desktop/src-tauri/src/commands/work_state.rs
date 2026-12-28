use crate::commands::agent_sync::{follow, kill_tree, lead_process_group, StreamEnd};
use crate::commands::git_machine::{env_exports, ENV};
use crate::commands::git_sync::folder_git_command;
use crate::commands::project_check::forward;
use crate::commands::ssh::shell_quote;
use sha2::{Digest, Sha256};
use std::io::Read;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::sync_channel;
use std::time::{Duration, Instant};

/// Names the changed files, whose contents are then hashed here. Unlike `git diff`, it never writes the index when told not
/// to take locks, and it runs no diff program of a repository or of its submodules. A repository can ask git to ignore changes in
/// its submodules, but a check runs on them all the same.
const STATUS: [&str; 9] = [
    "-c", "status.renames=false", "-c", "diff.renames=false", "status", "--porcelain=v2", "-z", "--untracked-files=all",
    "--ignore-submodules=none",
];

/// Prints the state of the repository in `$1`. A pipe only reports its last command, so a failure before it goes through
/// descriptor 3.
const REPOSITORY_SCRIPT: &str = r#"cd "$1" || exit
git rev-parse -q --verify HEAD || echo none
{ git $ATELIER_STATUS || echo failed >&3; } | xargs -0 sh -c "$ATELIER_FILES" sh"#;

/// Gets the records of `STATUS`, where the path follows 8 fields, or 10 during a conflict. The third field starts with S for a
/// submodule.
const FILES_SCRIPT: &str = r#"for record do
shift
case $record in
'#'*) continue;;
'? '*) f=./${record#* };;
'1 '*) f=./${record#* * * * * * * * };;
'u '*) f=./${record#* * * * * * * * * * };;
*) exit 1;;
esac
printf '%s\n' "$f"
if [ -L "$f" ]; then readlink "$f"
elif [ -f "$f" ]; then [ ! -x "$f" ] || echo x; set -- "$@" "$f"
elif [ -e "$f/.git" ]; then case $record in ['1u']' '??' S'*) sh -c "$ATELIER_REPOSITORY" sh "$f" || exit 1;; esac
else echo gone
fi
done
[ $# -eq 0 ] || exec git hash-object --no-filters -- "$@""#;

/// Says when a read has to end.
pub(crate) struct Watch<'a> {
    deadline: Instant,
    stop: &'a AtomicBool,
}

impl<'a> Watch<'a> {
    pub(crate) fn new(limit: Duration, stop: &'a AtomicBool) -> Self {
        Self { deadline: Instant::now() + limit, stop }
    }

    pub(crate) fn time_left(&self) -> Duration {
        self.deadline.saturating_duration_since(Instant::now())
    }

    pub(crate) fn is_stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }

    fn is_over(&self) -> bool {
        self.is_stopped() || self.time_left().is_zero()
    }
}

/// Prints a fingerprint of the commit and of the uncommitted content of the current folder's repository, or fails when any of
/// it cannot be read.
pub(crate) fn remote_work_state_command() -> String {
    format!(
        r#"exec 2>/dev/null
unset CDPATH
{}export ATELIER_STATUS={} ATELIER_REPOSITORY={} ATELIER_FILES={}
top=$(git rev-parse --show-toplevel) && {{ [ -z "$({{ {{ sh -c "$ATELIER_REPOSITORY" sh "$top" || echo failed >&3; }} | git hash-object --stdin >&4; }} 3>&1)" ]; }} 4>&1"#,
        env_exports(),
        shell_quote(&STATUS.join(" ")),
        shell_quote(REPOSITORY_SCRIPT),
        shell_quote(FILES_SCRIPT),
    )
}

/// The same on this machine. The two are not comparable.
pub(crate) fn local_work_state(dir: &str, watch: &Watch) -> Option<String> {
    let top = git(dir, &["rev-parse", "--show-toplevel"], watch)?;
    let top = String::from_utf8_lossy(&top).trim_end_matches(['\n', '\r']).to_string();
    let mut hasher = Sha256::new();
    hash_repository(&top, &mut hasher, watch)?;
    Some(format!("{:x}", hasher.finalize()))
}

/// What git prints, or `None` when it fails or has to end early.
fn git(dir: &str, args: &[&str], watch: &Watch) -> Option<Vec<u8>> {
    let mut cmd = folder_git_command(dir, args);
    cmd.envs(ENV).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    lead_process_group(&mut cmd);
    let mut child = cmd.spawn().ok()?;
    let (tx, rx) = sync_channel(64);
    forward(child.stdout.take()?, tx, |bytes| bytes);
    let mut out = Vec::new();
    let end = follow(&mut child, &rx, watch.time_left(), kill_tree, || watch.is_stopped(), |bytes: Vec<u8>| {
        out.extend(bytes);
        ControlFlow::Continue(())
    });
    matches!(end, Ok(StreamEnd::Exited(status)) if status.success()).then_some(out)
}

fn hash_repository(dir: &str, hasher: &mut Sha256, watch: &Watch) -> Option<()> {
    // It fails in a repository without a commit.
    hasher.update(git(dir, &["rev-parse", "-q", "--verify", "HEAD"], watch).unwrap_or_default());
    let status = git(dir, &STATUS, watch)?;
    for record in status.split(|byte| *byte == 0).filter(|record| !record.is_empty()) {
        let fields_before_path = match record[0] {
            b'#' => continue,
            b'?' => 1,
            b'1' => 8,
            b'u' => 10,
            _ => return None,
        };
        let name = record.splitn(fields_before_path + 1, |byte| *byte == b' ').nth(fields_before_path)?;
        let path = Path::new(dir).join(path_of(name));
        hasher.update(name);
        let is_submodule = record[0] != b'?' && record.get(5) == Some(&b'S');
        if is_submodule && path.join(".git").exists() {
            hasher.update([0, b's']);
            hash_repository(path.to_str()?, hasher, watch)?;
        } else {
            hash_file(&path, hasher, watch)?;
        }
        hasher.update([0]);
    }
    Some(())
}

fn hash_file(path: &Path, hasher: &mut Sha256, watch: &Watch) -> Option<()> {
    let metadata = match std::fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        // Its folder may now be a file.
        Err(e) if matches!(e.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) => {
            hasher.update([0, b'-']);
            return Some(());
        }
        Err(_) => return None,
    };
    if metadata.is_symlink() {
        hasher.update([0, b'l']);
        hasher.update(std::fs::read_link(path).ok()?.as_os_str().as_encoded_bytes());
    } else if metadata.is_file() {
        hasher.update([0, if is_executable(&metadata) { b'x' } else { b'f' }]);
        let mut file = std::fs::File::open(path).ok()?;
        let mut content = Sha256::new();
        let mut chunk = vec![0; 256 * 1024];
        loop {
            if watch.is_over() {
                return None;
            }
            match file.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => content.update(&chunk[..n]),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(_) => return None,
            }
        }
        hasher.update(content.finalize());
    }
    Some(())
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
    use super::*;
    use crate::commands::git_test_support::{commit_test_files, diff_test_repo, run_git, unique_test_dir};

    type Read = fn(&Path) -> Option<String>;

    fn read_here(dir: &Path) -> Option<String> {
        local_work_state(dir.to_str().unwrap(), &Watch::new(Duration::from_secs(60), &AtomicBool::new(false)))
    }

    #[cfg(unix)]
    fn read_as_remote(dir: &Path) -> Option<String> {
        let mut cmd = std::process::Command::new("sh");
        let output = cmd.args(["-c", &remote_work_state_command()]).current_dir(dir).stdin(Stdio::null()).output().ok()?;
        let hash = String::from_utf8(output.stdout).unwrap().trim().to_string();
        (output.status.success() && !hash.is_empty()).then_some(hash)
    }

    fn machines() -> Vec<Read> {
        vec![
            read_here,
            #[cfg(unix)]
            read_as_remote,
        ]
    }

    #[test]
    fn changes_with_the_commit_and_the_uncommitted_content_only() {
        for state in machines() {
            let dir = diff_test_repo("work-state");
            commit_test_files(&dir, &[(".gitignore", "*.log\n"), ("sub/kept.txt", "a\n")]);
            let mut seen = vec![state(&dir).unwrap()];
            let mut expect_new = |what: &str| {
                let now = state(&dir).unwrap();
                assert!(!seen.contains(&now), "{what}");
                assert_eq!(state(&dir.join("sub")).as_ref(), Some(&now), "{what}, from a subfolder");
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
            assert_eq!(state(&dir), before, "an ignored file");
            run_git(&dir, &["add", "tracked.txt"]);
            assert_eq!(state(&dir), before, "a staged change of a tracked file");
            std::fs::write(dir.join(".git/index.lock"), "").unwrap();
            assert_eq!(state(&dir), before, "while something else holds the index");
            std::fs::remove_file(dir.join(".git/index.lock")).unwrap();

            commit_test_files(&dir, &[("tracked.txt", "line one\nline 333\n")]);
            assert_ne!(state(&dir), before, "a commit");
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn a_changed_binary_file_counts_even_at_the_same_size() {
        for state in machines() {
            let dir = diff_test_repo("work-state-binary");
            std::fs::write(dir.join("tracked.txt"), [0, 1]).unwrap();
            let before = state(&dir).unwrap();
            std::fs::write(dir.join("tracked.txt"), [0, 2]).unwrap();
            assert_ne!(state(&dir).unwrap(), before);
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn reads_a_repository_without_a_commit_and_during_a_conflict() {
        for state in machines() {
            let dir = unique_test_dir("work-state-unborn");
            run_git(&dir, &["init", "-q"]);
            let empty = state(&dir).unwrap();
            std::fs::write(dir.join("a.txt"), "a").unwrap();
            run_git(&dir, &["add", "a.txt"]);
            let added = state(&dir).unwrap();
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
            let conflict = state(&dir).unwrap();
            std::fs::write(dir.join("tracked.txt"), "line one\nline 222\n").unwrap();
            assert_ne!(state(&dir).unwrap(), conflict);
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[cfg(unix)]
    #[test]
    fn follows_no_link_and_gives_up_on_a_file_it_cannot_read() {
        use std::os::unix::fs::PermissionsExt;
        for state in machines() {
            let dir = diff_test_repo("work-state-unix");
            std::os::unix::fs::symlink("nowhere", dir.join("link")).unwrap();
            let linked = state(&dir).unwrap();
            std::fs::remove_file(dir.join("link")).unwrap();
            std::os::unix::fs::symlink("elsewhere", dir.join("link")).unwrap();
            assert_ne!(state(&dir).unwrap(), linked);

            let script = dir.join("run.sh");
            std::fs::write(&script, "x").unwrap();
            let plain = state(&dir).unwrap();
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
            assert_ne!(state(&dir).unwrap(), plain);

            for name in ["run.sh", "tracked.txt"] {
                let path = dir.join(name);
                std::fs::write(&path, "changed, and closed to everyone").unwrap();
                std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0)).unwrap();
                // Root reads it all the same.
                if std::fs::read(&path).is_err() {
                    assert_eq!(state(&dir), None, "{name}");
                }
                std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
            }
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn a_folder_outside_a_repository_has_none() {
        for state in machines() {
            let dir = unique_test_dir("work-state-none");
            assert_eq!(state(&dir), None);
            assert_eq!(state(&dir.join("absent")), None);
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    /// Makes git doubt a file, whose content stays the same.
    fn touch(path: &Path) {
        let later = std::time::SystemTime::now() + Duration::from_secs(5);
        std::fs::File::options().append(true).open(path).unwrap().set_modified(later).unwrap();
    }

    #[test]
    fn never_writes_the_index_and_ignores_a_file_that_was_only_touched() {
        for state in machines() {
            let dir = diff_test_repo("work-state-index");
            run_git(&dir, &["config", "diff.autoRefreshIndex", "true"]);
            run_git(&dir, &["worktree", "add", "-q", "linked"]);
            let linked = dir.join("linked");
            for split_index in [false, true] {
                for (folder, index) in [(&dir, ".git/index"), (&linked, "../.git/worktrees/linked/index")] {
                    if split_index {
                        run_git(folder, &["update-index", "--split-index"]);
                    }
                    run_git(folder, &["status"]);
                    let index = folder.join(index);
                    let before = state(folder).unwrap();
                    touch(&folder.join("tracked.txt"));
                    let (bytes, modified) = (std::fs::read(&index).unwrap(), index.metadata().unwrap().modified().unwrap());
                    assert_eq!(state(folder).unwrap(), before);
                    assert_eq!(std::fs::read(&index).unwrap(), bytes);
                    assert_eq!(index.metadata().unwrap().modified().unwrap(), modified);
                }
            }
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    #[test]
    fn sees_into_a_submodule_and_runs_no_diff_program() {
        for state in machines() {
            let library = diff_test_repo("work-state-library");
            let dir = diff_test_repo("work-state-submodule");
            let url = library.to_str().unwrap();
            run_git(&dir, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", url, "my lib"]);
            run_git(&dir, &["config", "-f", ".gitmodules", "submodule.my lib.ignore", "all"]);
            run_git(&dir, &["add", ".gitmodules"]);
            run_git(&dir, &["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-qm", "add library"]);
            let submodule = dir.join("my lib");
            for folder in [&dir, &submodule] {
                run_git(folder, &["config", "diff.external", "echo ran >>ran.txt; false"]);
                run_git(folder, &["config", "diff.all.textconv", "echo ran >>ran.txt; false"]);
                run_git(folder, &["config", "diff.all.command", "echo ran >>ran.txt; false"]);
                std::fs::write(folder.join(".gitattributes"), "* diff=all\n").unwrap();
            }
            let mut seen = vec![state(&dir).unwrap()];
            for (name, content) in
                [("tracked.txt", "one\n"), ("tracked.txt", "two\n"), ("new.txt", "one\n"), ("new.txt", "two\n")]
            {
                std::fs::write(submodule.join(name), content).unwrap();
                std::fs::write(dir.join("tracked.txt"), "changed\n").unwrap();
                let now = state(&dir).unwrap();
                assert!(!seen.contains(&now), "{name}: {content}");
                seen.push(now);
            }
            assert!(!dir.join("ran.txt").exists() && !submodule.join("ran.txt").exists());
            std::fs::remove_dir_all(&dir).ok();
            std::fs::remove_dir_all(&library).ok();
        }
    }

    #[cfg(unix)]
    #[test]
    fn ends_git_itself_at_the_limit_and_on_a_stop() {
        let dir = diff_test_repo("work-state-slow-git");
        std::fs::write(dir.join(".git/info/attributes"), "* filter=slow\n").unwrap();
        run_git(&dir, &["config", "filter.slow.clean", "sleep 60; cat"]);
        touch(&dir.join("tracked.txt"));
        for (limit, is_stopped) in [(Duration::from_millis(500), false), (Duration::from_secs(60), true)] {
            let started = Instant::now();
            let stop = AtomicBool::new(is_stopped);
            assert_eq!(local_work_state(dir.to_str().unwrap(), &Watch::new(limit, &stop)), None);
            assert!(started.elapsed() < Duration::from_secs(20));
        }
        std::fs::remove_dir_all(&dir).ok();
    }
}
