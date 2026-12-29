use super::*;

fn accepted(paths: &[&str]) -> String {
    let projects: serde_json::Map<String, Value> =
        paths.iter().map(|p| (p.to_string(), serde_json::json!({ "hasTrustDialogAccepted": true }))).collect();
    serde_json::json!({ "projects": projects }).to_string()
}

fn place(folder: &str, root: Option<&str>) -> Place {
    Place { folder: folder.into(), root: root.map(Into::into) }
}

#[test]
fn trust_in_claude_covers_a_repository_or_the_subfolders_of_a_plain_folder() {
    let trusts = |paths: &[&str], at: &Place| claude_trusts(&accepted(paths), at, false);
    let in_repo = place("/r/a", Some("/r"));
    assert!(trusts(&["/r"], &in_repo));
    assert!(trusts(&["/r/a"], &in_repo));
    assert!(!trusts(&["/"], &in_repo));
    assert!(!trusts(&["/r/a"], &place("/r", Some("/r"))));
    assert!(trusts(&["/p"], &place("/p/sub", None)));
    assert!(!trusts(&["/p/sub"], &place("/p", None)));
    assert!(!trusts(&["/p"], &place("/pp", None)));
}

#[test]
fn nothing_is_trusted_without_a_clear_yes() {
    let at = place("/r", Some("/r"));
    for config in ["", "not json", "{}", r#"{"projects":{"/r":{}}}"#, r#"{"projects":{"/r":{"hasTrustDialogAccepted":false}}}"#] {
        assert!(!claude_trusts(config, &at, false), "{config}");
    }
}

#[test]
fn windows_paths_match_in_every_form() {
    let at = place(&plain(r"\\?\C:\Work\App", true), None);
    assert_eq!(at.folder, "C:/Work/App");
    assert_eq!(plain(r"\\?\UNC\nas\share", true), "//nas/share");
    for key in ["C:/Work/App", r"c:\work\app", r"C:\Work\App\"] {
        assert!(claude_trusts(&accepted(&[key]), &at, true), "{key}");
    }
    assert!(!is_same("/Work", "/work", false));
}

#[cfg(unix)]
mod folders {
    use super::*;
    use std::fs;
    use std::process::Command;

    fn git(dir: &Path, args: &[&str]) {
        let run = Command::new("git").args(["-c", "user.name=t", "-c", "user.email=t@t"]).args(args).current_dir(dir).output().unwrap();
        assert!(run.status.success(), "{run:?}");
    }

    // The two sides must agree, so each folder goes through both.
    fn place_of(folder: &Path) -> Place {
        let local = local_place(folder).unwrap();
        let script = remote_script(folder.to_str().unwrap(), Some("/no-such-config"));
        let output = Command::new("sh").args(["-c", &script]).output().unwrap();
        assert!(output.status.success(), "{output:?}");
        assert_eq!(parse_remote(&output.stdout).unwrap(), (Place { folder: local.folder.clone(), root: local.root.clone() }, String::new()));
        local
    }

    #[test]
    fn a_folder_belongs_to_its_repository_and_a_worktree_to_the_main_checkout() {
        let base = std::env::temp_dir().canonicalize().unwrap().join(format!("atelier trust-{}", std::process::id()));
        let at = |name: &str| base.join(name);
        let text = |name: &str| at(name).display().to_string();
        for dir in ["plain/sub", "repo/a", "repo/nested", "fake", "fake-own/.git-dir"] {
            fs::create_dir_all(at(dir)).unwrap();
        }
        git(&at("repo"), &["init", "-q"]);
        git(&at("repo"), &["commit", "-q", "--allow-empty", "-m", "x"]);
        git(&at("repo"), &["worktree", "add", "-q", "../wt"]);
        git(&at("repo/nested"), &["init", "-q"]);
        std::os::unix::fs::symlink(at("repo"), at("link")).unwrap();
        // Names a trusted repository, which does not know this folder.
        fs::write(at("fake/.git"), format!("gitdir: {}\n", at("repo/.git/worktrees/wt").display())).unwrap();
        // Knows itself, but lives outside of the repository that it names.
        fs::write(at("fake-own/.git"), "gitdir: .git-dir\n").unwrap();
        fs::write(at("fake-own/.git-dir/gitdir"), at("fake-own/.git").display().to_string()).unwrap();
        fs::write(at("fake-own/.git-dir/commondir"), at("repo/.git").display().to_string()).unwrap();

        let roots = ["plain/sub", "repo/a", "repo/nested", "wt", "link", "fake", "fake-own"].map(|name| place_of(&at(name)).root);
        let in_plain = place_of(&at("plain/sub")).folder;
        let missing = Command::new("sh").args(["-c", &remote_script(&text("missing"), None)]).output().unwrap();
        fs::remove_dir_all(&base).unwrap();
        let expected = [None, Some("repo"), Some("repo/nested"), Some("repo"), Some("repo"), Some("fake"), Some("fake-own")];
        assert_eq!(roots, expected.map(|name| name.map(text)));
        assert_eq!(in_plain, text("plain/sub"));
        assert!(!missing.status.success());
    }

    #[test]
    fn a_folder_is_asked_about_until_claude_or_the_user_trusts_it() {
        let base = std::env::temp_dir().canonicalize().unwrap().join(format!("atelier-asked-{}", std::process::id()));
        fs::create_dir_all(&base).unwrap();
        let folder = base.display().to_string();
        let ask = |trusted: &[String]| untrusted_folder(None, &folder, Some(&folder), trusted).unwrap();
        assert_eq!(ask(&[]), Some(folder.clone()));
        assert_eq!(ask(&[folder.clone()]), None);
        fs::write(base.join(".claude.json"), accepted(&[&folder])).unwrap();
        assert_eq!(ask(&[]), None);
        fs::remove_dir_all(&base).unwrap();
    }
}
