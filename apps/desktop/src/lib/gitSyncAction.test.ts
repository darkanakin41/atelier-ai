import { beforeEach, describe, expect, it, vi } from "vitest";

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import { runGitSyncAction } from "./gitSyncAction";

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
