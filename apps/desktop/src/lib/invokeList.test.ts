import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { invokeList } from "./invokeList";

beforeEach(() => {
  invoke.mockReset();
});

describe("invokeList", () => {
  it("passes the command and args through and returns the list", async () => {
    invoke.mockResolvedValue(["a", "b"]);
    await expect(invokeList<string>("cmd", { folder: "/x" })).resolves.toEqual(["a", "b"]);
    expect(invoke).toHaveBeenCalledWith("cmd", { folder: "/x" });
  });

  it("coerces a null reply to an empty list", async () => {
    invoke.mockResolvedValue(null);
    await expect(invokeList<string>("cmd")).resolves.toEqual([]);
  });

  it("propagates rejections", async () => {
    invoke.mockRejectedValue(new Error("boom"));
    await expect(invokeList<string>("cmd")).rejects.toThrow("boom");
  });
});
