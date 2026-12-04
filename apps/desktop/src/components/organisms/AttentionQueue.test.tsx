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

  it("approves and denies only when handlers are supplied", async () => {
    const onApprove = vi.fn();
    const onDeny = vi.fn();
    const { rerender } = render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onApprove={onApprove}
        onDeny={onDeny}
      />,
    );

    await userEvent.keyboard("a");
    await userEvent.keyboard("d");

    expect(onApprove).toHaveBeenCalledWith(ITEMS[0]);
    expect(onDeny).toHaveBeenCalledWith(ITEMS[0]);

    rerender(<AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} />);
    await userEvent.keyboard("ad");

    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onDeny).toHaveBeenCalledTimes(1);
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

    expect(screen.getByText("7 blocked · 4 machines")).toBeInTheDocument();
    expect(screen.getByText("12 approved today")).toBeInTheDocument();
    expect(screen.getByText("2 snoozed")).toBeInTheDocument();
  });

  it("shows a calm empty state when nothing is blocked", () => {
    render(<AttentionQueue items={[]} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByText("All clear — nothing needs you.")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "All clear" })).toBeInTheDocument();
    expect(screen.getByText("0 blocked · 0 machines")).toBeInTheDocument();
  });
});
