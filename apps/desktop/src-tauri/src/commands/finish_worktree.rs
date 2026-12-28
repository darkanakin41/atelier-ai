use crate::commands::git_diff::CommitId;
use crate::commands::branch_base::DEFAULT_NAMES;
use crate::commands::git_machine::{is_submodule, Ask, GitMachine, RemoteMachine, Reply, ThisMachine};
use crate::commands::git_status::{parse_worktrees, WorktreeEntry};
use crate::AppError;
use serde::{Deserialize, Serialize};
use std::hash::{DefaultHasher, Hash, Hasher};

// Where the existing push goes.
const PUSH_REMOTE: &str = "origin";
const IGNORED_NAMES_LIMIT: usize = 100;
const JOINED_HISTORIES_LIMIT: usize = 20;

// Rules such as `merge=ours` keep the base's side of a file, so that a change it never got would look merged.
const NO_MERGE_RULES: [&str; 8] = [
    "-c", "merge.default=text",
    "-c", "core.attributesFile=/dev/null",
    "-c", "attr.tree=4b825dc642cb6eb9a060e54bf8d69288fbee4904",
    "-c", "merge.renormalize=false",
];

/// Why Atelier does not remove a worktree at all.
#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Blocker {
    MainWorktree,
    Locked,
    Submodules,
    NestedWorktree,
    /// Such as a rebase, which keeps commits and stashed files that no branch has.
    PausedOperation,
}

/// What Git leaves out of its status, so that nothing else tells that it goes with the folder.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IgnoredFiles {
    pub count: usize,
    /// The first of them. A folder ends with a slash and stands for all that is in it.
    pub names: Vec<String>,
    /// Changes when an item comes or goes.
    pub id: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FinishBase {
    /// Such as `origin/main`.
    pub name: String,
    /// Such as `main`.
    pub branch: String,
    pub full_ref: String,
    pub remote_url: Option<String>,
}

/// The remote that a push goes to.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FinishRemote {
    pub url: String,
    /// The last known commit of the branch there. `None` when it is not there.
    pub commit: Option<CommitId>,
    /// `None` when the branch is not there.
    pub unpushed: Option<usize>,
    /// The branch there has nothing that the local one does not have.
    pub deletable: bool,
}

/// Whether the base has every change of the branch.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum MergeState {
    /// The commits themselves are in the base.
    SameCommits,
    /// A squash or a rebase: merging the branch would change nothing.
    SameChanges,
    NotMerged,
    /// Counts as not merged.
    Unknown { reason: String },
}

impl MergeState {
    fn unknown(reason: &str) -> Self {
        MergeState::Unknown { reason: reason.to_string() }
    }

    fn is_merged(&self) -> bool {
        matches!(self, MergeState::SameCommits | MergeState::SameChanges)
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FinishState {
    pub root: String,
    /// Where the folder asked about sits inside `root`: "" or "sub/dir/".
    pub prefix: String,
    /// The git directory that all worktrees share. It outlives this one.
    pub repo: String,
    pub blocker: Option<Blocker>,
    /// `None` when no branch is checked out.
    pub branch: Option<String>,
    pub commit: Option<CommitId>,
    /// A branch has the commit, so that it outlives the folder.
    pub kept_by_branch: bool,
    pub uncommitted: usize,
    pub ignored: IgnoredFiles,
    /// Commits that the base does not have.
    pub commits: usize,
    pub base: Option<FinishBase>,
    pub remote: Option<FinishRemote>,
    pub merge: MergeState,
}

struct Status {
    uncommitted: usize,
    ignored: IgnoredFiles,
    has_submodules: bool,
}

fn status_asks(root: &str) -> [Ask; 2] {
    // The options win over a configuration that hides untracked files.
    let status = ["status", "--porcelain", "-z", "--untracked-files=normal", "--ignore-submodules=none", "--ignored"];
    [Ask::git(root, &status), Ask::UnusualFiles(root.to_string())]
}

fn parse_status(status: &Reply, unusual: &Reply) -> Result<Status, AppError> {
    if !status.ok() || !unusual.ok() {
        return Err(AppError::git("Git could not read the files of this folder"));
    }
    let text = String::from_utf8_lossy(&status.out);
    let mut entries = text.split('\0').filter(|entry| !entry.is_empty());
    let mut uncommitted = 0;
    let mut names = Vec::new();
    while let Some(entry) = entries.next() {
        if let Some(name) = entry.strip_prefix("!! ") {
            names.push(name.to_string());
            continue;
        }
        uncommitted += 1;
        // The old name of a renamed file follows on its own.
        if entry.get(..2).is_some_and(|code| code.contains(['R', 'C'])) {
            entries.next();
        }
    }
    let unusual = unusual.text();
    let (submodules, skipped): (Vec<&str>, Vec<&str>) =
        unusual.lines().partition(|line| is_submodule(line));
    names.extend(skipped.iter().filter_map(|line| Some(line.split_once('\t')?.1.to_string())));
    let mut hasher = DefaultHasher::new();
    names.hash(&mut hasher);
    let count = names.len();
    names.truncate(IGNORED_NAMES_LIMIT);
    Ok(Status {
        uncommitted,
        ignored: IgnoredFiles { count, names, id: format!("{:016x}", hasher.finish()) },
        has_submodules: !submodules.is_empty(),
    })
}

struct RefLine {
    name: String,
    id: String,
    upstream: String,
}

fn refs_ask(repo: &str, names: &[String]) -> Ask {
    let mut args = vec!["for-each-ref", "--format=%(objectname) %(refname) %(upstream)"];
    args.extend(names.iter().map(String::as_str));
    Ask::git(repo, &args)
}

fn parse_refs(reply: &Reply) -> Result<Vec<RefLine>, AppError> {
    if !reply.ok() {
        return Err(AppError::git("Git could not read the branches"));
    }
    Ok(reply
        .text()
        .lines()
        .filter_map(|line| {
            let mut fields = line.split(' ');
            let (id, name) = (fields.next()?.to_string(), fields.next()?.to_string());
            Some(RefLine { name, id, upstream: fields.next().unwrap_or_default().to_string() })
        })
        .collect())
}

/// The remote and the branch that `refs/remotes/<remote>/<branch>` names. Both can hold slashes.
fn split_remote_ref<'a>(full_ref: &'a str, remotes: &[String]) -> Option<(String, &'a str)> {
    let name = full_ref.strip_prefix("refs/remotes/")?;
    remotes
        .iter()
        .filter_map(|remote| Some((remote.clone(), name.strip_prefix(remote.as_str())?.strip_prefix('/')?)))
        .max_by_key(|(remote, _)| remote.len())
}

fn branch_of_ref<'a>(full_ref: &'a str, remotes: &[String]) -> &'a str {
    match split_remote_ref(full_ref, remotes) {
        Some((_, branch)) => branch,
        None => full_ref.strip_prefix("refs/heads/").or(full_ref.strip_prefix("refs/remotes/")).unwrap_or(full_ref),
    }
}

/// A branch that others start from, or that is compared with itself, always looks merged.
fn is_long_lived(branch: &str, base_branch: &str, remote_default: Option<&str>) -> bool {
    branch == base_branch || remote_default == Some(branch) || DEFAULT_NAMES.contains(&branch)
}

fn read_merge_state(machine: &dyn GitMachine, repo: &str, commit: &str, base: &str) -> Result<MergeState, AppError> {
    let merge = |merge_base: Option<&str>| {
        let from = merge_base.map(|id| format!("--merge-base={id}"));
        let mut args = NO_MERGE_RULES.to_vec();
        args.extend(["merge-tree", "--write-tree", "--no-messages"]);
        args.extend(from.as_deref());
        args.extend([base, commit]);
        Ask::git(repo, &args)
    };
    let (replies, _) = machine.ask(&[
        Ask::git(repo, &["merge-base", "--is-ancestor", commit, base]),
        Ask::git(repo, &["rev-parse", &format!("{base}^{{tree}}"), &format!("{commit}^{{tree}}")]),
        Ask::git(repo, &["rev-list", "--boundary", &format!("{base}..{commit}")]),
        Ask::git(repo, &["merge-base", base, commit]),
        Ask::Mentions { file: format!("{repo}/info/attributes"), word: "merge" },
        merge(None),
    ])?;
    let [is_ancestor, trees, history, shared, merge_rules, merged] = &replies[..] else {
        return Err(AppError::git("Git gave no answer"));
    };
    match is_ancestor.code {
        0 => return Ok(MergeState::SameCommits),
        1 => {}
        _ => return Ok(MergeState::unknown("Git could not compare the two branches.")),
    }
    let trees = trees.text_if_ok().unwrap_or_default();
    let ([base_tree, own_tree], Some(history), Some(shared)) =
        (&trees.lines().collect::<Vec<_>>()[..], history.text_if_ok(), shared.text_if_ok())
    else {
        return Ok(MergeState::unknown("The two branches share no commit."));
    };
    match merged.code {
        0 if merged.text() != *base_tree => return Ok(MergeState::NotMerged),
        0 => {}
        1 => return Ok(MergeState::unknown("The same lines are different on both sides.")),
        _ => return Ok(MergeState::unknown("Git could not compare the changes. This needs Git 2.38 or later.")),
    }
    if merge_rules.ok() {
        return Ok(MergeState::unknown("This repository has its own merge rules."));
    }

    // Nothing to merge is not proof yet: once the branch has merged the base, changes that the base reverted later
    // are no longer seen as its own. So the same must hold from every commit where the branch left the base.
    let starts: Vec<&str> = history.lines().filter_map(|line| line.strip_prefix('-')).collect();
    if starts.is_empty() || starts.len() > JOINED_HISTORIES_LIMIT {
        return Ok(MergeState::unknown("The history of the branch is too complex."));
    }
    let mut asks: Vec<Ask> = starts.iter().map(|id| Ask::git(repo, &["rev-parse", &format!("{id}^{{tree}}")])).collect();
    asks.extend(starts.iter().filter(|id| **id != shared).map(|id| merge(Some(id))));
    let (replies, _) = machine.ask(&asks)?;
    let (start_trees, merges) = replies.split_at(starts.len());
    if start_trees.iter().any(|tree| !tree.ok() || tree.text() == *own_tree) {
        return Ok(MergeState::unknown("Its commits undo each other, or the base was merged into it."));
    }
    if merges.iter().any(|merge| !merge.ok() || merge.text() != *base_tree) {
        return Ok(MergeState::unknown("Some of its changes were edited or reverted later."));
    }
    Ok(MergeState::SameChanges)
}

/// Windows does not tell upper from lower case, and Git prints a path as it was typed.
fn comparable_path(path: &str) -> String {
    let forward = path.replace('\\', "/");
    if forward.as_bytes().get(1) == Some(&b':') { forward.to_lowercase() } else { path.to_string() }
}

fn is_same_path(a: &str, b: &str) -> bool {
    comparable_path(a) == comparable_path(b)
}

fn read_finish_state_on(machine: &dyn GitMachine, folder: &str, fetch: bool) -> Result<FinishState, AppError> {
    let places = machine.git(folder, &["rev-parse", "--show-toplevel", "--show-prefix", "--absolute-git-dir", "--git-common-dir"])?;
    let [root, prefix, git_dir, repo] = places.lines().collect::<Vec<_>>()[..] else {
        return Err(AppError::git("this folder is not a worktree"));
    };
    let in_git_dir = |name: &str| Ask::Exists(format!("{git_dir}/{name}"));
    let mut asks = vec![
        in_git_dir("commondir"),
        in_git_dir("locked"),
        Ask::git(root, &["symbolic-ref", "-q", "HEAD"]),
        Ask::git(root, &["rev-parse", "-q", "--verify", "HEAD^{commit}"]),
        Ask::git(root, &["for-each-ref", "--count=1", "--contains=HEAD", "refs/heads", "refs/remotes"]),
        Ask::git(root, &["remote"]),
        Ask::git(root, &["worktree", "list", "--porcelain"]),
    ];
    asks.extend(status_asks(root));
    let paused = ["rebase-merge", "rebase-apply", "sequencer", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG"];
    asks.extend(paused.map(in_git_dir));
    let (replies, _) = machine.ask(&asks)?;
    let [linked, locked, head_ref, head, holder, remotes, worktrees, status, unusual, paused @ ..] = &replies[..] else {
        return Err(AppError::git("Git gave no answer"));
    };
    if !worktrees.ok() || !remotes.ok() {
        return Err(AppError::git("Git could not read the worktrees"));
    }
    let status = parse_status(status, unusual)?;
    let below = comparable_path(&format!("{root}/"));
    let blocker = if !linked.ok() {
        Some(Blocker::MainWorktree)
    } else if locked.ok() {
        Some(Blocker::Locked)
    } else if status.has_submodules {
        Some(Blocker::Submodules)
    } else if parse_worktrees(&worktrees.text()).iter().any(|entry| !entry.is_gone && comparable_path(&entry.path).starts_with(&below)) {
        Some(Blocker::NestedWorktree)
    } else if paused.iter().any(Reply::ok) {
        Some(Blocker::PausedOperation)
    } else {
        None
    };
    let branch = head_ref.text_if_ok().and_then(|name| name.strip_prefix("refs/heads/").map(str::to_string));
    let commit = head.text_if_ok().map(|id| CommitId::parse(&id)).transpose()?;
    let mut state = FinishState {
        root: root.to_string(),
        prefix: prefix.to_string(),
        repo: repo.to_string(),
        blocker,
        kept_by_branch: holder.text_if_ok().is_some(),
        branch,
        commit,
        uncommitted: status.uncommitted,
        ignored: status.ignored,
        commits: 0,
        base: None,
        remote: None,
        merge: MergeState::unknown("No branch is checked out."),
    };
    let (Some(branch), Some(commit)) = (state.branch.clone(), state.commit.clone()) else { return Ok(state) };
    if blocker == Some(Blocker::MainWorktree) {
        return Ok(state);
    }
    let remotes: Vec<String> = remotes.text().lines().map(str::to_string).collect();
    read_merge_target(machine, &mut state, &remotes, &branch, &commit, fetch)?;
    Ok(state)
}

/// Fills in what depends on the base and on the remote.
fn read_merge_target(
    machine: &dyn GitMachine,
    state: &mut FinishState,
    remotes: &[String],
    branch: &str,
    commit: &CommitId,
    fetch: bool,
) -> Result<(), AppError> {
    let repo = state.repo.clone();
    let commit = commit.as_str();
    let base_name = machine.branch_base(&state.root)?.base;
    let push_ref = format!("refs/remotes/{PUSH_REMOTE}/{branch}");
    let default_ref = format!("refs/remotes/{PUSH_REMOTE}/HEAD");
    let local_base = base_name.as_ref().map(|name| format!("refs/heads/{name}"));
    let read_refs = || -> Result<(Vec<RefLine>, Option<String>), AppError> {
        let mut names = vec![push_ref.clone()];
        if let Some(name) = &base_name {
            names.extend([format!("refs/heads/{name}"), format!("refs/remotes/{name}")]);
            names.extend(remotes.iter().map(|remote| format!("refs/remotes/{remote}/{name}")));
        }
        let (replies, _) = machine.ask(&[refs_ask(&repo, &names), Ask::git(&repo, &["symbolic-ref", "-q", &default_ref])])?;
        // A pattern also matches the refs below it.
        let mut refs: Vec<RefLine> = parse_refs(&replies[0])?.into_iter().filter(|found| names.contains(&found.name)).collect();
        // A local base can have another name on its remote.
        let upstream = refs.iter().find(|found| Some(&found.name) == local_base.as_ref()).map(|found| found.upstream.clone());
        if let Some(upstream) = upstream.filter(|full| full.starts_with("refs/remotes/") && !names.contains(full)) {
            let (replies, _) = machine.ask(&[refs_ask(&repo, std::slice::from_ref(&upstream))])?;
            refs.extend(parse_refs(&replies[0])?.into_iter().filter(|found| found.name == upstream));
        }
        Ok((refs, replies[1].text_if_ok()))
    };
    let find_base = |refs: &[RefLine]| -> Option<String> {
        let name = base_name.as_ref()?;
        let find = |full: &str| refs.iter().find(|found| found.name == full);
        let Some(local) = find(&format!("refs/heads/{name}")) else {
            return find(&format!("refs/remotes/{name}")).map(|found| found.name.clone());
        };
        // What the remote has is what others will still have.
        [local.upstream.clone(), format!("refs/remotes/{PUSH_REMOTE}/{name}")]
            .into_iter()
            .find(|full| full.starts_with("refs/remotes/") && find(full).is_some())
            .or(Some(local.name.clone()))
    };

    let (mut refs, mut remote_default) = read_refs()?;
    let mut fetch_error = None;
    if fetch {
        let mut to_fetch: Vec<String> = remotes.iter().filter(|remote| *remote == PUSH_REMOTE).cloned().collect();
        let base_remote = find_base(&refs).and_then(|full| Some(split_remote_ref(&full, remotes)?.0));
        to_fetch.extend(base_remote.filter(|remote| remote != PUSH_REMOTE));
        for remote in to_fetch {
            if let Err(error) = machine.git(&repo, &["fetch", "--", &remote]) {
                fetch_error = Some(error.message);
            }
        }
        (refs, remote_default) = read_refs()?;
    }

    let base_ref = find_base(&refs);
    let base_branch = base_ref.as_deref().map(|full| branch_of_ref(full, remotes).to_string());
    let base_remote = base_ref.as_deref().and_then(|full| Some(split_remote_ref(full, remotes)?.0));
    let base_id = base_ref.as_ref().and_then(|full| refs.iter().find(|found| found.name == *full)).map(|found| found.id.clone());
    let pushed_id = refs.iter().find(|found| found.name == push_ref).map(|found| found.id.clone());
    let remote_default = remote_default.as_deref().map(|full| branch_of_ref(full, remotes));
    // Its base can be the branch itself, under the other name that it has on the remote.
    let is_long_lived = base_name.as_deref() == Some(branch)
        || is_long_lived(branch, base_branch.as_deref().unwrap_or_default(), remote_default);

    let count = |from: &Option<String>, to: &str| match from {
        Some(from) => Ask::git(&repo, &["rev-list", "--count", &format!("{from}..{to}")]),
        None => Ask::git(&repo, &["rev-list", "--count", to]),
    };
    let (replies, _) = machine.ask(&[
        count(&base_id, commit),
        count(&pushed_id, commit),
        Ask::git(&repo, &["merge-base", "--is-ancestor", pushed_id.as_deref().unwrap_or(commit), commit]),
        Ask::git(&repo, &["remote", "get-url", "--", PUSH_REMOTE]),
        Ask::git(&repo, &["remote", "get-url", "--", base_remote.as_deref().unwrap_or(PUSH_REMOTE)]),
    ])?;
    let [commits, unpushed, only_ours, push_url, base_url] = &replies[..] else {
        return Err(AppError::git("Git gave no answer"));
    };
    let parse_count = |reply: &Reply| {
        reply.text_if_ok().and_then(|text| text.parse().ok()).ok_or_else(|| AppError::git("Git could not count the commits"))
    };
    if base_id.is_some() {
        state.commits = parse_count(commits)?;
    }
    if let Some(url) = push_url.text_if_ok() {
        state.remote = Some(FinishRemote {
            url,
            unpushed: pushed_id.is_some().then(|| parse_count(unpushed)).transpose()?,
            deletable: pushed_id.is_some() && only_ours.ok() && !is_long_lived,
            commit: pushed_id.as_deref().map(CommitId::parse).transpose()?,
        });
    }
    state.merge = match (&base_id, fetch_error) {
        (None, _) => MergeState::unknown("The base of this branch is not known."),
        (_, Some(error)) => MergeState::Unknown { reason: format!("The remote could not be read: {error}") },
        _ if is_long_lived => MergeState::unknown("Other branches start from this one."),
        (Some(base), None) => read_merge_state(machine, &repo, commit, base)?,
    };
    state.base = match (base_ref, base_branch) {
        (Some(full_ref), Some(branch)) => Some(FinishBase {
            name: full_ref.trim_start_matches("refs/heads/").trim_start_matches("refs/remotes/").to_string(),
            branch,
            full_ref,
            remote_url: base_remote.and(base_url.text_if_ok()),
        }),
        _ => None,
    };
    Ok(())
}

/// What the user confirmed. Everything in it is checked again before anything is deleted.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CleanUpPlan {
    pub root: String,
    pub repo: String,
    pub branch: Option<String>,
    pub commit: Option<String>,
    pub base_ref: Option<String>,
    pub ignored_id: String,
    pub parts: Vec<CleanUpPart>,
    /// The commit of the branch on the remote.
    pub remote_commit: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum CleanUpPart {
    Folder,
    LocalBranch,
    RemoteBranch,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CleanUpFailure {
    pub part: CleanUpPart,
    pub message: String,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CleanUpResult {
    pub done: Vec<CleanUpPart>,
    pub failed: Option<CleanUpFailure>,
}

fn stopped(why: &str) -> AppError {
    AppError::git(format!("Stopped before deleting anything more: {why}"))
}

fn read_worktrees(machine: &dyn GitMachine, repo: &str) -> Result<Vec<WorktreeEntry>, AppError> {
    Ok(parse_worktrees(&machine.git(repo, &["worktree", "list", "--porcelain"])?))
}

fn is_there(machine: &dyn GitMachine, path: &str) -> Result<bool, AppError> {
    Ok(machine.ask(&[Ask::Exists(path.to_string())])?.0[0].ok())
}

fn leftovers(root: &str) -> String {
    format!("Git no longer has this worktree, but files or links are left in {root}. Delete that folder yourself, then try again")
}

/// A folder that cannot be read also seems to have no `.git`, so the list of Git counts as well.
fn is_known(machine: &dyn GitMachine, plan: &CleanUpPlan) -> Result<bool, AppError> {
    Ok(is_there(machine, &format!("{}/.git", plan.root))?
        || read_worktrees(machine, &plan.repo)?.iter().any(|entry| is_same_path(&entry.path, &plan.root)))
}

fn check_folder(machine: &dyn GitMachine, plan: &CleanUpPlan) -> Result<(), AppError> {
    if !is_there(machine, &plan.root)? {
        return Ok(());
    }
    let state = match read_finish_state_on(machine, &plan.root, false) {
        Ok(state) if is_same_path(&state.root, &plan.root) && is_same_path(&state.repo, &plan.repo) => state,
        // Without its link to the repository, the folder belongs to no worktree or to the one around it.
        _ if !is_known(machine, plan)? => return Err(AppError::git(leftovers(&plan.root))),
        Ok(_) => return Err(stopped("this folder belongs to another repository now")),
        Err(error) => return Err(error),
    };
    if state.blocker.is_some() {
        return Err(stopped("this worktree can no longer be removed"));
    }
    if state.uncommitted > 0 {
        return Err(stopped("there are uncommitted files now"));
    }
    if state.branch != plan.branch {
        return Err(stopped("another branch is checked out now"));
    }
    if state.commit.as_ref().map(CommitId::as_str) != plan.commit.as_deref() {
        return Err(stopped("the branch has a new commit"));
    }
    if state.commit.is_some() && !state.kept_by_branch {
        return Err(stopped("no branch has the commits of this folder"));
    }
    if state.ignored.id != plan.ignored_id {
        return Err(stopped("the files that Git ignores have changed. Read the list again"));
    }
    machine.check_links(&plan.root)
}

fn check_branches(machine: &dyn GitMachine, plan: &CleanUpPlan) -> Result<(), AppError> {
    let deletes_local = plan.parts.contains(&CleanUpPart::LocalBranch);
    let (Some(branch), Some(commit), Some(base_ref)) = (&plan.branch, &plan.commit, &plan.base_ref) else {
        return Err(stopped("the branch or its base is not known"));
    };
    let commit = CommitId::parse(commit)?;
    let local_ref = format!("refs/heads/{branch}");
    let (replies, _) = machine.ask(&[
        refs_ask(&plan.repo, &[local_ref.clone(), base_ref.clone()]),
        Ask::git(&plan.repo, &["remote"]),
        Ask::git(&plan.repo, &["symbolic-ref", "-q", &format!("refs/remotes/{PUSH_REMOTE}/HEAD")]),
    ])?;
    let refs = parse_refs(&replies[0])?;
    let remotes: Vec<String> = replies[1].text().lines().map(str::to_string).collect();
    let remote_default = replies[2].text_if_ok();
    if is_long_lived(branch, branch_of_ref(base_ref, &remotes), remote_default.as_deref().map(|full| branch_of_ref(full, &remotes))) {
        return Err(stopped("other branches start from this one"));
    }
    if deletes_local {
        if refs.iter().any(|found| found.name == local_ref && found.id != commit.as_str()) {
            return Err(stopped("the branch has a new commit"));
        }
        let removes_folder = plan.parts.contains(&CleanUpPart::Folder);
        let is_used = |entry: &WorktreeEntry| {
            entry.branch_ref.as_ref() == Some(&local_ref) && !(removes_folder && is_same_path(&entry.path, &plan.root))
        };
        if read_worktrees(machine, &plan.repo)?.iter().any(is_used) {
            return Err(stopped("a worktree still uses the branch"));
        }
    }
    let Some(base) = refs.iter().find(|found| found.name == *base_ref) else {
        return Err(stopped("the base of the branch is gone"));
    };
    if !read_merge_state(machine, &plan.repo, commit.as_str(), &base.id)?.is_merged() {
        return Err(stopped("Atelier cannot confirm any more that the base has every change"));
    }
    if plan.parts.contains(&CleanUpPart::RemoteBranch) {
        let theirs = CommitId::parse(plan.remote_commit.as_deref().unwrap_or_default())?;
        machine
            .git(&plan.repo, &["merge-base", "--is-ancestor", theirs.as_str(), commit.as_str()])
            .map_err(|_| stopped("the branch on the remote has other commits"))?;
    }
    Ok(())
}

fn remove_folder(machine: &dyn GitMachine, plan: &CleanUpPlan) -> Result<(), AppError> {
    if !is_there(machine, &plan.root)? && !is_known(machine, plan)? {
        return Ok(());
    }
    machine.wait_until_unused(&plan.root)?;
    // Git looks once more for uncommitted files, which a configuration must not hide from it.
    let removed = machine.git(&plan.repo, &["-c", "status.showUntrackedFiles=normal", "worktree", "remove", "--", &plan.root]);
    if removed.is_ok() && is_there(machine, &plan.root)? {
        // What is still there afterwards is reported below.
        machine.remove_links_left(&plan.root).ok();
    }
    if (removed.is_ok() || !is_known(machine, plan)?) && is_there(machine, &plan.root)? {
        return Err(AppError::git(leftovers(&plan.root)));
    }
    removed.map(|_| ())
}

fn delete_local_branch(machine: &dyn GitMachine, plan: &CleanUpPlan) -> Result<(), AppError> {
    let (branch, commit) = (plan.branch.as_deref().unwrap_or_default(), plan.commit.as_deref().unwrap_or_default());
    let local_ref = format!("refs/heads/{branch}");
    let (replies, _) = machine.ask(&[refs_ask(&plan.repo, std::slice::from_ref(&local_ref))])?;
    if !parse_refs(&replies[0])?.iter().any(|found| found.name == local_ref) {
        return Ok(());
    }
    // `git branch -d` refuses a squash merge, and `-D` deletes whatever the branch has by then.
    machine.git(&plan.repo, &["update-ref", "--no-deref", "-d", &local_ref, commit])?;
    // Fails when the branch has no settings.
    machine.git(&plan.repo, &["config", "--local", "--remove-section", &format!("branch.{branch}")]).ok();
    Ok(())
}

fn delete_remote_branch(machine: &dyn GitMachine, plan: &CleanUpPlan) -> Result<(), AppError> {
    let full = format!("refs/heads/{}", plan.branch.as_deref().unwrap_or_default());
    let checked = plan.remote_commit.as_deref().unwrap_or_default();
    let found = machine.git(&plan.repo, &["ls-remote", PUSH_REMOTE, &full])?;
    // The host may have deleted it when it merged.
    let Some(id) = found.lines().find_map(|line| line.strip_suffix(full.as_str())?.strip_suffix('\t')) else { return Ok(()) };
    if id != checked {
        return Err(AppError::git("the branch on the remote has changed since it was last read"));
    }
    let lease = format!("--force-with-lease={full}:{checked}");
    machine.git(&plan.repo, &["push", &lease, PUSH_REMOTE, &format!(":{full}")]).map(|_| ())
}

/// `check_only` runs every check and deletes nothing.
fn clean_up_on(machine: &dyn GitMachine, plan: &CleanUpPlan, check_only: bool) -> Result<CleanUpResult, AppError> {
    let wants = |part: CleanUpPart| plan.parts.contains(&part);
    if wants(CleanUpPart::Folder) {
        check_folder(machine, plan)?;
    }
    if wants(CleanUpPart::LocalBranch) || wants(CleanUpPart::RemoteBranch) {
        check_branches(machine, plan)?;
    }
    let mut result = CleanUpResult::default();
    if check_only {
        return Ok(result);
    }
    type Step = fn(&dyn GitMachine, &CleanUpPlan) -> Result<(), AppError>;
    let steps: [(CleanUpPart, Step); 3] = [
        (CleanUpPart::Folder, remove_folder),
        (CleanUpPart::LocalBranch, delete_local_branch),
        (CleanUpPart::RemoteBranch, delete_remote_branch),
    ];
    for (part, delete) in steps.into_iter().filter(|(part, _)| wants(*part)) {
        if let Err(error) = delete(machine, plan) {
            result.failed = Some(CleanUpFailure { part, message: error.message });
            break;
        }
        result.done.push(part);
    }
    Ok(result)
}

fn read_ignored_files_on(machine: &dyn GitMachine, folder: &str) -> Result<IgnoredFiles, AppError> {
    let (replies, _) = machine.ask(&status_asks(folder))?;
    Ok(parse_status(&replies[0], &replies[1])?.ignored)
}

async fn on_machine<T: Send + 'static>(
    machine: impl GitMachine + Send + 'static,
    work: impl FnOnce(&dyn GitMachine) -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(move || work(&machine)).await.map_err(AppError::io)?
}

#[tauri::command]
pub async fn read_finish_state(folder: String, fetch: bool) -> Result<FinishState, AppError> {
    on_machine(ThisMachine, move |machine| read_finish_state_on(machine, &folder, fetch)).await
}

#[tauri::command]
pub async fn read_remote_finish_state(host: String, folder: String, fetch: bool) -> Result<FinishState, AppError> {
    on_machine(RemoteMachine { host }, move |machine| read_finish_state_on(machine, &folder, fetch)).await
}

#[tauri::command]
pub async fn read_ignored_files(folder: String) -> Result<IgnoredFiles, AppError> {
    on_machine(ThisMachine, move |machine| read_ignored_files_on(machine, &folder)).await
}

#[tauri::command]
pub async fn read_remote_ignored_files(host: String, folder: String) -> Result<IgnoredFiles, AppError> {
    on_machine(RemoteMachine { host }, move |machine| read_ignored_files_on(machine, &folder)).await
}

#[tauri::command]
pub async fn clean_up_worktree(plan: CleanUpPlan, check_only: bool) -> Result<CleanUpResult, AppError> {
    on_machine(ThisMachine, move |machine| clean_up_on(machine, &plan, check_only)).await
}

#[tauri::command]
pub async fn clean_up_remote_worktree(host: String, plan: CleanUpPlan, check_only: bool) -> Result<CleanUpResult, AppError> {
    on_machine(RemoteMachine { host }, move |machine| clean_up_on(machine, &plan, check_only)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::branch_base::BranchBase;
    use crate::commands::git_test_support::{git_path, link_folder, run_git, set_test_identity, slash_path, unique_test_dir};
    use std::path::{Path, PathBuf};
    use CleanUpPart::{Folder, LocalBranch, RemoteBranch};

    const BRANCH: &str = "feat/it's-$(here)";

    /// A repository with a remote of its own and one linked worktree, all in a temporary folder.
    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let dir = git_path(&unique_test_dir("finish"));
            let fixture = Fixture(dir);
            for (name, args) in [("origin.git", vec!["init", "-q", "--bare", "-b", "main"]), ("repo", vec!["init", "-q", "-b", "main"])] {
                std::fs::create_dir_all(fixture.0.join(name)).unwrap();
                run_git(&fixture.0.join(name), &args);
            }
            let repo = fixture.repo();
            set_test_identity(&repo);
            run_git(&repo, &["config", "core.autocrlf", "false"]);
            fixture.commit(&repo, &[("a.txt", "1\n2\n3\n4\n5\n6\n7\n8\n9\n"), (".gitignore", ".env.local\nvar/\n")]);
            run_git(&repo, &["remote", "add", "origin", &fixture.origin()]);
            run_git(&repo, &["push", "-q", "-u", "origin", "main"]);
            run_git(&repo, &["worktree", "add", "-q", "-b", BRANCH, fixture.wt().to_str().unwrap()]);
            fixture
        }

        fn origin(&self) -> String {
            slash_path(&self.0.join("origin.git"))
        }

        fn repo(&self) -> PathBuf {
            self.0.join("repo")
        }

        fn wt(&self) -> PathBuf {
            self.0.join("it's a $(worktree)")
        }

        fn commit(&self, dir: &Path, files: &[(&str, &str)]) {
            for (name, content) in files {
                std::fs::write(dir.join(name), content).unwrap();
            }
            run_git(dir, &["add", "-A"]);
            run_git(dir, &["commit", "-q", "--allow-empty", "-m", "change"]);
        }

        /// Lands the changes of the branch on main as one new commit, as a host does.
        fn squash(&self) {
            run_git(&self.repo(), &["merge", "-q", "--squash", BRANCH]);
            run_git(&self.repo(), &["commit", "-q", "-m", "squashed"]);
            self.push_main();
        }

        fn push_main(&self) {
            run_git(&self.repo(), &["push", "-q", "origin", "main"]);
        }

        fn push_branch(&self) {
            run_git(&self.wt(), &["push", "-q", "-u", "origin", "HEAD"]);
        }

        fn state(&self, machine: &dyn GitMachine) -> FinishState {
            read_finish_state_on(machine, self.wt().to_str().unwrap(), false).unwrap()
        }

        fn plan(&self, machine: &dyn GitMachine, parts: &[CleanUpPart]) -> CleanUpPlan {
            let state = self.state(machine);
            CleanUpPlan {
                root: state.root,
                repo: state.repo,
                branch: state.branch,
                commit: state.commit.map(|id| id.as_str().to_string()),
                base_ref: state.base.map(|base| base.full_ref),
                ignored_id: state.ignored.id,
                parts: parts.to_vec(),
                remote_commit: state.remote.and_then(|remote| Some(remote.commit?.as_str().to_string())),
            }
        }

        fn has(&self, dir: &Path, full_ref: &str) -> bool {
            git2::Repository::open(dir).unwrap().find_reference(full_ref).is_ok()
        }

        fn has_local_branch(&self) -> bool {
            self.has(&self.repo(), &format!("refs/heads/{BRANCH}"))
        }

        fn has_remote_branch(&self) -> bool {
            self.has(&self.0.join("origin.git"), &format!("refs/heads/{BRANCH}"))
        }

        /// The clean-up stops, and everything is still there.
        fn assert_refused(&self, machine: &dyn GitMachine, plan: &CleanUpPlan, why: &str) {
            let error = clean_up_on(machine, plan, false).expect_err(why).message;
            assert!(error.contains(why), "{error}");
            assert!(self.wt().join("a.txt").exists() && self.has_local_branch(), "{why}");
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).ok();
        }
    }

    // Every case runs on this machine and through the scripts for a remote one.
    fn on_both(case: impl Fn(&dyn GitMachine, Fixture)) {
        case(&ThisMachine, Fixture::new());
        #[cfg(unix)]
        case(&crate::commands::git_machine::ScriptsRunHere, Fixture::new());
    }

    fn is_unknown(state: &FinishState) -> bool {
        matches!(state.merge, MergeState::Unknown { .. })
    }

    #[test]
    fn reads_each_step_from_git() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            std::fs::create_dir_all(fx.wt().join("sub/var")).unwrap();
            for (name, content) in [("a.txt", "changed\n"), ("new.txt", "new\n"), (".env.local", "KEY=1\n"), ("sub/var/log", "x\n")] {
                std::fs::write(fx.wt().join(name), content).unwrap();
            }
            let state = read_finish_state_on(machine, fx.wt().join("sub").to_str().unwrap(), false).unwrap();
            assert_eq!((state.root.as_str(), state.prefix.as_str()), (slash_path(&fx.wt()).as_str(), "sub/"));
            assert_eq!((state.blocker, state.branch.as_deref(), state.uncommitted, state.commits), (None, Some(BRANCH), 2, 1));
            assert_eq!((state.ignored.count, state.ignored.names), (2, vec![".env.local".to_string(), "sub/".to_string()]));
            let base = state.base.unwrap();
            assert_eq!((base.name.as_str(), base.branch.as_str()), ("origin/main", "main"));
            assert_eq!(base.remote_url, Some(fx.origin()));
            assert_eq!(state.remote.unwrap().unpushed, None);
            assert_eq!(state.merge, MergeState::NotMerged);
            fx.push_branch();
            fx.commit(&fx.wt(), &[]);
            let remote = fx.state(machine).remote.unwrap();
            assert_eq!((remote.unpushed, remote.deletable), (Some(1), true));
        });
    }

    #[test]
    fn a_folder_with_untracked_files_hidden_by_the_configuration_is_not_clean() {
        on_both(|machine, fx| {
            run_git(&fx.repo(), &["config", "status.showUntrackedFiles", "no"]);
            let plan = fx.plan(machine, &[Folder]);
            std::fs::write(fx.wt().join("only-copy.txt"), "x").unwrap();
            assert_eq!(fx.state(machine).uncommitted, 1);
            fx.assert_refused(machine, &plan, "uncommitted");
        });
    }

    #[test]
    fn names_the_files_whose_changes_git_was_told_to_skip() {
        on_both(|machine, fx| {
            run_git(&fx.wt(), &["update-index", "--skip-worktree", "a.txt"]);
            std::fs::write(fx.wt().join("a.txt"), "my settings\n").unwrap();
            let state = fx.state(machine);
            assert_eq!((state.uncommitted, state.ignored.names), (0, vec!["a.txt".to_string()]));
            assert_eq!(read_ignored_files_on(machine, &state.root).unwrap().count, 1);
            assert!(read_ignored_files_on(machine, fx.0.to_str().unwrap()).is_err(), "never an empty list instead of an error");
        });
    }

    #[test]
    fn a_real_merge_stays_merged_even_when_it_was_reverted() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            run_git(&fx.repo(), &["merge", "-q", "--no-ff", "--no-edit", BRANCH]);
            assert_eq!(fx.state(machine).merge, MergeState::NotMerged, "only merged here, not on the remote");
            fx.push_main();
            assert_eq!(fx.state(machine).merge, MergeState::SameCommits);
            run_git(&fx.repo(), &["revert", "--no-edit", "-m", "1", "HEAD"]);
            fx.push_main();
            assert_eq!(fx.state(machine).merge, MergeState::SameCommits);
        });
    }

    #[test]
    fn a_squash_or_a_rebase_is_merged_until_it_is_reverted() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.commit(&fx.wt(), &[("a.txt", "1\n2\n3\n4\n5\n6\n7\n8\nnine\n")]);
            fx.squash();
            fx.commit(&fx.repo(), &[("a.txt", "one\n2\n3\n4\n5\n6\n7\n8\nnine\n"), ("c.txt", "later\n")]);
            fx.push_main();
            assert_eq!(fx.state(machine).merge, MergeState::SameChanges);
            run_git(&fx.repo(), &["revert", "--no-edit", "HEAD~1"]);
            fx.push_main();
            assert_eq!(fx.state(machine).merge, MergeState::NotMerged);
        });
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.commit(&fx.wt(), &[("c.txt", "two\n")]);
            fx.commit(&fx.repo(), &[("d.txt", "elsewhere\n")]);
            run_git(&fx.repo(), &["cherry-pick", &format!("{BRANCH}~1"), BRANCH]);
            fx.push_main();
            assert_eq!(fx.state(machine).merge, MergeState::SameChanges);
        });
    }

    #[test]
    fn a_squash_that_was_reverted_after_the_branch_took_it_back_is_not_merged() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.squash();
            run_git(&fx.wt(), &["merge", "-q", "--no-edit", "main"]);
            fx.commit(&fx.wt(), &[("c.txt", "two\n")]);
            run_git(&fx.repo(), &["revert", "--no-edit", "HEAD"]);
            run_git(&fx.repo(), &["cherry-pick", BRANCH]);
            fx.push_main();
            assert!(is_unknown(&fx.state(machine)), "{:?}", fx.state(machine).merge);
        });
    }

    #[test]
    fn a_branch_that_took_main_before_its_squash_is_merged() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.commit(&fx.repo(), &[("c.txt", "elsewhere\n")]);
            run_git(&fx.wt(), &["merge", "-q", "--no-edit", "main"]);
            fx.squash();
            assert_eq!(fx.state(machine).merge, MergeState::SameChanges);
        });
    }

    #[test]
    fn commits_that_undo_each_other_are_not_merged() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            run_git(&fx.wt(), &["revert", "--no-edit", "HEAD"]);
            assert!(is_unknown(&fx.state(machine)));
        });
    }

    #[test]
    fn a_commit_made_after_the_merge_is_not_merged() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.squash();
            fx.commit(&fx.wt(), &[("c.txt", "forgotten\n")]);
            assert_eq!(fx.state(machine).merge, MergeState::NotMerged);
        });
    }

    #[test]
    fn a_squash_edited_on_the_same_lines_cannot_be_confirmed() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("a.txt", "one\n2\n3\n4\n5\n6\n7\n8\n9\n")]);
            fx.commit(&fx.repo(), &[("a.txt", "ONE\n2\n3\n4\n5\n6\n7\n8\n9\n")]);
            fx.push_main();
            assert!(is_unknown(&fx.state(machine)));
        });
    }

    #[test]
    fn merge_rules_that_keep_the_side_of_the_base_do_not_read_as_merged() {
        on_both(|machine, fx| {
            run_git(&fx.repo(), &["config", "merge.ours.driver", "true"]);
            fx.commit(&fx.wt(), &[(".gitattributes", "a.txt merge=ours\n")]);
            fx.squash();
            fx.commit(&fx.wt(), &[("a.txt", "branch\n")]);
            fx.commit(&fx.repo(), &[("a.txt", "main\n")]);
            fx.push_main();
            assert!(!fx.state(machine).merge.is_merged());
        });
        on_both(|machine, fx| {
            run_git(&fx.repo(), &["config", "merge.ours.driver", "true"]);
            std::fs::create_dir_all(fx.repo().join(".git/info")).unwrap();
            std::fs::write(fx.repo().join(".git/info/attributes"), "a.txt merge=ours\n").unwrap();
            fx.commit(&fx.wt(), &[("a.txt", "branch\n")]);
            fx.commit(&fx.repo(), &[("a.txt", "main\n")]);
            fx.push_main();
            assert!(!fx.state(machine).merge.is_merged());
        });
    }

    #[test]
    fn the_merge_rules_of_the_user_do_not_read_as_merged() {
        let setups: [fn(&Fixture); 2] = [
            |fx| {
                std::fs::write(fx.0.join("rules"), "* merge=ours\n").unwrap();
                run_git(&fx.repo(), &["config", "core.attributesFile", fx.0.join("rules").to_str().unwrap()]);
            },
            |fx| run_git(&fx.repo(), &["config", "merge.default", "ours"]),
        ];
        for setup in setups {
            on_both(|machine, fx| {
                run_git(&fx.repo(), &["config", "merge.ours.driver", "true"]);
                setup(&fx);
                fx.commit(&fx.wt(), &[("a.txt", "branch\n")]);
                fx.commit(&fx.repo(), &[("a.txt", "main\n")]);
                fx.push_main();
                assert!(!fx.state(machine).merge.is_merged());
            });
        }
    }

    #[test]
    fn a_branch_is_never_compared_with_itself() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.push_branch();
            run_git(&fx.wt(), &["config", &format!("branch.{BRANCH}.atelier-base"), &format!("origin/{BRANCH}")]);
            let state = fx.state(machine);
            assert!(is_unknown(&state) && !state.remote.unwrap().deletable);
            fx.assert_refused(machine, &fx.plan(machine, &[Folder, LocalBranch, RemoteBranch]), "other branches start");
            assert!(fx.has_remote_branch());
        });
        // The branch that others start from, whatever it is compared with.
        on_both(|machine, fx| {
            run_git(&fx.repo(), &["checkout", "-q", "-b", "elsewhere"]);
            run_git(&fx.wt(), &["checkout", "-q", "main"]);
            run_git(&fx.wt(), &["config", "branch.main.atelier-base", "elsewhere"]);
            let state = fx.state(machine);
            assert!(is_unknown(&state) && !state.remote.unwrap().deletable);
        });
    }

    #[test]
    fn a_base_that_is_not_known_or_gone_is_not_merged() {
        on_both(|machine, fx| {
            run_git(&fx.wt(), &["config", &format!("branch.{BRANCH}.atelier-base"), "gone"]);
            let state = fx.state(machine);
            assert!(is_unknown(&state) && state.base.is_none());
        });
    }

    #[test]
    fn checking_fetches_first_and_a_remote_that_does_not_answer_confirms_nothing() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.squash();
            run_git(&fx.repo(), &["update-ref", "refs/remotes/origin/main", "main~1"]);
            assert_eq!(fx.state(machine).merge, MergeState::NotMerged);
            let checked = || read_finish_state_on(machine, fx.wt().to_str().unwrap(), true).unwrap();
            assert_eq!(checked().merge, MergeState::SameChanges);
            std::fs::rename(fx.0.join("origin.git"), fx.0.join("away.git")).unwrap();
            assert!(is_unknown(&checked()));
        });
    }

    #[test]
    fn deletes_what_was_confirmed_and_nothing_else() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.push_branch();
            fx.squash();
            std::fs::write(fx.wt().join(".env.local"), "KEY=1\n").unwrap();
            let plan = fx.plan(machine, &[Folder, LocalBranch]);
            assert_eq!(clean_up_on(machine, &plan, true).unwrap(), CleanUpResult::default());
            assert!(fx.wt().exists() && fx.has_local_branch(), "a check deletes nothing");
            assert_eq!(clean_up_on(machine, &plan, false).unwrap(), CleanUpResult { done: vec![Folder, LocalBranch], failed: None });
            assert!(!fx.wt().exists() && !fx.has_local_branch() && fx.has_remote_branch());
            let config = std::fs::read_to_string(fx.repo().join(".git/config")).unwrap();
            assert!(!config.contains("it's-$(here)") && config.contains("branch \"main\""), "{config}");
            let rest = CleanUpPlan { parts: vec![Folder, LocalBranch, RemoteBranch], ..plan };
            assert_eq!(clean_up_on(machine, &rest, false).unwrap().done.len(), 3, "what is gone already is done");
            assert!(!fx.has_remote_branch() && fx.has(&fx.0.join("origin.git"), "refs/heads/main"));
        });
    }

    #[test]
    fn a_failure_says_what_is_left_and_only_that_is_tried_again() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.push_branch();
            fx.squash();
            let plan = fx.plan(machine, &[Folder, LocalBranch, RemoteBranch]);
            std::fs::rename(fx.0.join("origin.git"), fx.0.join("away.git")).unwrap();
            let result = clean_up_on(machine, &plan, false).unwrap();
            assert_eq!((result.done, result.failed.unwrap().part), (vec![Folder, LocalBranch], RemoteBranch));
            std::fs::rename(fx.0.join("away.git"), fx.0.join("origin.git")).unwrap();
            assert!(fx.has_remote_branch());
            let rest = CleanUpPlan { parts: vec![RemoteBranch], ..plan };
            assert_eq!(clean_up_on(machine, &rest, false).unwrap(), CleanUpResult { done: vec![RemoteBranch], failed: None });
            assert!(!fx.has_remote_branch());
        });
    }

    #[test]
    fn stops_when_something_changed_after_the_confirmation() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.squash();
            let parts = [Folder, LocalBranch];
            let plan = fx.plan(machine, &parts);

            std::fs::write(fx.wt().join("new.txt"), "x").unwrap();
            fx.assert_refused(machine, &plan, "uncommitted");
            run_git(&fx.wt(), &["add", "-A"]);
            fx.assert_refused(machine, &plan, "uncommitted");
            run_git(&fx.wt(), &["commit", "-q", "-m", "late"]);
            fx.assert_refused(machine, &plan, "new commit");
            run_git(&fx.wt(), &["reset", "-q", "--hard", "HEAD~1"]);

            std::fs::write(fx.wt().join(".env.local"), "KEY=1\n").unwrap();
            fx.assert_refused(machine, &plan, "ignores have changed");
            std::fs::remove_file(fx.wt().join(".env.local")).unwrap();

            run_git(&fx.wt(), &["checkout", "-q", "-b", "other"]);
            fx.assert_refused(machine, &plan, "another branch");
            run_git(&fx.wt(), &["checkout", "-q", BRANCH]);

            run_git(&fx.repo(), &["revert", "--no-edit", "HEAD"]);
            fx.push_main();
            fx.assert_refused(machine, &plan, "cannot confirm");
        });
    }

    #[test]
    fn a_branch_that_moved_after_its_folder_was_removed_is_kept() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.squash();
            let plan = fx.plan(machine, &[Folder, LocalBranch]);
            clean_up_on(machine, &CleanUpPlan { parts: vec![Folder], ..plan.clone() }, false).unwrap();
            run_git(&fx.repo(), &["update-ref", &format!("refs/heads/{BRANCH}"), "main"]);
            let rest = CleanUpPlan { parts: vec![LocalBranch], ..plan };
            assert!(clean_up_on(machine, &rest, false).unwrap_err().message.contains("new commit"));
            assert!(delete_local_branch(machine, &rest).is_err(), "git compares the commit again as it deletes");
            assert!(fx.has_local_branch());
        });
    }

    #[test]
    fn a_branch_that_is_not_merged_is_never_deleted_but_its_folder_can_be() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.push_branch();
            fx.assert_refused(machine, &fx.plan(machine, &[Folder, LocalBranch]), "cannot confirm");
            fx.assert_refused(machine, &fx.plan(machine, &[RemoteBranch]), "cannot confirm");
            assert!(fx.has_remote_branch());
            let plan = fx.plan(machine, &[Folder]);
            assert_eq!(clean_up_on(machine, &plan, false).unwrap().done, [Folder]);
            assert!(!fx.wt().exists() && fx.has_local_branch());
        });
    }

    #[test]
    fn a_branch_that_a_worktree_uses_is_not_deleted() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.squash();
            fx.assert_refused(machine, &fx.plan(machine, &[LocalBranch]), "still uses");
            let second = fx.0.join("second");
            run_git(&fx.repo(), &["worktree", "add", "-q", "--force", second.to_str().unwrap(), BRANCH]);
            fx.assert_refused(machine, &fx.plan(machine, &[Folder, LocalBranch]), "still uses");
        });
    }

    #[test]
    fn a_commit_that_someone_else_pushed_keeps_the_remote_branch() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.push_branch();
            fx.squash();
            let plan = fx.plan(machine, &[RemoteBranch]);
            let branch_ref = format!("HEAD:refs/heads/{BRANCH}");
            fx.commit(&fx.repo(), &[("theirs.txt", "x\n")]);
            run_git(&fx.repo(), &["push", "-q", "--force", fx.0.join("origin.git").to_str().unwrap(), &branch_ref]);
            let result = clean_up_on(machine, &plan, false).unwrap();
            assert_eq!((result.done, result.failed.unwrap().part), (vec![], RemoteBranch));
            assert!(fx.has_remote_branch());
            run_git(&fx.repo(), &["fetch", "-q", "origin"]);
            assert!(!fx.state(machine).remote.unwrap().deletable);
            assert!(clean_up_on(machine, &fx.plan(machine, &[RemoteBranch]), false).is_err());
            assert!(fx.has_remote_branch());
        });
    }

    #[test]
    fn a_detached_folder_goes_only_when_a_branch_has_its_commits() {
        on_both(|machine, fx| {
            run_git(&fx.wt(), &["checkout", "-q", "--detach"]);
            let state = fx.state(machine);
            assert!(state.branch.is_none() && state.kept_by_branch && is_unknown(&state));
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            assert!(!fx.state(machine).kept_by_branch);
            fx.assert_refused(machine, &fx.plan(machine, &[Folder]), "no branch has");
            run_git(&fx.wt(), &["branch", "keeper"]);
            assert_eq!(clean_up_on(machine, &fx.plan(machine, &[Folder]), false).unwrap().done, [Folder]);
        });
    }

    #[test]
    fn refuses_what_git_or_atelier_cannot_remove_safely() {
        on_both(|machine, fx| {
            let blocker = |expected: Blocker| {
                assert_eq!(fx.state(machine).blocker, Some(expected));
                fx.assert_refused(machine, &fx.plan(machine, &[Folder]), "can no longer be removed");
            };
            run_git(&fx.repo(), &["worktree", "lock", fx.wt().to_str().unwrap()]);
            blocker(Blocker::Locked);
            run_git(&fx.repo(), &["worktree", "unlock", fx.wt().to_str().unwrap()]);

            let nested = fx.wt().join("var/nested");
            run_git(&fx.repo(), &["worktree", "add", "-q", "-b", "nested", nested.to_str().unwrap()]);
            blocker(Blocker::NestedWorktree);
            run_git(&fx.repo(), &["worktree", "remove", nested.to_str().unwrap()]);

            run_git(&fx.wt(), &["bisect", "start"]);
            blocker(Blocker::PausedOperation);
            run_git(&fx.wt(), &["bisect", "reset"]);

            run_git(&fx.wt(), &["update-index", "--add", "--cacheinfo", "160000,1111111111111111111111111111111111111111,module"]);
            std::fs::create_dir(fx.wt().join("module")).unwrap();
            run_git(&fx.wt(), &["commit", "-q", "-m", "module"]);
            blocker(Blocker::Submodules);

            let main = read_finish_state_on(machine, fx.repo().to_str().unwrap(), false).unwrap();
            assert_eq!(main.blocker, Some(Blocker::MainWorktree));
        });
    }

    #[test]
    fn files_left_by_a_partial_removal_are_never_deleted_blindly() {
        on_both(|machine, fx| {
            // Inside the main checkout, so that git finds that one once the link is gone.
            let inside = fx.repo().join("var/wt");
            std::fs::create_dir_all(fx.repo().join("var")).unwrap();
            run_git(&fx.repo(), &["worktree", "move", fx.wt().to_str().unwrap(), inside.to_str().unwrap()]);
            let state = read_finish_state_on(machine, inside.to_str().unwrap(), false).unwrap();
            let plan = CleanUpPlan {
                root: state.root,
                repo: state.repo,
                branch: state.branch,
                commit: state.commit.map(|id| id.as_str().to_string()),
                base_ref: state.base.map(|base| base.full_ref),
                ignored_id: state.ignored.id,
                parts: vec![Folder, LocalBranch],
                remote_commit: None,
            };
            std::fs::remove_file(inside.join(".git")).unwrap();
            run_git(&fx.repo(), &["worktree", "prune"]);
            let error = clean_up_on(machine, &plan, false).unwrap_err();
            assert!(error.message.contains("files or links are left in"), "{}", error.message);
            assert!(inside.join("a.txt").exists() && fx.has_local_branch());
            std::fs::remove_dir_all(&inside).unwrap();
            assert_eq!(clean_up_on(machine, &plan, false).unwrap().done, [Folder, LocalBranch]);
        });
    }

    /// Answers like the machine it wraps, except that Git cannot remove a worktree.
    struct CannotRemove<'a>(&'a dyn GitMachine);

    impl GitMachine for CannotRemove<'_> {
        fn ask(&self, asks: &[Ask]) -> Result<(Vec<Reply>, String), AppError> {
            let removes = |ask: &Ask| matches!(ask, Ask::Git { args, .. } if args.iter().any(|arg| arg == "remove"));
            if asks.iter().any(removes) {
                return Ok((vec![Reply { code: 128, out: vec![] }], "fatal: permission denied".to_string()));
            }
            self.0.ask(asks)
        }

        fn branch_base(&self, folder: &str) -> Result<crate::commands::branch_base::BranchBase, AppError> {
            self.0.branch_base(folder)
        }
    }

    #[test]
    fn no_branch_is_deleted_when_its_folder_could_not_be() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.push_branch();
            fx.squash();
            let plan = fx.plan(machine, &[Folder, LocalBranch, RemoteBranch]);
            let result = clean_up_on(&CannotRemove(machine), &plan, false).unwrap();
            assert_eq!((result.done, result.failed.unwrap().part), (vec![], Folder));
            assert!(fx.wt().join("a.txt").exists() && fx.has_local_branch() && fx.has_remote_branch());
        });
    }

    #[test]
    fn a_local_base_is_judged_by_its_copy_on_the_remote() {
        on_both(|machine, fx| {
            run_git(&fx.wt(), &["config", &format!("branch.{BRANCH}.atelier-base"), "main"]);
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            run_git(&fx.repo(), &["merge", "-q", "--no-ff", "--no-edit", BRANCH]);
            assert_eq!(fx.state(machine).merge, MergeState::NotMerged, "through its upstream");
            run_git(&fx.repo(), &["branch", "--unset-upstream", "main"]);
            assert_eq!(fx.state(machine).merge, MergeState::NotMerged, "through the branch of the same name");
            fx.push_main();
            assert_eq!(fx.state(machine).merge, MergeState::SameCommits);
        });
    }

    #[test]
    fn a_local_base_with_another_name_on_the_remote_is_judged_there() {
        on_both(|machine, fx| {
            run_git(&fx.repo(), &["checkout", "-q", "-b", "dev"]);
            run_git(&fx.repo(), &["push", "-q", "-u", "origin", "dev:develop"]);
            run_git(&fx.wt(), &["config", &format!("branch.{BRANCH}.atelier-base"), "dev"]);
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            run_git(&fx.repo(), &["merge", "-q", "--no-ff", "--no-edit", BRANCH]);
            let state = fx.state(machine);
            assert_eq!((state.base.unwrap().name.as_str(), state.merge), ("origin/develop", MergeState::NotMerged));
            run_git(&fx.repo(), &["push", "-q", "origin", "dev:develop"]);
            assert_eq!(fx.state(machine).merge, MergeState::SameCommits);

            run_git(&fx.repo(), &["checkout", "-q", "main"]);
            run_git(&fx.wt(), &["checkout", "-q", "dev"]);
            run_git(&fx.wt(), &["config", "branch.dev.atelier-base", "dev"]);
            assert!(is_unknown(&fx.state(machine)), "never compared with itself under its other name");
        });
    }

    #[test]
    fn a_base_on_another_remote_is_fetched_from_there() {
        on_both(|machine, fx| {
            let theirs = slash_path(&fx.0.join("team/upstream.git"));
            std::fs::create_dir_all(&theirs).unwrap();
            run_git(Path::new(&theirs), &["init", "-q", "--bare", "-b", "main"]);
            run_git(&fx.repo(), &["remote", "add", "team/upstream", &theirs]);
            run_git(&fx.repo(), &["push", "-q", "team/upstream", "main"]);
            run_git(&fx.wt(), &["config", &format!("branch.{BRANCH}.atelier-base"), "team/upstream/main"]);
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            run_git(&fx.repo(), &["merge", "-q", "--squash", BRANCH]);
            run_git(&fx.repo(), &["commit", "-q", "-m", "squashed"]);
            run_git(&fx.repo(), &["push", "-q", "team/upstream", "main"]);
            run_git(&fx.repo(), &["update-ref", "refs/remotes/team/upstream/main", "main~1"]);
            assert_eq!(fx.state(machine).merge, MergeState::NotMerged);
            let state = read_finish_state_on(machine, fx.wt().to_str().unwrap(), true).unwrap();
            let base = state.base.unwrap();
            assert_eq!((base.branch.as_str(), base.remote_url), ("main", Some(theirs)));
            assert_eq!(state.merge, MergeState::SameChanges);
        });
    }

    #[test]
    fn a_branch_that_others_start_from_is_never_deleted() {
        // Merged into another branch, so that only its name protects it.
        for (name, is_default) in [("master", false), ("trunk", true)] {
            on_both(|machine, fx| {
                run_git(&fx.wt(), &["checkout", "-q", "-b", name]);
                run_git(&fx.wt(), &["config", &format!("branch.{name}.atelier-base"), "origin/main"]);
                fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
                fx.push_branch();
                run_git(&fx.repo(), &["merge", "-q", "--no-ff", "--no-edit", name]);
                fx.push_main();
                if is_default {
                    assert_eq!(fx.state(machine).merge, MergeState::SameCommits);
                    run_git(&fx.repo(), &["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk"]);
                }
                let state = fx.state(machine);
                assert!(is_unknown(&state) && !state.remote.unwrap().deletable, "{name}");
                for parts in [vec![Folder, LocalBranch], vec![RemoteBranch]] {
                    let error = clean_up_on(machine, &fx.plan(machine, &parts), false).unwrap_err();
                    assert!(error.message.contains("other branches start"), "{}", error.message);
                }
                assert!(fx.wt().exists() && fx.has(&fx.repo(), &format!("refs/heads/{name}")));
                assert!(fx.has(&fx.0.join("origin.git"), &format!("refs/heads/{name}")));
            });
        }
    }

    #[test]
    fn every_paused_operation_keeps_the_folder() {
        on_both(|machine, fx| {
            let git_dir = git2::Repository::open(fx.wt()).unwrap().path().to_path_buf();
            let plan = fx.plan(machine, &[Folder]);
            for name in ["rebase-merge", "rebase-apply", "sequencer", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG"] {
                std::fs::create_dir(git_dir.join(name)).unwrap();
                assert_eq!(fx.state(machine).blocker, Some(Blocker::PausedOperation), "{name}");
                fx.assert_refused(machine, &plan, "can no longer be removed");
                std::fs::remove_dir(git_dir.join(name)).unwrap();
            }
            assert_eq!(fx.state(machine).blocker, None);
        });
    }

    #[test]
    fn an_ignored_file_past_the_end_of_the_list_still_stops_the_clean_up() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[(".gitignore", "*.log\n")]);
            for n in 0..=IGNORED_NAMES_LIMIT {
                std::fs::write(fx.wt().join(format!("{n:03}.log")), "x").unwrap();
            }
            let plan = fx.plan(machine, &[Folder]);
            let before = fx.state(machine).ignored;
            assert_eq!((before.count, before.names.len()), (IGNORED_NAMES_LIMIT + 1, IGNORED_NAMES_LIMIT));
            std::fs::rename(fx.wt().join("100.log"), fx.wt().join("only-copy.log")).unwrap();
            assert_eq!(fx.state(machine).ignored.names, before.names, "nothing that is shown changed");
            fx.assert_refused(machine, &plan, "ignores have changed");
        });
    }

    #[test]
    fn git_itself_keeps_a_folder_that_got_a_file_after_the_checks() {
        on_both(|machine, fx| {
            run_git(&fx.repo(), &["config", "status.showUntrackedFiles", "no"]);
            let plan = fx.plan(machine, &[Folder]);
            std::fs::write(fx.wt().join("only-copy.txt"), "x").unwrap();
            assert!(remove_folder(machine, &plan).is_err());
            assert!(fx.wt().join("only-copy.txt").exists());
        });
    }

    #[test]
    fn a_folder_that_belongs_to_another_repository_now_is_kept() {
        on_both(|machine, fx| {
            let plan = fx.plan(machine, &[Folder]);
            run_git(&fx.repo(), &["worktree", "remove", fx.wt().to_str().unwrap()]);
            run_git(&fx.0, &["clone", "-q", &fx.origin(), "other"]);
            run_git(&fx.0.join("other"), &["worktree", "add", "-q", "-b", BRANCH, fx.wt().to_str().unwrap()]);
            let error = clean_up_on(machine, &plan, false).unwrap_err().message;
            assert!(error.contains("belongs to another repository"), "{error}");
            assert!(fx.wt().join("a.txt").exists());
        });
    }

    #[test]
    fn a_folder_that_cannot_be_read_is_not_called_a_leftover() {
        on_both(|machine, fx| {
            let plan = fx.plan(machine, &[Folder]);
            let index = git2::Repository::open(fx.wt()).unwrap().path().join("index");
            std::fs::write(index, "damaged").unwrap();
            fx.assert_refused(machine, &plan, "could not read the files");
        });
    }

    #[test]
    fn a_remote_branch_that_the_host_deleted_is_done() {
        on_both(|machine, fx| {
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.push_branch();
            fx.squash();
            let plan = fx.plan(machine, &[RemoteBranch]);
            run_git(&fx.0.join("origin.git"), &["update-ref", "-d", &format!("refs/heads/{BRANCH}")]);
            assert_eq!(clean_up_on(machine, &plan, false).unwrap(), CleanUpResult { done: vec![RemoteBranch], failed: None });
        });
    }

    #[test]
    fn a_history_joined_too_many_times_cannot_be_confirmed() {
        let fx = Fixture::new();
        for n in 0..=JOINED_HISTORIES_LIMIT {
            fx.commit(&fx.repo(), &[("c.txt", &format!("{n}\n"))]);
            fx.commit(&fx.wt(), &[("b.txt", &format!("{n}\n"))]);
            run_git(&fx.wt(), &["merge", "-q", "--no-edit", "main"]);
        }
        fx.squash();
        assert_eq!(fx.state(&ThisMachine).merge, MergeState::unknown("The history of the branch is too complex."));
    }

    #[test]
    fn a_renamed_file_counts_once() {
        let reply = |text: &str| Reply { code: 0, out: text.as_bytes().to_vec() };
        let status = parse_status(&reply("R  new.txt\0?? old.txt\0 M b.txt\0!! var/\0"), &reply("")).unwrap();
        assert_eq!((status.uncommitted, status.ignored.names), (2, vec!["var/".to_string()]));
    }

    #[test]
    fn the_longest_remote_name_owns_a_branch() {
        let remotes = ["team".to_string(), "team/upstream".to_string()];
        let split = |full: &'static str| split_remote_ref(full, &remotes);
        assert_eq!(split("refs/remotes/team/upstream/feat/x"), Some(("team/upstream".to_string(), "feat/x")));
        assert_eq!(split("refs/remotes/team/feat/x"), Some(("team".to_string(), "feat/x")));
        assert_eq!(split("refs/remotes/teams/x"), None);
    }

    #[test]
    fn only_windows_paths_ignore_case() {
        assert!(is_same_path("C:/Work/App", "c:\\work\\app"));
        assert!(!is_same_path("/work/App", "/work/app"));
        assert!(!is_same_path("C:/work/app", "C:/work/app2"));
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_without_permissions_is_not_called_a_leftover() {
        use std::os::unix::fs::PermissionsExt;
        let fx = Fixture::new();
        let plan = fx.plan(&ThisMachine, &[Folder]);
        let set_mode = |mode| std::fs::set_permissions(fx.wt(), std::fs::Permissions::from_mode(mode)).unwrap();
        set_mode(0o000);
        let result = clean_up_on(&ThisMachine, &plan, false);
        set_mode(0o755);
        let message = result.unwrap_err().message;
        assert!(!message.contains("Delete that folder yourself"), "{message}");
        assert!(fx.wt().join(".git").exists());
    }

    /// Reports a removal as done and leaves a link behind, as Git for Windows does.
    struct LeavesALink<'a> {
        fx: &'a Fixture,
        and_a_file: bool,
    }

    impl GitMachine for LeavesALink<'_> {
        fn ask(&self, asks: &[Ask]) -> Result<(Vec<Reply>, String), AppError> {
            let answer = ThisMachine.ask(asks)?;
            if asks.iter().any(|ask| matches!(ask, Ask::Git { args, .. } if args.iter().any(|arg| arg == "remove"))) {
                std::fs::create_dir_all(self.fx.wt().join("var")).unwrap();
                link_folder(&self.fx.0.join("outside"), &self.fx.wt().join("var/link"));
                if self.and_a_file {
                    std::fs::write(self.fx.wt().join("late.txt"), "x").unwrap();
                }
            }
            Ok(answer)
        }

        fn branch_base(&self, folder: &str) -> Result<BranchBase, AppError> {
            ThisMachine.branch_base(folder)
        }

        fn remove_links_left(&self, folder: &str) -> Result<(), AppError> {
            ThisMachine.remove_links_left(folder)
        }
    }

    #[test]
    fn a_removal_that_git_reports_as_done_is_checked() {
        for and_a_file in [false, true] {
            let fx = Fixture::new();
            let outside = fx.0.join("outside");
            std::fs::create_dir(&outside).unwrap();
            std::fs::write(outside.join("keep.txt"), "x").unwrap();
            fx.commit(&fx.wt(), &[("b.txt", "one\n")]);
            fx.squash();
            let plan = fx.plan(&ThisMachine, &[Folder, LocalBranch]);
            let result = clean_up_on(&LeavesALink { fx: &fx, and_a_file }, &plan, false).unwrap();
            assert!(outside.join("keep.txt").exists());
            if and_a_file {
                assert!(result.done.is_empty() && fx.wt().join("late.txt").exists());
                assert!(result.failed.unwrap().message.contains("files or links are left"));
            } else {
                assert_eq!(result, CleanUpResult { done: vec![Folder, LocalBranch], failed: None });
                assert!(!fx.wt().exists());
            }
        }
    }

    // Also proves the version check: whatever Git does with the link, its target must survive.
    #[test]
    fn what_a_link_points_to_survives_the_clean_up() {
        let fx = Fixture::new();
        let outside = fx.0.join("outside");
        std::fs::create_dir_all(fx.wt().join("var")).unwrap();
        std::fs::create_dir(&outside).unwrap();
        std::fs::write(outside.join("keep.txt"), "x").unwrap();
        link_folder(&outside, &fx.wt().join("var/link"));
        let result = clean_up_on(&ThisMachine, &fx.plan(&ThisMachine, &[Folder]), false);
        assert!(outside.join("keep.txt").exists());
        match result {
            Ok(result) => assert!(result.done == [Folder] && !fx.wt().exists(), "{:?}", result.failed),
            Err(error) => assert!(cfg!(windows) && error.message.contains("is a link"), "{}", error.message),
        }
    }
}
