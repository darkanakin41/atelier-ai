import { beforeEach, describe, expect, it, vi } from "vitest";

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: toastError } }));

const { branch, push } = vi.hoisted(() => ({ branch: vi.fn(), push: vi.fn() }));
vi.mock("@/lib/gitBranches", () => ({ readCurrentGitBranch: branch }));
vi.mock("@/lib/gitSync", () => ({ pushGitBranch: push }));

import { pushOfferedBranch, runGitSyncAction } from "./gitSyncAction";

beforeEach(() => toastError.mockClear());

describe("runGitSyncAction", () => {
  it("re-reads the counts after a success", async () => {
    const reload = vi.fn().mockResolvedValue(undefined);
    await expect(runGitSyncAction("Billing", () => Promise.resolve(), reload)).resolves.toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("says where and why it failed, and still re-reads the counts", async () => {
    const reload = vi.fn().mockResolvedValue(undefined);
    const onError = vi.fn();
    const error = new Error("rejected");
    await expect(runGitSyncAction("Billing", () => Promise.reject(error), reload, onError)).resolves.toBe(false);
    expect(toastError).toHaveBeenCalledWith("rejected", { description: "Billing" });
    expect(onError).toHaveBeenCalledWith(error);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("pushOfferedBranch", () => {
  beforeEach(() => push.mockReset());

  it("pushes the branch that was offered", async () => {
    branch.mockResolvedValue("feat/a");
    await pushOfferedBranch("/wt", "box", "feat/a");
    expect(push).toHaveBeenCalledWith("/wt", "box");
  });

  it.each([
    ["feat/b", "feat/a", "the branch is now feat/b"],
    [null, "feat/a", "no branch is checked out"],
    ["feat/a", null, "the branch was not known"],
  ])("pushes nothing with %s checked out when %s was offered", async (current, offered, why) => {
    branch.mockResolvedValue(current);
    await expect(pushOfferedBranch("/wt", undefined, offered)).rejects.toThrow(why);
    expect(push).not.toHaveBeenCalled();
  });
});
