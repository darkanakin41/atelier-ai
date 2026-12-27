import { describe, expect, it } from "vitest";
import { buildPullRequestUrl } from "./pullRequestUrl";

const urlFor = (headUrl: string, { branch = "feat/a", base = "main", baseUrl = headUrl } = {}) =>
  buildPullRequestUrl({ headUrl, branch, baseUrl, base });

const GITHUB = "https://github.com/acme/shop/compare/main...feat/a?expand=1";

describe("buildPullRequestUrl", () => {
  it.each([
    "https://github.com/acme/shop.git",
    "https://github.com/acme/shop/",
    "https://GitHub.com/acme/shop",
    "http://github.com/acme/shop.git",
    "https://someone:secret-token@github.com/acme/shop.git",
    "git@github.com:acme/shop.git",
    "github.com:acme/shop",
    "git@github.com:/acme/shop.git",
    "ssh://git@github.com/acme/shop.git",
    "ssh://git:secret-token@github.com:22/acme/shop.git",
    "ssh://git@ssh.github.com:443/acme/shop.git",
    "git+ssh://git@github.com/acme/shop.git",
  ])("reads the remote %s", (remote) => {
    expect(urlFor(remote)).toBe(GITHUB);
  });

  it.each([
    ["git@github.acme.com:acme/shop.git", "https://github.acme.com/acme/shop/compare/main...feat/a?expand=1"],
    ["https://acme.ghe.com/acme/shop", "https://acme.ghe.com/acme/shop/compare/main...feat/a?expand=1"],
    ["git@codeberg.org:acme/shop.git", "https://codeberg.org/acme/shop/compare/main...feat/a"],
    ["https://gitea.acme.com:3000/acme/shop.git", "https://gitea.acme.com:3000/acme/shop/compare/main...feat/a"],
    ["git@bitbucket.org:acme/shop.git", "https://bitbucket.org/acme/shop/pull-requests/new?source=feat%2Fa&t=1"],
    [
      "ssh://git@gitlab.acme.com:2222/group/sub/shop.git",
      "https://gitlab.acme.com/group/sub/shop/-/merge_requests/new?merge_request%5Bsource_branch%5D=feat%2Fa&merge_request%5Btarget_branch%5D=main",
    ],
  ])("knows the page of %s", (remote, expected) => {
    expect(urlFor(remote)).toBe(expected);
  });

  it("encodes what a branch name can hold", () => {
    expect(urlFor("git@github.com:acme/shop.git", { branch: "fix/#1?&a=%20 é", base: "release/1.0" })).toBe(
      "https://github.com/acme/shop/compare/release/1.0...fix/%231%3F%26a%3D%2520%20%C3%A9?expand=1",
    );
    const gitlab = new URL(urlFor("git@gitlab.com:acme/shop.git", { branch: "a&merge_request[target_branch]=x#y" })!);
    expect(gitlab.searchParams.get("merge_request[source_branch]")).toBe("a&merge_request[target_branch]=x#y");
    expect(gitlab.searchParams.getAll("merge_request[target_branch]")).toEqual(["main"]);
  });

  it("goes from a fork to the repository that has the base", () => {
    const baseUrl = "https://github.com/acme/shop.git";
    expect(urlFor("git@github.com:me/shop.git", { baseUrl })).toBe("https://github.com/acme/shop/compare/main...me:feat/a?expand=1");
    expect(urlFor("git@gitlab.com:me/shop.git", { baseUrl: "git@gitlab.com:acme/shop.git" })).toBe(
      "https://gitlab.com/me/shop/-/merge_requests/new?merge_request%5Bsource_branch%5D=feat%2Fa",
    );
    expect(urlFor("git@gitlab.com:me/shop.git", { baseUrl })).toBeNull();
  });

  it.each([
    "https://git.acme.com/acme/shop.git",
    "https://notgithub.com/acme/shop.git",
    "https://github.com.evil.example/acme/shop.git",
    // An alias of the ssh configuration, not a host.
    "git@github:acme/shop.git",
    "git@gitlab:acme/shop.git",
    "http://gitlab.acme.com:8080/acme/shop.git",
    "https://github.com/shop.git",
    "https://github.com/acme/../shop",
    "https://github.com/acme/%2e%2e",
    "https://github.com/acme/%zz",
    "https://github.com/acme/shop/extra",
    "/srv/git/acme/shop.git",
    "C:\\git\\acme\\shop",
    "../shop.git",
    "file:///srv/git/acme/shop.git",
    "javascript:alert(1)//github.com/acme/shop",
    "ext::sh -c github.com/acme/shop",
    "https://",
    "",
  ])("offers nothing for %s", (remote) => {
    expect(urlFor(remote)).toBeNull();
  });
});
