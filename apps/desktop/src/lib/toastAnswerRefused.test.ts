import { beforeEach, describe, expect, it, vi } from "vitest";
import { toastAnswerRefused } from "./toastAnswerRefused";

const mockToast = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: mockToast }));

describe("toastAnswerRefused", () => {
  beforeEach(() => vi.clearAllMocks());

  it("asks to read the current prompt when the prompt changed", () => {
    toastAnswerRefused("changed");
    expect(mockToast.warning).toHaveBeenCalledExactlyOnceWith("The prompt changed", {
      description: "Nothing was sent. Read the current prompt, then answer it.",
    });
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it("points to the pane when it could not be reached", () => {
    toastAnswerRefused("unavailable");
    expect(mockToast.error).toHaveBeenCalledExactlyOnceWith("Couldn't reach the pane", {
      description: "Nothing was sent. Open the pane and answer there.",
    });
    expect(mockToast.warning).not.toHaveBeenCalled();
  });
});
