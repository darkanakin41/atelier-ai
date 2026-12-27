type Repo = { host: string; path: string[] };

export type PullRequest = {
  /** The remote that has the branch. */
  headUrl: string;
  branch: string;
  /** The remote that has the base. */
  baseUrl: string;
  base: string;
};

// The hosts that answer ssh under another name when port 22 is blocked.
const SSH_HOSTS: Record<string, string> = {
  "ssh.github.com": "github.com",
  "altssh.gitlab.com": "gitlab.com",
  "altssh.bitbucket.org": "bitbucket.org",
};

// Such as "github.com.example.org", which only looks like the known host.
const LOOKALIKE = /^(github|gitlab)\.com\./;

const HOST_NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?$/;

function parseRepo(host: string, path: string): Repo | null {
  const name = SSH_HOSTS[host.toLowerCase()] ?? host.toLowerCase();
  if (!HOST_NAME.test(name) || LOOKALIKE.test(name)) return null;
  let segments: string[];
  try {
    segments = path
      .replace(/^\/+|\/+$/g, "")
      .replace(/\.git$/, "")
      .split("/")
      .map(decodeURIComponent);
  } catch {
    return null;
  }
  if (segments.length < 2 || segments.some((s) => s === "" || s === "." || s === "..")) return null;
  return { host: name, path: segments };
}

function parseRemote(remote: string): Repo | null {
  const text = remote.trim();
  if (/^(https?|ssh|git\+ssh):\/\//i.test(text)) {
    let url: URL;
    try {
      // Only http and https URLs have their host read alike by every engine.
      url = new URL(text.replace(/^(ssh|git\+ssh):/i, "https:"));
    } catch {
      return null;
    }
    const isHttps = /^https:/i.test(text);
    // The port of another protocol says nothing about https.
    if (/^http:/i.test(text) && url.port) return null;
    return parseRepo(isHttps ? url.host : url.hostname, url.pathname);
  }
  const scp = /^(?:[^@/:]+@)?([^@/:]+):(?!\/\/)(.+)$/.exec(text);
  return scp && parseRepo(scp[1], scp[2]);
}

const encodePath = (parts: string[]) => parts.map(encodeURIComponent).join("/");
const encodeBranch = (branch: string) => encodePath(branch.split("/"));

/** The page of the host that creates a pull request, or null for a host that is not known. */
export function buildPullRequestUrl({ headUrl, branch, baseUrl, base }: PullRequest): string | null {
  const head = parseRemote(headUrl);
  const target = parseRemote(baseUrl);
  if (!head || !target || head.host !== target.host) return null;
  const { host } = head;
  const labels = host.replace(/:\d+$/, "").split(".");
  const isFork = encodePath(head.path) !== encodePath(target.path);
  const page = (repo: Repo) => `https://${host}/${encodePath(repo.path)}`;

  if (labels.includes("gitlab")) {
    const params = new URLSearchParams({ "merge_request[source_branch]": branch });
    // For a fork, GitLab proposes the project it comes from.
    if (!isFork) params.set("merge_request[target_branch]", base);
    return `${page(head)}/-/merge_requests/new?${params}`;
  }
  if (head.path.length !== 2 || target.path.length !== 2) return null;
  if (host === "bitbucket.org") {
    return `${page(head)}/pull-requests/new?${new URLSearchParams({ source: branch, t: "1" })}`;
  }
  const isGitHub = host === "github.com" || labels[0] === "github" || host.endsWith(".ghe.com");
  const isForgejo = host === "codeberg.org" || labels.includes("gitea") || labels.includes("forgejo");
  if (!isGitHub && !isForgejo) return null;
  const from = `${isFork ? `${encodeURIComponent(head.path[0])}:` : ""}${encodeBranch(branch)}`;
  return `${page(target)}/compare/${encodeBranch(base)}...${from}${isGitHub ? "?expand=1" : ""}`;
}
