import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { mockWrite } = vi.hoisted(() => ({ mockWrite: vi.fn() }));
vi.mock("@/lib/SessionManager", () => ({
  default: { write: mockWrite },
}));

const { mockToastError } = vi.hoisted(() => ({ mockToastError: vi.fn() }));
vi.mock("sonner", () => ({
  toast: { error: mockToastError },
}));

const { mockAnnounce } = vi.hoisted(() => ({ mockAnnounce: vi.fn() }));
vi.mock("@/store/announcer", () => ({
  useAnnouncer: { getState: () => ({ announce: mockAnnounce }) },
}));

import { PermissionGate } from "./PermissionGate";

const YES_NO_SCREEN = "Do you want to proceed?\n❯ 1. Yes\n  2. No\n";
const ALLOW_DENY_SCREEN =
  "Can I get permission to run `rm -rf .`?\n❯ 1. Allow\n  2. Deny\n  3. Type something.\n  4. Chat about this\n";
const N_OPTION_SCREEN = [
  "Test permission request again — which one this time?",
  "❯ 1. Read a file",
  "  2. Run a shell command",
  "  3. Write a file",
  "  4. Type something.",
  "",
  "  5. Chat about this",
].join("\n");

beforeEach(() => {
  mockWrite.mockClear();
  mockToastError.mockClear();
  mockAnnounce.mockClear();
});

describe("PermissionGate", () => {
  it("shows a generic label when toolName is unavailable", () => {
    render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} />);
    expect(screen.getByText("Needs you")).toBeInTheDocument();
  });

  it("announces itself to the screen-reader live region on mount", () => {
    render(<PermissionGate ptyId="p1" toolName="Write" toolTarget="/a/b/SessionPane.tsx" getScreen={() => YES_NO_SCREEN} />);
    expect(mockAnnounce).toHaveBeenCalledWith("Needs you — Write: SessionPane.tsx");
  });

  it("announces the generic label when toolName/toolTarget are unavailable", () => {
    render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} />);
    expect(mockAnnounce).toHaveBeenCalledWith("Needs you");
  });

  it("announces on mount even when this pane isn't the active one", () => {
    render(<PermissionGate ptyId="p1" toolName="Write" getScreen={() => YES_NO_SCREEN} isActive={false} />);
    expect(mockAnnounce).toHaveBeenCalledWith("Needs you — Write");
  });

  it("re-announces when the poll detects a follow-up sub-prompt (option set changes without remounting)", () => {
    vi.useFakeTimers();
    try {
      let screenText = YES_NO_SCREEN;
      render(<PermissionGate ptyId="p1" toolName="Write" getScreen={() => screenText} />);
      expect(mockAnnounce).toHaveBeenCalledTimes(1);

      screenText = ALLOW_DENY_SCREEN;
      vi.advanceTimersByTime(500); // several REFRESH_MS polling ticks

      expect(mockAnnounce).toHaveBeenCalledTimes(2);
      expect(mockAnnounce).toHaveBeenLastCalledWith("Needs you — Write");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not re-announce on every poll tick when the option set hasn't changed", () => {
    vi.useFakeTimers();
    try {
      render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} />);
      expect(mockAnnounce).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(500);

      expect(mockAnnounce).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the tool name in the label when available", () => {
    render(<PermissionGate ptyId="p1" toolName="Write" getScreen={() => YES_NO_SCREEN} />);
    expect(screen.getByText("Needs you — Write")).toBeInTheDocument();
  });

  it("shows the basename of a file-path target", () => {
    render(
      <PermissionGate ptyId="p1" toolName="Write" toolTarget="/a/b/SessionPane.tsx" getScreen={() => YES_NO_SCREEN} />,
    );
    expect(screen.getByText("SessionPane.tsx")).toBeInTheDocument();
  });

  it("omits the target line entirely when toolTarget is unavailable", () => {
    render(<PermissionGate ptyId="p1" toolName="Write" getScreen={() => YES_NO_SCREEN} />);
    expect(screen.queryByText("SessionPane.tsx")).not.toBeInTheDocument();
  });

  describe("plain 2-option yes/no shape", () => {
    it("renders one button per real option, not a fixed Approve/Deny pair", () => {
      render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} />);
      expect(screen.getByRole("button", { name: "Yes" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "No" })).toBeInTheDocument();
    });

    it("clicking the numbered option sends its digit directly", async () => {
      render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} />);
      await userEvent.click(screen.getByRole("button", { name: "Yes" }));
      expect(mockWrite).toHaveBeenCalledWith("p1", "1\r");
    });

    it("clicking the other numbered option selects it directly, not by replaying arrow presses", async () => {
      render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} />);
      await userEvent.click(screen.getByRole("button", { name: "No" }));
      expect(mockWrite).toHaveBeenCalledWith("p1", "2\r");
    });
  });

  describe("Allow/Deny shape", () => {
    it("renders a button per real actionable option, excluding the meta options", () => {
      render(<PermissionGate ptyId="p1" getScreen={() => ALLOW_DENY_SCREEN} />);
      expect(screen.getByRole("button", { name: "Allow" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Deny" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Type something." })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Chat about this" })).not.toBeInTheDocument();
    });

    it("clicking Deny sends its digit", async () => {
      render(<PermissionGate ptyId="p1" getScreen={() => ALLOW_DENY_SCREEN} />);
      await userEvent.click(screen.getByRole("button", { name: "Deny" }));
      expect(mockWrite).toHaveBeenCalledWith("p1", "2\r");
    });
  });

  describe("genuine N-option (non yes/no) shape", () => {
    it("renders a button per real option with its own label, excluding the meta options", () => {
      render(<PermissionGate ptyId="p1" getScreen={() => N_OPTION_SCREEN} />);
      expect(screen.getByRole("button", { name: "Read a file" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Run a shell command" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Write a file" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Type something." })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Chat about this" })).not.toBeInTheDocument();
    });

    it("clicking a real option's button sends its own digit", async () => {
      render(<PermissionGate ptyId="p1" getScreen={() => N_OPTION_SCREEN} />);
      await userEvent.click(screen.getByRole("button", { name: "Run a shell command" }));
      expect(mockWrite).toHaveBeenCalledWith("p1", "2\r");
    });
  });

  it("renders a long option label in full rather than truncating it (#488)", () => {
    const LONG_OPTION_SCREEN = [
      "Which one?",
      "❯ 1. Yes, write to this file and every other file matched by the same glob pattern",
      "  2. No",
      "",
    ].join("\n");
    render(<PermissionGate ptyId="p1" getScreen={() => LONG_OPTION_SCREEN} />);
    const button = screen.getByRole("button", {
      name: "Yes, write to this file and every other file matched by the same glob pattern",
    });
    expect(button).toBeInTheDocument();
    expect(button.className).not.toMatch(/\btruncate\b/);
    expect(button.className).toMatch(/\bwhitespace-normal\b/);
    expect(button.className).toMatch(/\bbreak-words\b/);
  });

  it("does not write anything when the prompt shape can't be confidently read", async () => {
    render(<PermissionGate ptyId="p1" getScreen={() => "Do you want to proceed? (y/n)\n"} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("re-reads the screen fresh at click time and does nothing if the option no longer matches", async () => {
    let screenText = YES_NO_SCREEN;
    render(<PermissionGate ptyId="p1" getScreen={() => screenText} />);
    // The prompt resolved to something unrelated between render and click —
    // the click-time staleness guard must refuse to send a stale keystroke.
    screenText = "● Wrote 1 line to file.txt\n";
    await userEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(mockWrite).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledTimes(1);
  });

  it("calls onResolved once real keystrokes were sent, so the parent can dismiss immediately", async () => {
    const onResolved = vi.fn();
    render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} onResolved={onResolved} />);
    await userEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(onResolved).toHaveBeenCalledTimes(1);
  });

  it("shows a toast when the prompt shape can't be confidently read at click time", async () => {
    let screenText = YES_NO_SCREEN;
    render(<PermissionGate ptyId="p1" getScreen={() => screenText} />);
    screenText = "● done\n";
    await userEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(mockToastError).toHaveBeenCalledTimes(1);
    expect(mockToastError.mock.calls[0][0]).toMatch(/respond to it directly in the terminal/i);
  });

  it("shows a fallback hint instead of an actionless bar when the prompt shape can't be confidently read", () => {
    render(<PermissionGate ptyId="p1" getScreen={() => "Do you want to proceed? (y/n)\n"} />);
    expect(screen.getByText("Respond in the terminal —")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("surfaces the likely question text in the fallback hint so the human isn't left hunting for it", () => {
    render(
      <PermissionGate
        ptyId="p1"
        getScreen={() => "Some long narration above.\nTwo decisions are yours: pick one or the other."}
      />,
    );
    expect(screen.getByText("Two decisions are yours: pick one or the other.")).toBeInTheDocument();
  });

  it("falls back to the plain label (no dash) when the screen has no readable question text at all", () => {
    render(<PermissionGate ptyId="p1" getScreen={() => ""} />);
    expect(screen.getByText("Respond in the terminal")).toBeInTheDocument();
  });

  it("updates the surfaced question text on a later poll tick, not just at initial mount", () => {
    vi.useFakeTimers();
    try {
      let screenText = "Some narration.\nWhich database should this use?";
      render(<PermissionGate ptyId="p1" getScreen={() => screenText} />);
      expect(screen.getByText("Which database should this use?")).toBeInTheDocument();

      screenText = "Some narration.\nWhich environment should this deploy to?";
      act(() => { vi.advanceTimersByTime(500); }); // several REFRESH_MS polling ticks

      expect(screen.getByText("Which environment should this deploy to?")).toBeInTheDocument();
      expect(screen.queryByText("Which database should this use?")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  describe("polling while inactive", () => {
    it("does not pick up a changed option set while the pane is inactive (interval is paused)", () => {
      vi.useFakeTimers();
      try {
        let screenText = YES_NO_SCREEN;
        render(<PermissionGate ptyId="p1" getScreen={() => screenText} isActive={false} />);
        expect(mockAnnounce).toHaveBeenCalledTimes(1); // mount-time announce only

        screenText = ALLOW_DENY_SCREEN;
        vi.advanceTimersByTime(500); // several REFRESH_MS polling ticks, if it were running

        expect(mockAnnounce).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("button", { name: "Yes" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Allow" })).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("re-parses immediately and resumes polling once the pane becomes active again", () => {
      vi.useFakeTimers();
      try {
        let screenText = YES_NO_SCREEN;
        const { rerender } = render(
          <PermissionGate ptyId="p1" getScreen={() => screenText} isActive={false} />,
        );

        screenText = ALLOW_DENY_SCREEN;
        rerender(<PermissionGate ptyId="p1" getScreen={() => screenText} isActive={true} />);

        // The immediate refresh on becoming active picks up the new screen
        // without waiting for a poll tick.
        expect(screen.getByRole("button", { name: "Allow" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Yes" })).not.toBeInTheDocument();

        screenText = N_OPTION_SCREEN;
        act(() => { vi.advanceTimersByTime(500); }); // polling should be running again now that it's active

        expect(screen.getByRole("button", { name: "Read a file" })).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("accessibility", () => {
    it("exposes an alert role labelled by the prompt text, so screen readers announce it on mount", () => {
      render(<PermissionGate ptyId="p1" toolName="Write" getScreen={() => YES_NO_SCREEN} />);
      const alert = screen.getByRole("alert");
      const label = screen.getByText("Needs you — Write");
      expect(alert).toHaveAttribute("aria-labelledby", label.id);
    });

    it("moves focus to the first actionable button on mount", () => {
      render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} />);
      expect(screen.getByRole("button", { name: "Yes" })).toHaveFocus();
    });

    it("does not steal focus when this pane isn't the active one", () => {
      render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} isActive={false} />);
      expect(screen.getByRole("button", { name: "Yes" })).not.toHaveFocus();
    });

    it("focuses the first button once options populate, even if the initial read raced a not-yet-painted screen", () => {
      let calls = 0;
      const getScreen = () => {
        calls += 1;
        return calls === 1 ? "" : YES_NO_SCREEN;
      };
      render(<PermissionGate ptyId="p1" getScreen={getScreen} />);
      expect(screen.getByRole("button", { name: "Yes" })).toHaveFocus();
    });

    it("does not re-steal focus back to the first button once the human has moved it elsewhere", () => {
      vi.useFakeTimers();
      try {
        render(<PermissionGate ptyId="p1" getScreen={() => YES_NO_SCREEN} />);
        const noButton = screen.getByRole("button", { name: "No" });
        noButton.focus();
        expect(noButton).toHaveFocus();

        vi.advanceTimersByTime(500); // several REFRESH_MS polling ticks

        expect(noButton).toHaveFocus();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
