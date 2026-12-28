use std::path::Path;

pub(crate) fn unique_test_dir(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "atelier-diff-test-{}-{}-{:?}",
        tag,
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

pub(crate) fn diff_test_repo(tag: &str) -> std::path::PathBuf {
    let dir = unique_test_dir(tag);
    let repo = git2::Repository::init(&dir).unwrap();
    std::fs::write(dir.join("tracked.txt"), "line one\nline two\n").unwrap();
    {
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("tracked.txt")).unwrap();
        let tree_id = index.write_tree().unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        let sig = git2::Signature::now("Test", "test@example.com").unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "initial", &tree, &[]).unwrap();
    }
    dir
}

// `repo.signature()` reads `user.name`/`user.email` from git config, which a
// CI runner's global config may not have set — pin it on the repo itself so
// commit tests don't depend on the host's config.
pub(crate) fn set_test_identity(dir: &std::path::Path) {
    let repo = git2::Repository::open(dir).unwrap();
    let mut config = repo.config().unwrap();
    config.set_str("user.name", "Test").unwrap();
    config.set_str("user.email", "test@example.com").unwrap();
}

// Windows' global git config commonly sets core.autocrlf=true, which would
// otherwise have libgit2 rewrite LF to CRLF on checkout — turn it off
// per-repo so these tests' content assertions are platform-independent.
pub(crate) fn disable_autocrlf(repo: &git2::Repository) {
    repo.config().unwrap().set_str("core.autocrlf", "false").unwrap();
}

pub(crate) fn commit_log_test_repo(tag: &str, commit_count: usize) -> (std::path::PathBuf, Vec<String>) {
    let dir = diff_test_repo(tag);
    let repo = git2::Repository::open(&dir).unwrap();
    let sig = git2::Signature::now("Test", "test@example.com").unwrap();
    let mut hashes = vec![repo.head().unwrap().peel_to_commit().unwrap().id().to_string()];
    for i in 0..commit_count {
        std::fs::write(dir.join("tracked.txt"), format!("line {i}\n")).unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("tracked.txt")).unwrap();
        let tree_id = index.write_tree().unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        let parent = repo.head().unwrap().peel_to_commit().unwrap();
        let oid = repo.commit(Some("HEAD"), &sig, &sig, &format!("commit {i}"), &tree, &[&parent]).unwrap();
        hashes.push(oid.to_string());
    }
    hashes.reverse();
    (dir, hashes)
}

pub(crate) fn commit_test_files(dir: &Path, files: &[(&str, &str)]) {
    let repo = git2::Repository::open(dir).unwrap();
    let mut index = repo.index().unwrap();
    for (path, content) in files {
        let full = dir.join(path);
        std::fs::create_dir_all(full.parent().unwrap()).unwrap();
        std::fs::write(&full, content).unwrap();
        index.add_path(Path::new(path)).unwrap();
    }
    let tree_id = index.write_tree().unwrap();
    index.write().unwrap();
    let tree = repo.find_tree(tree_id).unwrap();
    let parent = repo.head().unwrap().peel_to_commit().unwrap();
    let sig = git2::Signature::now("Test", "test@example.com").unwrap();
    repo.commit(Some("HEAD"), &sig, &sig, "add files", &tree, &[&parent]).unwrap();
}

// Folders libgit2 globs can't match literally, each with siblings such a glob
// would also match (`[id]` is a class; `?`/`*` cross `/`; `\n` cuts the pattern).
pub(crate) fn glob_folder_cases() -> Vec<(&'static str, Vec<&'static str>)> {
    #[allow(unused_mut)]
    let mut cases = vec![("app/[id]", vec!["app/i"]), ("a!b", vec!["axb", "a/b"])];
    #[cfg(unix)]
    cases.extend([("a*b", vec!["axyb", "a/x/b"]), ("a\nb", vec!["a/x"])]);
    cases
}

// `folder` and each sibling get a committed-then-modified `page.txt` and an
// untracked `new.txt`; `folder/gone.txt` is committed then deleted.
pub(crate) fn glob_folder_repo(folder: &str, siblings: &[&str]) -> std::path::PathBuf {
    let dir = diff_test_repo("glob-folder");
    let pages: Vec<String> = std::iter::once(folder).chain(siblings.iter().copied()).map(|d| format!("{d}/page.txt")).collect();
    let gone = format!("{folder}/gone.txt");
    let mut files: Vec<(&str, &str)> = pages.iter().map(|p| (p.as_str(), "one\n")).collect();
    files.push((&gone, "deleted soon\n"));
    commit_test_files(&dir, &files);
    for page in &pages {
        std::fs::write(dir.join(page), "two\n").unwrap();
        std::fs::write(dir.join(page).with_file_name("new.txt"), "new\n").unwrap();
    }
    std::fs::remove_file(dir.join(&gone)).unwrap();
    dir
}

// Found, but unreadable: neither libgit2 nor git can parse its config.
pub(crate) fn broken_repo(tag: &str) -> std::path::PathBuf {
    let dir = diff_test_repo(tag);
    std::fs::write(dir.join(".git/config"), "[core\n").unwrap();
    dir
}

pub(crate) fn remove_object(dir: &Path, oid: &str) {
    std::fs::remove_file(dir.join(".git/objects").join(&oid[..2]).join(&oid[2..])).unwrap();
}

pub(crate) fn run_git(dir: &Path, args: &[&str]) {
    let output = crate::commands::git_sync::folder_git_command(dir.to_str().unwrap(), args).output().unwrap();
    assert!(output.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&output.stderr));
}

// Runs a remote read's command line as the remote's shell would, against a local folder.
#[cfg(unix)]
pub(crate) fn output_as_remote(dir: &Path, command: &str) -> std::process::Output {
    let line = crate::commands::git_backend::build_remote_git_read(dir.to_str().unwrap(), command);
    std::process::Command::new("sh").arg("-c").arg(line).output().unwrap()
}

#[cfg(unix)]
pub(crate) fn read_as_remote(dir: &Path, command: &str) -> Result<String, crate::AppError> {
    crate::commands::git_backend::remote_git_text(&output_as_remote(dir, command))
}

// The bash that runs remote scripts under test, or `None` so the test can skip.
// On Windows only Git for Windows' bash is used (the `bash` on PATH may be
// WSL's, which can't see this filesystem the same way).
pub(crate) fn guard_shell() -> Option<std::path::PathBuf> {
    if cfg!(windows) {
        let output = std::process::Command::new("git").arg("--exec-path").output().ok()?;
        let exec_path = std::path::PathBuf::from(String::from_utf8_lossy(&output.stdout).trim());
        return exec_path.ancestors().map(|dir| dir.join("bin").join("bash.exe")).find(|bash| bash.is_file());
    }
    let ok = std::process::Command::new("bash").arg("-c").arg("true").output().is_ok_and(|o| o.status.success());
    ok.then(|| "bash".into())
}

pub(crate) fn run_remote_command(shell: &Path, cmd: &str) -> std::process::Output {
    std::process::Command::new(shell).arg("-c").arg(cmd).output().unwrap()
}

pub(crate) fn slash_path(path: &Path) -> String {
    path.to_str().unwrap().replace('\\', "/")
}

/// A link that Windows lets anyone make, which is a junction there.
pub(crate) fn link_folder(target: &Path, link: &Path) {
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap();
    #[cfg(windows)]
    {
        // It takes a slash for the start of an option.
        let [link, target] = [link, target].map(|path| path.to_str().unwrap().replace('/', "\\"));
        let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J", &link, &target]).output().unwrap();
        assert!(made.status.success(), "{made:?}");
    }
}

/// The folder in the form that git prints: no `\\?\` in front, and slashes only.
pub(crate) fn git_path(path: &Path) -> std::path::PathBuf {
    let text = slash_path(&std::fs::canonicalize(path).unwrap());
    text.strip_prefix("//?/").unwrap_or(&text).into()
}
