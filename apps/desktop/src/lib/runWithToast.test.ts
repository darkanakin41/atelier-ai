import { describe, it, expect, vi, beforeEach } from "vitest";

const { toastSuccess, toastError } = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: toastError } }));

import { runWithToast } from "./runWithToast";

beforeEach(() => {
  toastSuccess.mockReset();
  toastError.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("runWithToast", () => {
  it("runs the action, toasts success, and returns true", async () => {
    const action = vi.fn().mockResolvedValue(undefined);
    const result = await runWithToast(action, "Done", "Failed");
    expect(action).toHaveBeenCalled();
    expect(toastSuccess).toHaveBeenCalledWith("Done");
    expect(toastError).not.toHaveBeenCalled();
    expect(result).toBe(true);
  });

  it("toasts an error, logs it, and returns false when the action rejects", async () => {
    const error = new Error("disk full");
    const action = vi.fn().mockRejectedValue(error);
    const result = await runWithToast(action, "Done", "Failed");
    expect(toastError).toHaveBeenCalledWith("Failed");
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(error);
    expect(result).toBe(false);
  });
});
