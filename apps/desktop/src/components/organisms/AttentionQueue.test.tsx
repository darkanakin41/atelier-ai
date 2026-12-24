import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AttentionQueue } from "./AttentionQueue";
import { selectAttentionAt, selectedAttentionIndex, type AttentionQueueItem, type AttentionSelection } from "@/lib/attentionQueue";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

function item(overrides: Partial<AttentionQueueItem> = {}): AttentionQueueItem {
  return {
    workspaceId: "ws",
    sessionId: "session",
    workspaceName: "api",
    sessionName: "api-server",
    waitingMs: 6 * 60_000,
    summary: "Allow the command?",
    promptId: `prompt-${overrides.sessionId}`,
    complete: true,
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

it("selects the row it shows when a filter hides the selected one", () => {
  const onSelect = vi.fn();
  render(<AttentionQueue items={ITEMS} selectedIndex={0} onSelect={onSelect} onOpen={noop} onClose={noop} />);
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(1);
});

function SelectionHarness({ items }: { items: AttentionQueueItem[] }) {
  const [index, setIndex] = useState(0);
  return <AttentionQueue items={items} selectedIndex={index} onSelect={setIndex} onOpen={noop} onClose={noop} />;
}

function queueRow(name: RegExp) {
  return screen.getByRole("button", { name });
}

function narrowWindow() {
  vi.spyOn(window, "matchMedia").mockReturnValue({
    matches: true,
    media: "(max-width: 1100px)",
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  });
}

afterEach(() => { vi.restoreAllMocks(); });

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
    const onAnswer = vi.fn(async () => true);
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onAnswer={onAnswer}
      />,
    );

    const approve = screen.getByRole("button", { name: /Approve once/ });
    expect(approve).toHaveTextContent("1↵");

    await userEvent.click(approve);
    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Confirm approval" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(onAnswer).toHaveBeenCalledWith(ITEMS[0], expect.objectContaining({ keystroke: "1\r" }));
    expect(screen.queryByRole("group", { name: "Confirm approval" })).not.toBeInTheDocument();
  });

  it("confirms on the second A and clears the confirmation", async () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onAnswer={onAnswer}
      />,
    );

    await userEvent.keyboard("a");
    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Confirm approval" })).toBeInTheDocument();

    await userEvent.keyboard("a");
    expect(onAnswer).toHaveBeenCalledWith(ITEMS[0], expect.objectContaining({ keystroke: "1\r" }));
    expect(screen.queryByRole("group", { name: "Confirm approval" })).not.toBeInTheDocument();
  });

  it("confirms a pending approval with Enter instead of opening the pane", async () => {
    const onAnswer = vi.fn(async () => true);
    const onOpen = vi.fn();
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={onOpen}
        onClose={vi.fn()}
        onAnswer={onAnswer}
      />,
    );

    await userEvent.keyboard("a");
    await userEvent.keyboard("{Enter}");

    expect(onAnswer).toHaveBeenCalledWith(ITEMS[0], expect.objectContaining({ keystroke: "1\r" }));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("cancels the confirmation with Cancel and Escape without closing the queue", async () => {
    const onClose = vi.fn();
    const onAnswer = vi.fn(async () => true);
    render(
      <AttentionQueue
        items={ITEMS}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={onClose}
        onAnswer={onAnswer}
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
        onAnswer={vi.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: /Approve once/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Open pane/ })).toHaveClass("bg-signal-amber/15");
  });

  it("does not offer an approval action without an onAnswer handler", () => {
    render(<AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} />);

    expect(screen.queryByRole("button", { name: /Approve once/ })).not.toBeInTheDocument();
  });

  it("offers every option of the agent and denies with the matching number", async () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} onAnswer={onAnswer} />,
    );

    expect(screen.getByRole("button", { name: /^Approve once/ })).toHaveTextContent("1↵");
    expect(screen.getByRole("button", { name: /^Always allow/ })).toHaveTextContent("2↵");
    expect(screen.getByRole("button", { name: /^Deny/ })).toHaveTextContent("3↵");

    await userEvent.keyboard("d");
    expect(onAnswer).toHaveBeenCalledWith(ITEMS[0], { kind: "deny", label: "Deny", keystroke: "3\r" });
  });

  it("asks before it sends a wider approval, and names it", async () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} onAnswer={onAnswer} />,
    );

    await userEvent.click(screen.getByRole("button", { name: /^Always allow/ }));
    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Confirm approval" })).toHaveTextContent("Always allow");
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onAnswer).toHaveBeenCalledWith(ITEMS[0], { kind: "allow", label: "Always allow", keystroke: "2\r" });
  });

  it("does not approve with one long press", () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} onAnswer={onAnswer} />,
    );
    fireEvent.keyDown(document.body, { key: "a" });
    fireEvent.keyDown(document.body, { key: "a", repeat: true });
    fireEvent.keyDown(document.body, { key: "Enter", repeat: true });
    expect(screen.getByRole("group", { name: "Confirm approval" })).toBeInTheDocument();
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("asks for nothing when the modifiers of a held Ctrl+Shift+A are released", () => {
    render(
      <AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} onAnswer={vi.fn()} />,
    );
    fireEvent.keyDown(document.body, { key: "A", code: "KeyA", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(document.body, { key: "a", code: "KeyA" });
    expect(screen.queryByRole("group", { name: "Confirm approval" })).not.toBeInTheDocument();
    fireEvent.keyUp(document.body, { key: "a", code: "KeyA" });
    fireEvent.keyDown(document.body, { key: "a", code: "KeyA" });
    expect(screen.getByRole("group", { name: "Confirm approval" })).toBeInTheDocument();
    fireEvent.keyUp(document.body, { key: "a", code: "KeyA" });
  });

  it("holds Enter back only on the agents whose answer is on its way", async () => {
    const onOpen = vi.fn();
    const settle: Record<string, (sent: boolean) => void> = {};
    const onAnswer = vi.fn((target: AttentionQueueItem) => new Promise<boolean>((resolve) => { settle[target.sessionId] = resolve; }));
    const items = ["p1", "p2", "p3"].map((id) => item({ sessionId: id, options: ["Yes", "No"] }));
    const clock = vi.spyOn(performance, "now").mockReturnValue(10_000);
    const queue = (index: number) => (
      <AttentionQueue items={items} selectedIndex={index} onSelect={noop} onOpen={onOpen} onClose={noop} onAnswer={onAnswer} />
    );
    try {
      const { rerender } = render(queue(0));
      await userEvent.keyboard("d");
      rerender(queue(1));
      clock.mockReturnValue(20_000);
      await userEvent.keyboard("d");
      await act(async () => settle.p1(false));
      await userEvent.keyboard("{Enter}");
      expect(onOpen).not.toHaveBeenCalled();
      rerender(queue(2));
      await userEvent.keyboard("d{Enter}");
      expect(onAnswer).toHaveBeenCalledTimes(2);
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(items[2]);
    } finally {
      clock.mockRestore();
    }
  });

  it("shows every line of the command and offers no answer when it was not fully read", async () => {
    const onAnswer = vi.fn(async () => true);
    const partial = item({ sessionId: "s5", command: "cd /srv &&\nrm -rf data", options: ["Yes", "No"], complete: false });
    render(
      <AttentionQueue items={[partial]} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} onAnswer={onAnswer} />,
    );

    expect(document.querySelector("pre")).toHaveTextContent("cd /srv && rm -rf data");
    expect(screen.getByText(/did not read all of this prompt/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Yes|No)/ })).not.toBeInTheDocument();
    await userEvent.keyboard("aad");
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("shows an open count for changes too large to count", () => {
    const large = item({
      sessionId: "s7",
      diff: { files: 2, added: 4001, removed: 0, atLeast: true },
      files: [{ status: "?", path: "big.txt", added: 4000, removed: 0, atLeast: true }],
    });
    render(<AttentionQueue items={[large]} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} onAnswer={vi.fn()} />);
    expect(screen.getAllByText("+4001 or more")).toHaveLength(2);
    expect(screen.getByText("+4000 or more")).toBeInTheDocument();
  });

  it("says that a prompt was not captured, invents nothing and offers Open pane", async () => {
    const onOpen = vi.fn();
    const unread = item({
      sessionId: "s6",
      promptId: undefined,
      complete: undefined,
      summary: "Prompt not captured",
      files: [{ status: "M", path: "src/server.ts", added: 1, removed: 0 }],
    });
    render(<AttentionQueue items={[unread]} selectedIndex={0} onSelect={vi.fn()} onOpen={onOpen} onClose={vi.fn()} onAnswer={vi.fn()} />);

    expect(screen.getAllByText("Prompt not captured").length).toBeGreaterThan(0);
    expect(screen.queryByText("Claude is asking for permission")).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Options in the prompt" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Approve once|Always allow|Deny|<1m/)).not.toBeInTheDocument();
    expect(document.querySelector("pre")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Open pane/ }));
    expect(onOpen).toHaveBeenCalledWith(unread);
  });

  it("shows how long an uncaptured prompt has waited, or a dash when that is unknown", () => {
    const unread = { promptId: undefined, complete: undefined };
    render(
      <AttentionQueue
        items={[
          item({ sessionId: "s7", sessionName: "elsewhere", waitingMs: 12 * 60_000, ...unread }),
          item({ sessionId: "s8", sessionName: "never-read", waitingMs: 0, ...unread }),
        ]}
        selectedIndex={0}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(queueRow(/elsewhere/)).toHaveTextContent("12m");
    expect(queueRow(/never-read/)).toHaveTextContent("—");
  });

  it("asks again when the prompt changes between the two presses", async () => {
    const onAnswer = vi.fn(async () => true);
    const props = { selectedIndex: 0, onSelect: vi.fn(), onOpen: vi.fn(), onClose: vi.fn(), onAnswer };
    const { rerender } = render(<AttentionQueue items={ITEMS} {...props} />);
    await userEvent.keyboard("a");
    rerender(<AttentionQueue items={[{ ...ITEMS[0], promptId: "prompt-next", command: "rm -rf /" }]} {...props} />);
    await userEvent.keyboard("a");
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("hides an answered prompt but not the next one of the same session", async () => {
    const props = { selectedIndex: 0, onSelect: vi.fn(), onOpen: vi.fn(), onClose: vi.fn() };
    const { rerender } = render(<AttentionQueue items={[ITEMS[0]]} {...props} onAnswer={async () => true} />);
    await userEvent.keyboard("d");
    await waitFor(() => expect(screen.queryByRole("button", { name: /api-server/ })).not.toBeInTheDocument());
    rerender(<AttentionQueue items={[{ ...ITEMS[0], promptId: "prompt-next" }]} {...props} onAnswer={async () => true} />);
    expect(queueRow(/api-server/)).toBeInTheDocument();
  });

  it("keeps a prompt whose answer was refused", async () => {
    render(
      <AttentionQueue items={[ITEMS[0]]} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} onAnswer={async () => false} />,
    );
    await userEvent.keyboard("d");
    expect(queueRow(/api-server/)).toBeInTheDocument();
  });

  it("shows the rest of a long command before it asks to approve", async () => {
    render(
      <AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} onAnswer={vi.fn()} />,
    );
    const command = document.querySelector("pre")!;
    const detail = screen.getByRole("region", { name: "Selected session" });
    const rect = (bottom: number) => () => ({ top: 0, bottom, height: bottom }) as DOMRect;
    detail.getBoundingClientRect = rect(400);
    detail.scrollBy = vi.fn() as typeof detail.scrollBy;
    command.getBoundingClientRect = rect(900);

    await userEvent.keyboard("a");
    expect(detail.scrollBy).toHaveBeenCalled();
    expect(screen.queryByRole("group", { name: "Confirm approval" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("There is more to read");

    command.getBoundingClientRect = rect(400);
    await userEvent.keyboard("a");
    expect(screen.getByRole("group", { name: "Confirm approval" })).toBeInTheDocument();
  });

  it("checks again on Confirm that the whole command has been shown", async () => {
    const onAnswer = vi.fn(async () => true);
    render(
      <AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} onAnswer={onAnswer} />,
    );
    const command = document.querySelector("pre")!;
    const detail = screen.getByRole("region", { name: "Selected session" });
    const rect = (bottom: number) => () => ({ top: 0, bottom, height: bottom }) as DOMRect;
    detail.getBoundingClientRect = rect(400);
    detail.scrollBy = vi.fn() as typeof detail.scrollBy;
    command.getBoundingClientRect = rect(400);

    await userEvent.keyboard("a");
    command.getBoundingClientRect = rect(900);
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(onAnswer).not.toHaveBeenCalled();
    expect(detail.scrollBy).toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("There is more to read");
  });

  it("closes on Escape and on the close button", async () => {
    const onClose = vi.fn();
    render(<AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={onClose} />);

    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Close attention queue" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      "menu",
      <DropdownMenu key="menu" defaultOpen>
        <DropdownMenuTrigger>Workspace</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Add terminal</DropdownMenuItem>
          <DropdownMenuItem>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    ],
    [
      "dialog",
      <Dialog key="dialog" open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Quit?</DialogTitle>
        </DialogContent>
      </Dialog>,
    ],
  ])("leaves the keys to an open %s", async (role, overlay) => {
    const onAnswer = vi.fn(async () => true);
    const onClose = vi.fn();
    render(
      <>
        <AttentionQueue items={ITEMS} selectedIndex={0} onSelect={noop} onOpen={noop} onClose={onClose} onAnswer={onAnswer} />
        {overlay}
      </>,
    );
    await waitFor(() => expect(screen.getByRole(role)).toContainElement(document.activeElement as HTMLElement));
    await userEvent.keyboard("d");
    await userEvent.keyboard("a{Enter}");
    expect(onAnswer).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  describe("the deny button", () => {
    const answered: string[] = [];
    const onOpen = vi.fn();
    function Queue() {
      const [items, setItems] = useState(["p1", "p2", "p3"].map((id) => item({ sessionId: id, options: ["Yes", "No"] })));
      const answer = async (target: AttentionQueueItem) => {
        answered.push(target.sessionId);
        setItems((current) => current.filter((other) => other !== target));
        return true;
      };
      return <AttentionQueue items={items} selectedIndex={0} onSelect={noop} onOpen={onOpen} onClose={noop} onAnswer={answer} />;
    }
    const denyButton = () => screen.getByRole("button", { name: /^No/ });

    afterEach(() => {
      vi.restoreAllMocks();
      answered.length = 0;
      onOpen.mockClear();
    });

    it("denies one prompt per double click", async () => {
      const clock = vi.spyOn(performance, "now").mockReturnValue(10_000);
      render(<Queue />);
      await userEvent.click(denyButton());
      clock.mockReturnValue(10_499);
      await userEvent.click(denyButton());
      expect(answered).toEqual(["p1"]);
      clock.mockReturnValue(10_500);
      await userEvent.click(denyButton());
      expect(answered).toEqual(["p1", "p2"]);
    });

    it("does not keep focus on the next prompt, nor open it with a second Enter", async () => {
      const clock = vi.spyOn(performance, "now").mockReturnValue(10_000);
      render(<Queue />);
      denyButton().focus();
      await userEvent.keyboard("{Enter}");
      expect(denyButton()).not.toHaveFocus();
      clock.mockReturnValue(10_499);
      await userEvent.keyboard("{Enter}");
      expect(onOpen).not.toHaveBeenCalled();
      clock.mockReturnValue(10_500);
      await userEvent.keyboard("{Enter}");
      expect(onOpen).toHaveBeenCalledOnce();
      expect(answered).toEqual(["p1"]);
    });
  });

  it("does not open the pane with a second Enter while the answer is on its way", async () => {
    const onOpen = vi.fn();
    let settle = (_: boolean) => {};
    const onAnswer = vi.fn(() => new Promise<boolean>((resolve) => { settle = resolve; }));
    render(
      <AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={onOpen} onClose={vi.fn()} onAnswer={onAnswer} />,
    );
    await userEvent.keyboard("a{Enter}{Enter}");
    expect(onAnswer).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
    await act(async () => settle(false));
    await userEvent.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledOnce();
  });

  describe("once an answered agent has left before its answer is confirmed", () => {
    const onOpen = vi.fn();
    const [p1, p2, p3] = ["p1", "p2", "p3"].map((id) => item({ sessionId: id, sessionName: id, options: ["Yes", "No"] }));
    let settle = (_: boolean) => {};
    const onAnswer = () => new Promise<boolean>((resolve) => { settle = resolve; });
    function Queue({ items }: { items: AttentionQueueItem[] }) {
      const [selection, setSelection] = useState<AttentionSelection | null>(null);
      return (
        <AttentionQueue
          items={items}
          selectedIndex={selectedAttentionIndex(items, selection)}
          onSelect={(index) => setSelection((current) => selectAttentionAt(items, index, current))}
          onOpen={onOpen} onClose={noop} onAnswer={onAnswer}
        />
      );
    }
    const answerFirst = async (remaining: AttentionQueueItem[], answer: () => Promise<unknown> = () => userEvent.keyboard("d")) => {
      const { rerender } = render(<Queue items={[p1, ...remaining]} />);
      await answer();
      rerender(<Queue items={remaining} />);
    };

    afterEach(() => { onOpen.mockClear(); });

    it("does not open the next agent with Enter until the answer settles", async () => {
      await answerFirst([p2, p3]);
      await userEvent.keyboard("{Enter}");
      expect(onOpen).not.toHaveBeenCalled();
      await act(async () => settle(false));
      await userEvent.keyboard("{Enter}");
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(p2);
    });

    it("does not open it from a focused Open pane button either", async () => {
      await answerFirst([p2, p3], async () => {
        screen.getByRole("button", { name: /^Open pane/ }).focus();
        await userEvent.keyboard("d");
      });
      await userEvent.keyboard("{Enter}");
      expect(onOpen).not.toHaveBeenCalled();
    });

    it("opens an agent chosen with the keyboard", async () => {
      await answerFirst([p2, p3]);
      await userEvent.keyboard("j{Enter}");
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(p3);
    });

    it("opens an agent chosen with a click", async () => {
      await answerFirst([p2, p3]);
      await userEvent.click(queueRow(/p2/));
      (document.activeElement as HTMLElement).blur();
      await userEvent.keyboard("{Enter}");
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(p2);
    });

    it("opens an agent chosen before the answered one left", async () => {
      await answerFirst([p2, p3], () => userEvent.keyboard("dj"));
      await userEvent.keyboard("{Enter}");
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(p2);
    });

    it("takes no move for a choice when there is no other agent", async () => {
      await answerFirst([p2]);
      await userEvent.keyboard("j{Enter}");
      expect(onOpen).not.toHaveBeenCalled();
    });
  });

  it.each(["Snooze", "Flag", "Mute", "Handoff", "15 minutes"])("acts once for a held Enter on %s", async (name) => {
    const run = vi.fn();
    render(
      <AttentionQueue
        items={ITEMS} selectedIndex={0} onSelect={noop} onOpen={noop} onClose={noop}
        onSnooze={run} onFlag={run} onMute={run} onHandoff={run}
      />,
    );
    screen.getByRole("button", { name: new RegExp(`^${name}`) }).focus();
    await userEvent.keyboard("{Enter>4/}");
    expect(run).toHaveBeenCalledOnce();
    await userEvent.keyboard("{Enter}");
    expect(run).toHaveBeenCalledTimes(2);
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
    narrowWindow();
    render(<AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={vi.fn()} onClose={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Back to queue" })).not.toBeInTheDocument();
    await userEvent.click(queueRow(/web-client/));

    expect(screen.getByRole("button", { name: "Back to queue" })).toBeInTheDocument();
    expect(screen.getByText("Claude is asking for permission")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Back to queue" }));
    expect(screen.queryByRole("button", { name: "Back to queue" })).not.toBeInTheDocument();
    expect(queueRow(/web-client/)).toBeInTheDocument();
  });

  it.each(["a", "d", "{Enter}"])("opens the detail with %s in a narrow window, and answers only from there", async (key) => {
    narrowWindow();
    const onAnswer = vi.fn(async () => true);
    const onOpen = vi.fn();
    render(
      <AttentionQueue items={ITEMS} selectedIndex={0} onSelect={vi.fn()} onOpen={onOpen} onClose={vi.fn()} onAnswer={onAnswer} />,
    );

    await userEvent.keyboard(key);
    expect(screen.getByRole("button", { name: "Back to queue" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Confirm approval" })).not.toBeInTheDocument();
    expect(onAnswer).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();

    await userEvent.keyboard("a");
    expect(screen.getByRole("group", { name: "Confirm approval" })).toBeInTheDocument();
    expect(onAnswer).not.toHaveBeenCalled();
  });
});
