import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ChatApprovalCard } from "./ChatApprovalCard";
import type { ChatApproval } from "@/lib/chat";

const unread = vi.hoisted(() => ({ value: false }));
vi.mock("@/lib/scrollUnread", () => ({ scrollUnread: () => unread.value }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

const request: ChatApproval = {
  type: "approvalRequested", id: "r", tool: "Bash", summary: "Remove logs", detail: "rm -rf logs\u200b", subagent: true, remember: "Bash(rm *)",
};
let now = 1000;
const onAnswer = vi.fn();
const show = (over: Partial<ChatApproval> = {}) =>
  render(
    <div data-pane-focus-wrapper="s">
      <ChatApprovalCard agent="Claude" sessionId="s" request={{ ...request, ...over }} visible onAnswer={onAnswer} />
    </div>,
  );
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  now = 1000;
  unread.value = false;
  onAnswer.mockReset();
  vi.spyOn(performance, "now").mockImplementation(() => now);
});
afterEach(() => vi.restoreAllMocks());

describe("ChatApprovalCard", () => {
  it("shows the whole request, with hidden characters written out", () => {
    show();
    expect(screen.getByText("rm -rf logs<U+200B>")).toBeInTheDocument();
    expect(screen.getByText("from a subagent")).toBeInTheDocument();
    expect(screen.getByText("Bash(rm *)")).toBeInTheDocument();
  });

  it("sends each answer once there was time to read", () => {
    show();
    click("Allow");
    expect(onAnswer).not.toHaveBeenCalled();
    now += 600;
    click("Allow");
    click("Always allow");
    click("Deny");
    expect(onAnswer.mock.calls.map((c) => c[0])).toEqual([{ type: "allow", remember: false }, { type: "allow", remember: true }, { type: "deny" }]);
  });

  it("does not allow what was not read to its end, but can deny it", () => {
    show();
    now += 600;
    unread.value = true;
    click("Allow");
    expect(onAnswer).not.toHaveBeenCalled();
    click("Deny");
    expect(onAnswer).toHaveBeenCalledWith({ type: "deny" });
  });

  it("answers with Alt and a digit only from its own pane", () => {
    show();
    now += 600;
    fireEvent.keyDown(document.body, { code: "Digit1", key: "1", altKey: true });
    fireEvent.keyUp(document.body, { code: "Digit1", key: "1" });
    expect(onAnswer).not.toHaveBeenCalled();
    const allow = screen.getByRole("button", { name: "Allow" });
    allow.focus();
    fireEvent.keyDown(allow, { code: "Digit3", key: "3", altKey: true });
    expect(onAnswer.mock.calls).toEqual([[{ type: "deny" }]]);
  });

  it("offers Always allow only when the agent proposed a rule, and names a plan's answers", () => {
    show({ remember: null, tool: "ExitPlanMode" });
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Approve plan", "Keep planning"]);
  });
});
