import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AttentionQueue } from "./AttentionQueue";
import type { AttentionQueueItem } from "@/lib/attentionQueue";

function item(overrides: Partial<AttentionQueueItem> = {}): AttentionQueueItem {
  return {
    workspaceId: "ws",
    sessionId: "session",
    workspaceName: "api",
    sessionName: "api-server",
    waitingMs: 6 * 60_000,
    summary: "Allow the command?",
    ...overrides,
  };
}

const ITEMS: AttentionQueueItem[] = [
  item({
    workspaceId: "w1",
    sessionId: "s1",
    workspaceName: "api",
    sessionName: "api-server",
    projectName: "Atlas",
    host: "studio",
    agentLabel: "Claude Code",
    waitingMs: 6 * 60_000,
    tool: "Bash",
    command: "pnpm install",
    summary: "Allow pnpm install in api-server?",
    detail: "Installs 42 packages from the lockfile.",
    options: ["Approve once", "Always allow", "Deny"],
    branch: "feat/api",
    diff: { files: 3, added: 42, removed: 7 },
    contextPercent: 68,
    cost: "$0.42",
    transcript: ["$ pnpm install", "+ added 42 packages"],
    files: [{ status: "M", path: "src/server.ts", added: 12, removed: 4 }],
  }),
  item({
    workspaceId: "w2",
    sessionId: "s2",
    workspaceName: "web",
    sessionName: "web-client",
    projectName: "Atlas",
    host: "laptop",
    agentLabel: "Claude Code",
    waitingMs: 2 * 60_000,
    tool: "Edit",
    command: "src/Button.tsx",
    summary: "Apply the button refactor?",
  }),
  item({
    workspaceId: "w3",
    sessionId: "s3",
    workspaceName: "docs",
    sessionName: "docs-review",
    projectName: "Handbook",
    host: "studio",
    agentLabel: "Codex",
    waitingMs: 30 * 60_000,
    tool: "Review",
    summary: "Review the migration notes?",
  }),
];

const noop = () => {};

function SelectionHarness({ items }: { items: AttentionQueueItem[] }) {
  const [index, setIndex] = useState(0);
  return <AttentionQueue items={items} selectedIndex={index} onSelect={setIndex} onOpen={noop} onClose={noop} />;
}

function queueRow(name: RegExp) {
  return screen.getByRole("button", { name });
}

describe("AttentionQueue", () => {
  it("renders the header, counts, and the selected row", () => {
    render(<AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByRole("heading", { name: "Attention Queue" })).toBeInTheDocument();
    expect(screen.getByText(/1 of 3/)).toBeInTheDocument();
    expect(screen.getByText("Every session waiting on a human · all machines")).toBeInTheDocument();
    expect(queueRow(/api-server/)).toHaveAttribute("aria-current", "true");
    expect(queueRow(/web-client/)).not.toHaveAttribute("aria-current");
  });

  it("shows the selected item in the center panel", () => {
    render(<AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByText("Claude is asking for permission")).toBeInTheDocument();
    expect(screen.getByText("pnpm install")).toBeInTheDocument();
    expect(screen.getByText("src/server.ts")).toBeInTheDocument();
    expect(screen.getByText("68% context")).toBeInTheDocument();
  });

  it("selects a row on click", async () => {
    const onSelect = vi.fn();
    render(<AttentionQueue items={ITEMS} selectedIndex={0} onSelect={onSelect} onOpen={vi.fn()} onClose={vi.fn()} />);

    await userEvent.click(queueRow(/web-client/));

    expect(onSelect).toHaveBeenCalledWith(1);
  });

  it("moves the selection with j/k and the arrow keys", async () => {
    render(<SelectionHarness items={ITEMS} />);

    expect(queueRow(/api-server/)).toHaveAttribute("aria-current", "true");

    await userEvent.keyboard("j");
    expect(queueRow(/web-client/)).toHaveAttribute("aria-current", "true");

    await userEvent.keyboard("k");
    expect(queueRow(/api-server/)).toHaveAttribute("aria-current", "true");

    await userEvent.keyboard("{ArrowDown}");
    expect(queueRow(/web-client/)).toHaveAttribute("aria-current", "true");

    await userEvent.keyboard("{ArrowUp}");
    expect(queueRow(/api-server/)).toHaveAttribute("aria-current", "true");
  });

  it("opens the active item with Enter", async () => {
    const onOpen = vi.fn();
    render(<AttentionQueue items={ITEMS} selectedIndex={1} onSelect={vi.fn()} onOpen={onOpen} onClose={vi.fn()} />);

    await userEvent.keyboard("{Enter}");

    expect(onOpen).toHaveBeenCalledWith(ITEMS[1]);
  });

  it("flags and mutes with f and m", async () => {
    const onFlag = vi.fn();
    const onMute = vi.fn();
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onFlag={onFlag}
        onMute={onMute}
      />,
    );

    await userEvent.keyboard("f");
    await userEvent.keyboard("m");

    expect(onFlag).toHaveBeenCalledWith(ITEMS[0]);
    expect(onMute).toHaveBeenCalledWith(ITEMS[0]);
  });

  it("snoozes and hands off with s and h", async () => {
    const onSnooze = vi.fn();
    const onHandoff = vi.fn();
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onSnooze={onSnooze}
        onHandoff={onHandoff}
      />,
    );

    await userEvent.keyboard("s");
    await userEvent.keyboard("h");

    expect(onSnooze).toHaveBeenCalledWith(ITEMS[0]);
    expect(onHandoff).toHaveBeenCalledWith(ITEMS[0]);
  });

  it("confirms a safe approval before sending the keystroke", async () => {
    const onApprove = vi.fn();
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onApprove={onApprove}
      />,
    );

    expect(screen.getByText("Sends 1↵ to the pane")).toBeInTheDocument();
    const approve = screen.getByRole("button", { name: /Approve once/ });
    expect(approve).toHaveTextContent("1↵");

    await userEvent.click(approve);
    expect(onApprove).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Confirm approval" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(onApprove).toHaveBeenCalledWith(ITEMS[0], "1\r");
    expect(screen.queryByRole("group", { name: "Confirm approval" })).not.toBeInTheDocument();
  });

  it("confirms on the second A and clears the confirmation", async () => {
    const onApprove = vi.fn();
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onApprove={onApprove}
      />,
    );

    await userEvent.keyboard("a");
    expect(onApprove).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Confirm approval" })).toBeInTheDocument();

    await userEvent.keyboard("a");
    expect(onApprove).toHaveBeenCalledWith(ITEMS[0], "1\r");
    expect(screen.queryByRole("group", { name: "Confirm approval" })).not.toBeInTheDocument();
  });

  it("confirms a pending approval with Enter instead of opening the pane", async () => {
    const onApprove = vi.fn();
    const onOpen = vi.fn();
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={onOpen}
        onClose={vi.fn()}
        onApprove={onApprove}
      />,
    );

    await userEvent.keyboard("a");
    await userEvent.keyboard("{Enter}");

    expect(onApprove).toHaveBeenCalledWith(ITEMS[0], "1\r");
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("cancels the confirmation with Cancel and Escape without closing the queue", async () => {
    const onClose = vi.fn();
    const onApprove = vi.fn();
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={onClose}
        onApprove={onApprove}
      />,
    );

    await userEvent.keyboard("a");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "Confirm approval" })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.keyboard("a");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Confirm approval" })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps Open pane primary and hides approval when the prompt isn't safe", () => {
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={1}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onApprove={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: /Approve once/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Sends .* to the pane/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Open pane/ })).toHaveClass("bg-signal-amber/15");
  });

  it("does not offer an approval action without an onApprove handler", () => {
    render(<AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} />);

    expect(screen.queryByRole("button", { name: /Approve once/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Sends .* to the pane/)).not.toBeInTheDocument();
  });

  it("shows Deny only for an unambiguous deny-first prompt", async () => {
    const denyFirst = item({
      workspaceId: "w4",
      sessionId: "s4",
      workspaceName: "api",
      sessionName: "api-deny",
      tool: "Bash",
      command: "rm -rf dist",
      summary: "Allow the command?",
      options: ["Deny", "Allow once"],
    });
    const onDeny = vi.fn();
    const onApprove = vi.fn();
    render(
      <AttentionQueue
        items={[denyFirst]}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onApprove={onApprove}
        onDeny={onDeny}
      />,
    );

    expect(screen.queryByRole("button", { name: /Approve once/ })).not.toBeInTheDocument();
    expect(screen.getByText("Sends 1↵ to the pane")).toBeInTheDocument();

    await userEvent.keyboard("d");
    expect(onDeny).toHaveBeenCalledWith(denyFirst);
    expect(onApprove).not.toHaveBeenCalled();
  });

  it("hides Deny when the safe action is approval", async () => {
    const onDeny = vi.fn();
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onDeny={onDeny}
      />,
    );

    expect(screen.queryByRole("button", { name: "Deny" })).not.toBeInTheDocument();
    await userEvent.keyboard("d");
    expect(onDeny).not.toHaveBeenCalled();
  });

  it("closes on Escape and on the close button", async () => {
    const onClose = vi.fn();
    render(<AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={onClose} />);

    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Close attention queue" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("ignores shortcuts while typing in an input", async () => {
    const onSelect = vi.fn();
    const onFlag = vi.fn();
    render(
      <>
        <AttentionQueue
          items={ITEMS}
          selectedIndex={0}
          onSelect={onSelect}
          onOpen={vi.fn()}
          onClose={vi.fn()}
          onFlag={onFlag}
        />
        <input aria-label="Reply with guidance" />
      </>,
    );

    const input = screen.getByLabelText("Reply with guidance");
    await userEvent.click(input);
    await userEvent.type(input, "jfk");

    expect(onSelect).not.toHaveBeenCalled();
    expect(onFlag).not.toHaveBeenCalled();
  });

  it("filters the rail by tool category", async () => {
    render(<AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));

    expect(screen.queryByRole("button", { name: /api-server/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /web-client/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit" })).toHaveAttribute("aria-pressed", "true");
  });

  it("renders optional stats in the bottom bar", () => {
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        stats={{ blocked: 7, machines: 4, approvedToday: 12, snoozed: 2 }}
      />,
    );

    expect(screen.getByText("7 blocked · 2 snoozed · 4 machines")).toBeInTheDocument();
    expect(screen.getByText("12 approved today")).toBeInTheDocument();
  });

  it("shows a calm empty state when nothing is blocked", () => {
    render(<AttentionQueue items={[]} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByText("All clear — nothing needs you.")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "All clear" })).toBeInTheDocument();
    expect(screen.getByText("0 blocked · 0 machines")).toBeInTheDocument();
  });

  it("never claims all clear while a blocked session is snoozed", () => {
    render(
      <AttentionQueue
        items={[]}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        snoozed={[{ item: ITEMS[0], until: Date.now() + 10 * 60_000 }]}
      />,
    );

    expect(screen.queryByText(/All clear/)).not.toBeInTheDocument();
    expect(screen.getAllByText("1 blocked · snoozed").length).toBeGreaterThan(0);
  });

  it("lists snoozed sessions in the Later tray with return and duration choices", async () => {
    const onReturn = vi.fn();
    const onSnooze = vi.fn();
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onSnooze={onSnooze}
        onReturn={onReturn}
        snoozed={[{ item: ITEMS[2], until: Date.now() + 12 * 60_000 }]}
      />,
    );

    expect(screen.getByRole("region", { name: "Snoozed sessions" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Return now" }));
    expect(onReturn).toHaveBeenCalledWith(ITEMS[2]);

    await userEvent.click(screen.getByRole("button", { name: /Snooze docs-review for 15 minutes/ }));
    expect(onSnooze).toHaveBeenCalledWith(ITEMS[2], 15);
  });

  it("snoozes the active item for a chosen duration", async () => {
    const onSnooze = vi.fn();
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onSnooze={onSnooze}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "60 minutes" }));
    expect(onSnooze).toHaveBeenCalledWith(ITEMS[0], 60);
  });

  it("switches to list-or-detail with a back button below 1,100px", async () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      media: "(max-width: 1100px)",
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }) as unknown as typeof window.matchMedia;
    try {
      render(<AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} />);

      expect(screen.queryByRole("button", { name: "Back to queue" })).not.toBeInTheDocument();
      await userEvent.click(queueRow(/web-client/));

      expect(screen.getByRole("button", { name: "Back to queue" })).toBeInTheDocument();
      expect(screen.getByText("Claude is asking for permission")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Back to queue" }));
      expect(screen.queryByRole("button", { name: "Back to queue" })).not.toBeInTheDocument();
      expect(queueRow(/web-client/)).toBeInTheDocument();
    } finally {
      window.matchMedia = original;
    }
  });
});
