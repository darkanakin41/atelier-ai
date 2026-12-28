use crate::commands::branch_base::{read_branch_base_blocking, read_remote_branch_base_blocking, BranchBase};
use crate::commands::git_commit_ops::git_error_message;
use crate::commands::git_sync::folder_git_command;
use crate::commands::ssh::{check_ssh_output, remote_path_arg, shell_quote, ssh_exec_shared, SERVER_ALIVE_OPTS};
use crate::commands::work_state::{local_work_state, work_state_script};
use crate::AppError;
use std::path::{Path, PathBuf};
use std::process::Output;

// A read must not take the index lock from an agent, and a merge check must not depend on the system's attributes.
const ENV: [(&str, &str); 4] =
    [("LC_ALL", "C"), ("GIT_TERMINAL_PROMPT", "0"), ("GIT_OPTIONAL_LOCKS", "0"), ("GIT_ATTR_NOSYSTEM", "1")];

/// One question about a repository, asked alike of this machine and of a remote one.
pub(crate) enum Ask {
    Git { dir: String, args: Vec<String> },
    Exists(String),
    /// Whether the text of `file` contains `word`. A file that cannot be read counts as if it did.
    Mentions { file: String, word: &'static str },
    /// The `ls-files -s -v` lines of submodules, and of the files present whose changes `git status` was told to skip.
    UnusualFiles(String),
    /// A fingerprint of the commit and of the uncommitted content, or a failure when any of it cannot be read.
    WorkState(String),
}

impl Ask {
    pub(crate) fn git(dir: &str, args: &[&str]) -> Self {
        Ask::Git { dir: dir.to_string(), args: args.iter().map(|arg| arg.to_string()).collect() }
    }
}

pub(crate) struct Reply {
    pub code: i32,
    pub out: Vec<u8>,
}

impl Reply {
    pub(crate) fn ok(&self) -> bool {
        self.code == 0
    }

    pub(crate) fn text(&self) -> String {
        String::from_utf8_lossy(&self.out).trim_end_matches(['\n', '\r']).to_string()
    }

    pub(crate) fn text_if_ok(&self) -> Option<String> {
        Some(self.text()).filter(|text| self.ok() && !text.is_empty())
    }
}

/// Every decision about what may be deleted is taken in one place, on answers that both machines give in the same form.
pub(crate) trait GitMachine {
    /// One reply for each question, in order, with everything that was written to stderr.
    fn ask(&self, asks: &[Ask]) -> Result<(Vec<Reply>, String), AppError>;
    fn branch_base(&self, folder: &str) -> Result<BranchBase, AppError>;

    /// Waits for closed panes to let go of the folder.
    fn wait_until_unused(&self, _folder: &str) -> Result<(), AppError> {
        Ok(())
    }

    /// An error when deleting the folder could also delete what its links point to.
    fn check_links(&self, _folder: &str) -> Result<(), AppError> {
        Ok(())
    }

    /// Finishes a removal that Git reported as done, without deleting any file.
    fn remove_links_left(&self, _folder: &str) -> Result<(), AppError> {
        Ok(())
    }

    fn git(&self, dir: &str, args: &[&str]) -> Result<String, AppError> {
        let (replies, stderr) = self.ask(&[Ask::git(dir, args)])?;
        let reply = &replies[0];
        if reply.ok() {
            return Ok(reply.text());
        }
        let op = args.iter().find(|arg| !arg.starts_with('-') && !arg.contains('=')).unwrap_or(&"git");
        Err(AppError::git(git_error_message(op, &reply.text(), &stderr, format!("exit code {}", reply.code))))
    }
}

pub(crate) struct ThisMachine;

pub(crate) fn is_submodule(line: &str) -> bool {
    line.get(1..).is_some_and(|rest| rest.starts_with(" 160000 "))
}

fn is_skipped_by_status(line: &str) -> bool {
    line.starts_with(|tag: char| tag == 'S' || tag.is_ascii_lowercase())
}

fn local_unusual_files(dir: &str) -> Result<(Reply, String), AppError> {
    let output = run_locally(dir, &["-c", "core.quotePath=false", "ls-files", "-s", "-v"])?;
    // A quoted name is one that cannot be looked up as it is, so it counts as present.
    let is_present = |line: &str| {
        line.split_once('\t').is_some_and(|(_, path)| path.starts_with('"') || Path::new(dir).join(path).exists())
    };
    let kept: Vec<String> = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter(|line| is_submodule(line) || (is_skipped_by_status(line) && is_present(line)))
        .map(|line| format!("{line}\n"))
        .collect();
    Ok((
        Reply { code: output.status.code().unwrap_or(-1), out: kept.concat().into_bytes() },
        String::from_utf8_lossy(&output.stderr).into_owned(),
    ))
}

pub(crate) fn run_locally<S: AsRef<str>>(dir: &str, args: &[S]) -> Result<Output, AppError> {
    let args: Vec<&str> = args.iter().map(AsRef::as_ref).collect();
    folder_git_command(dir, &args).envs(ENV).output().map_err(AppError::io)
}

impl GitMachine for ThisMachine {
    fn ask(&self, asks: &[Ask]) -> Result<(Vec<Reply>, String), AppError> {
        let answer = |yes: bool| (Reply { code: i32::from(!yes), out: vec![] }, String::new());
        let mut replies = Vec::new();
        let mut stderr = String::new();
        for ask in asks {
            let (reply, message) = match ask {
                Ask::Git { dir, args } => {
                    let output = run_locally(dir, args)?;
                    let message = String::from_utf8_lossy(&output.stderr).into_owned();
                    (Reply { code: output.status.code().unwrap_or(-1), out: output.stdout }, message)
                }
                Ask::Exists(path) => answer(Path::new(path).exists()),
                Ask::Mentions { file, word } => {
                    let read = std::fs::read(file);
                    answer(Path::new(file).exists() && read.map_or(true, |text| String::from_utf8_lossy(&text).contains(word)))
                }
                Ask::UnusualFiles(dir) => local_unusual_files(dir)?,
                Ask::WorkState(dir) => local_work_state(dir)?,
            };
            replies.push(reply);
            stderr.push_str(&message);
        }
        Ok((replies, stderr))
    }

    fn branch_base(&self, folder: &str) -> Result<BranchBase, AppError> {
        read_branch_base_blocking(folder)
    }

    fn wait_until_unused(&self, folder: &str) -> Result<(), AppError> {
        for _ in 0..50 {
            if !is_held_open(folder) {
                return Ok(());
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        Err(AppError::io("another program still uses the folder. Close it, then try again"))
    }

    // Git for Windows before 2.54 can follow a junction, which pnpm makes for each package, and delete its target.
    fn check_links(&self, folder: &str) -> Result<(), AppError> {
        if !cfg!(windows) || !can_follow_junctions(&self.git(folder, &["--version"])?) {
            return Ok(());
        }
        match find_link(Path::new(folder)).map_err(AppError::io)? {
            Some(link) => Err(AppError::git(format!(
                "Nothing was deleted: {} is a link, and Git before 2.54 can delete what it points to. Update Git, or delete that link",
                link.display()
            ))),
            None => Ok(()),
        }
    }

    // Git for Windows from 2.54 keeps each junction and the folders around it, and still reports success.
    fn remove_links_left(&self, folder: &str) -> Result<(), AppError> {
        let mut removed = remove_links_and_empty_folders(Path::new(folder));
        // Windows refuses for a moment while another program, such as an antivirus, looks at the folder.
        for _ in 0..10 {
            if removed.is_ok() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
            removed = remove_links_and_empty_folders(Path::new(folder));
        }
        removed.map_err(AppError::io)
    }
}

/// Fails on the first file, which stays. A link is removed without its target.
fn remove_links_and_empty_folders(folder: &Path) -> std::io::Result<()> {
    for entry in std::fs::read_dir(folder)? {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_symlink() {
            // Windows removes a junction as a folder, other systems remove a link as a file.
            std::fs::remove_dir(&path).or_else(|_| std::fs::remove_file(&path))?;
        } else {
            remove_links_and_empty_folders(&path)?;
        }
    }
    std::fs::remove_dir(folder)
}

/// A version that cannot be read counts as an old one.
fn can_follow_junctions(version: &str) -> bool {
    let mut numbers = version.trim_start_matches("git version ").split('.').map(|part| part.parse::<u32>().ok());
    let (Some(Some(major)), Some(Some(minor))) = (numbers.next(), numbers.next()) else { return true };
    (major, minor) < (2, 54)
}

/// The first link below `folder`. Rust counts a junction as a symbolic link.
fn find_link(folder: &Path) -> std::io::Result<Option<PathBuf>> {
    let mut folders = vec![folder.to_path_buf()];
    while let Some(folder) = folders.pop() {
        for entry in std::fs::read_dir(folder)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            if kind.is_symlink() {
                return Ok(Some(entry.path()));
            }
            if kind.is_dir() {
                folders.push(entry.path());
            }
        }
    }
    Ok(None)
}

// The working directory of a process keeps its folder from being deleted, but only on Windows.
#[cfg(windows)]
fn is_held_open(folder: &str) -> bool {
    use std::os::windows::fs::OpenOptionsExt;
    const DELETE: u32 = 0x0001_0000;
    const FILE_SHARE_ALL: u32 = 0x7;
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
    const ERROR_SHARING_VIOLATION: i32 = 32;
    std::fs::OpenOptions::new()
        .access_mode(DELETE)
        .share_mode(FILE_SHARE_ALL)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
        .open(folder)
        .is_err_and(|e| e.raw_os_error() == Some(ERROR_SHARING_VIOLATION))
}

#[cfg(not(windows))]
fn is_held_open(_folder: &str) -> bool {
    false
}

pub(crate) struct RemoteMachine {
    pub host: String,
}

fn shell_command(ask: &Ask) -> String {
    match ask {
        Ask::Git { dir, args } => {
            let args: Vec<String> = args.iter().map(|arg| shell_quote(arg)).collect();
            format!("git -C {} {}", remote_path_arg(dir), args.join(" "))
        }
        Ask::Exists(path) => format!("[ -e {} ]", remote_path_arg(path)),
        Ask::Mentions { file, word } => {
            let f = remote_path_arg(file);
            format!("[ -e {f} ] && {{ grep -qF {} {f} 2>/dev/null; [ $? -ne 1 ]; }}", shell_quote(word))
        }
        Ask::WorkState(dir) => work_state_script(dir),
        Ask::UnusualFiles(dir) => {
            let d = remote_path_arg(dir);
            format!(
                "git -C {d} rev-parse --git-dir >/dev/null && git -C {d} -c core.quotePath=false ls-files -s -v \
                 | grep -e '^. 160000 ' -e '^[a-zS] ' | while IFS= read -r line; do path=${{line#*\t}}; \
                 case $line in ?' 160000 '*) ;; *) case $path in '\"'*) ;; *) [ -e {d}/\"$path\" ] || continue;; esac;; esac; \
                 printf '%s\\n' \"$line\"; done"
            )
        }
    }
}

fn build_remote_asks(asks: &[Ask], mark: &str) -> String {
    let exports: Vec<String> = ENV.iter().map(|(name, value)| format!("export {name}={value}; ")).collect();
    let commands: Vec<String> =
        asks.iter().map(|ask| format!("{{ {}; }} </dev/null; printf '\\n{mark} %s\\n' $?; ", shell_command(ask))).collect();
    format!("sh -c {}", shell_quote(&format!("{}{}exit 0", exports.concat(), commands.concat())))
}

fn parse_remote_replies(out: &[u8], mark: &str, expected: usize) -> Result<Vec<Reply>, AppError> {
    let cut_short = || AppError::ssh("the answer of the remote machine was cut short");
    let mark = format!("\n{mark} ").into_bytes();
    let mut replies = Vec::new();
    let mut rest = out;
    for _ in 0..expected {
        let end = rest.windows(mark.len()).position(|window| window == mark).ok_or_else(cut_short)?;
        let after = &rest[end + mark.len()..];
        let line_end = after.iter().position(|byte| *byte == b'\n').ok_or_else(cut_short)?;
        let code = std::str::from_utf8(&after[..line_end]).ok().and_then(|code| code.parse().ok()).ok_or_else(cut_short)?;
        replies.push(Reply { code, out: rest[..end].to_vec() });
        rest = &after[line_end + 1..];
    }
    Ok(replies)
}

/// A line that nothing else prints, to find Atelier's own lines in what a remote machine sends.
pub(crate) fn unique_mark() -> String {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |time| time.as_nanos());
    format!("atelier-{}-{nanos}", std::process::id())
}

fn ask_through_shell(asks: &[Ask], run: impl Fn(&str) -> std::io::Result<Output>) -> Result<(Vec<Reply>, String), AppError> {
    let mark = unique_mark();
    let output = run(&build_remote_asks(asks, &mark)).map_err(AppError::io)?;
    check_ssh_output(&output).map_err(AppError::ssh)?;
    Ok((parse_remote_replies(&output.stdout, &mark, asks.len())?, String::from_utf8_lossy(&output.stderr).into_owned()))
}

impl GitMachine for RemoteMachine {
    fn ask(&self, asks: &[Ask]) -> Result<(Vec<Reply>, String), AppError> {
        ask_through_shell(asks, |line| ssh_exec_shared(&self.host, line, &SERVER_ALIVE_OPTS).output())
    }

    fn branch_base(&self, folder: &str) -> Result<BranchBase, AppError> {
        read_remote_branch_base_blocking(&self.host, folder)
    }
}

/// Runs the remote scripts here, as the login shell of a remote machine would.
#[cfg(all(test, unix))]
pub(crate) struct ScriptsRunHere;

#[cfg(all(test, unix))]
impl GitMachine for ScriptsRunHere {
    fn ask(&self, asks: &[Ask]) -> Result<(Vec<Reply>, String), AppError> {
        ask_through_shell(asks, |line| std::process::Command::new("sh").arg("-c").arg(line).output())
    }

    fn branch_base(&self, folder: &str) -> Result<BranchBase, AppError> {
        read_branch_base_blocking(folder)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_answer_that_was_cut_short_is_an_error() {
        let whole = b"one\n\nmark 0\ntwo\nmark 3\n";
        let replies = parse_remote_replies(whole, "mark", 2).unwrap();
        assert_eq!((replies[0].text().as_str(), replies[0].code), ("one", 0));
        assert_eq!((replies[1].text().as_str(), replies[1].code), ("two", 3));
        for end in [0, 5, 12, whole.len() - 1] {
            assert!(parse_remote_replies(&whole[..end], "mark", 2).is_err(), "{end}");
        }
    }

    #[test]
    fn only_a_git_that_leaves_junctions_alone_is_trusted_with_them() {
        for old in ["git version 2.53.0.windows.1", "git version 1.99", "git version 2", "unreadable", ""] {
            assert!(can_follow_junctions(old), "{old}");
        }
        for fixed in ["git version 2.54.0.windows.1", "git version 2.60.1", "git version 3.0.0"] {
            assert!(!can_follow_junctions(fixed), "{fixed}");
        }
    }

    #[test]
    fn finds_a_link_at_any_depth_and_does_not_follow_it() {
        use crate::commands::git_test_support::{link_folder, unique_test_dir};
        let dir = unique_test_dir("links");
        let (inside, outside) = (dir.join("inside"), dir.join("outside"));
        std::fs::create_dir_all(inside.join("node_modules/.pnpm")).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(inside.join("node_modules/file.txt"), "x").unwrap();
        assert_eq!(find_link(&inside).unwrap(), None);
        let link = inside.join("node_modules/.pnpm/package");
        link_folder(&outside, &link);
        assert_eq!(find_link(&inside).unwrap(), Some(link));
        assert!(find_link(&dir.join("absent")).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(windows)]
    #[test]
    fn a_folder_counts_as_held_open_only_while_windows_keeps_it() {
        use std::io::{BufRead, BufReader};
        use std::process::{Command, Stdio};
        let dir = crate::commands::git_test_support::unique_test_dir("held");
        let folder = dir.to_str().unwrap();
        let mut program = Command::new("cmd").args(["/Q", "/K", "echo", "ready"]).current_dir(&dir)
            .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        // Only a program that has started holds its folder.
        let mut line = String::new();
        BufReader::new(program.stdout.as_mut().unwrap()).read_line(&mut line).unwrap();
        assert!(line.starts_with("ready"), "{line}");
        let is_held = is_held_open(folder);
        let removed = std::fs::remove_dir(&dir);
        program.kill().unwrap();
        program.wait().unwrap();
        assert_eq!(is_held, removed.is_err(), "{removed:?}");
        ThisMachine.wait_until_unused(folder).unwrap();
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn both_machines_give_the_same_answers() {
        use crate::commands::git_test_support::{commit_test_files, diff_test_repo, run_git};
        let dir = diff_test_repo("machine-answers");
        commit_test_files(&dir, &[("it's $(here).txt", "a\n"), ("skipped.txt", "a\n"), ("assumed.txt", "a\n"), ("absent.txt", "a\n")]);
        run_git(&dir, &["update-index", "--skip-worktree", "skipped.txt", "absent.txt"]);
        run_git(&dir, &["update-index", "--assume-unchanged", "assumed.txt"]);
        run_git(&dir, &["update-index", "--add", "--cacheinfo", "160000,1111111111111111111111111111111111111111,module"]);
        std::fs::remove_file(dir.join("absent.txt")).unwrap();
        let folder = dir.to_str().unwrap();
        let asks = || {
            vec![
                Ask::UnusualFiles(folder.to_string()),
                Ask::Exists(format!("{folder}/it's $(here).txt")),
                Ask::Exists(format!("{folder}/absent.txt")),
                Ask::Mentions { file: format!("{folder}/skipped.txt"), word: "a" },
                Ask::Mentions { file: format!("{folder}/skipped.txt"), word: "b" },
                Ask::Mentions { file: format!("{folder}/absent.txt"), word: "a" },
                // There, but it cannot be read as a file.
                Ask::Mentions { file: format!("{folder}/.git"), word: "a" },
                Ask::git(folder, &["ls-files", "-z"]),
                Ask::git(folder, &["rev-parse", "--verify", "-q", "refs/heads/$(missing)"]),
            ]
        };
        let read = |machine: &dyn GitMachine| -> Vec<(i32, String)> {
            machine.ask(&asks()).unwrap().0.iter().map(|reply| (reply.code, reply.text())).collect()
        };
        let here = read(&ThisMachine);
        assert_eq!(read(&ScriptsRunHere), here);
        let names: Vec<&str> = here[0].1.lines().filter_map(|line| Some(line.split_once('\t')?.1)).collect();
        assert_eq!(names, ["assumed.txt", "module", "skipped.txt"]);
        assert_eq!(here[1..7].iter().map(|reply| reply.0).collect::<Vec<_>>(), [0, 1, 0, 1, 1, 0]);
        std::fs::remove_dir_all(&dir).ok();
    }
}
