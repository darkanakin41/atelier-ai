import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AttentionLaterTray, formatSnoozeRemaining } from "./AttentionLaterTray";
import type { AttentionQueueItem } from "@/lib/attentionQueue";

const NOW = 1_700_000_000_000;

const item: AttentionQueueItem = {
  workspaceId: "w1",
  sessionId: "s1",
  workspaceName: "api",
  sessionName: "api-server",
  waitingMs: 60_000,
  summary: "Allow the command?",
};

describe("formatSnoozeRemaining", () => {
  it("reads as due at or after the expiry", () => {
    expect(formatSnoozeRemaining(NOW, NOW)).toBe("due now");
    expect(formatSnoozeRemaining(NOW - 1, NOW)).toBe("due now");
  });

  it("rounds minutes up", () => {
    expect(formatSnoozeRemaining(NOW + 30_000, NOW)).toBe("1m left");
  });

  it("switches to hours past sixty minutes", () => {
    expect(formatSnoozeRemaining(NOW + 61 * 60_000, NOW)).toBe("2h left");
  });
});

describe("AttentionLaterTray", () => {
  it("says nothing is snoozed when empty", () => {
    render(<AttentionLaterTray entries={[]} now={NOW} onReturn={vi.fn()} onSnooze={vi.fn()} />);
    expect(screen.getByText("Nothing snoozed")).toBeInTheDocument();
  });

  it("returns a snoozed session now", async () => {
    const onReturn = vi.fn();
    render(
      <AttentionLaterTray
        entries={[{ item, until: NOW + 10 * 60_000 }]}
        now={NOW}
        onReturn={onReturn}
        onSnooze={vi.fn()}
      />,
    );

    expect(screen.getByText("10m left")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Return now" }));
    expect(onReturn).toHaveBeenCalledWith(item);
  });

  it.each([5, 15, 30, 60])("re-snoozes for %i minutes", async (minutes) => {
    const onSnooze = vi.fn();
    render(
      <AttentionLaterTray
        entries={[{ item, until: NOW + 10 * 60_000 }]}
        now={NOW}
        onReturn={vi.fn()}
        onSnooze={onSnooze}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: `Snooze api-server for ${minutes} minutes` }));
    expect(onSnooze).toHaveBeenCalledWith(item, minutes);
  });
});
