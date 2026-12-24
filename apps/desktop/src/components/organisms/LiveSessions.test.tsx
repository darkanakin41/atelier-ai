import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { screen, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { LiveSessions } from "./LiveSessions";
import { SAMPLE_LIVE_SESSIONS, makeLiveSession } from "@/test/liveSessionFixtures";
import { IDLE_FOLD_THRESHOLD, sortLiveSessions, type LiveSession } from "@/lib/liveSessions";

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

function setup(overrides: Partial<Parameters<typeof LiveSessions>[0]> = {}) {
  const props = {
    sessions: sortLiveSessions(SAMPLE_LIVE_SESSIONS),
    onOpenMachines: vi.fn(),
    onOpenAttentionQueue: vi.fn(),
    onOpenSession: vi.fn(),
    onAnswer: vi.fn(),
    onInterrupt: vi.fn(),
    onKill: vi.fn(),
    onRetryMachine: vi.fn(),
    ...overrides,
  };
  render(<LiveSessions {...props} />);
  return props;
}

function rowFor(name: string): HTMLElement {
  return screen.getByRole("row", { name: new RegExp(`^${name},`) });
}

function rowNames(): string[] {
  return screen
    .getAllByRole("row")
    .slice(1)
    .filter((row) => row.querySelector("code") === null)
    .map((row) => row.getAttribute("aria-label")?.split(",")[0] ?? row.textContent ?? "");
}

describe("LiveSessions", () => {
  it("lists every session in the given order, with the headline count", () => {
    setup();
    expect(screen.getByRole("heading", { level: 2, name: "Live" })).toBeInTheDocument();
    expect(screen.getByText("8 sessions on 3 machines")).toBeInTheDocument();
    expect(rowNames()).toEqual([
      "fix-updater",
      "argocd-sync",
      "dashboard-rework",
      "ingest-retry",
      "alert-rules",
      "changelog-sync",
      "e2e-nightly",
      "renovate-batch",
    ]);
  });

  it("shows a blocked session's request, its wait, and an Answer button but no Kill", async () => {
    const user = userEvent.setup();
    const props = setup();
    const row = rowFor("fix-updater");
    expect(within(row).getByText("Allow Bash", { exact: false })).toBeInTheDocument();
    expect(within(row).getByText("waiting 4m 12s")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /Kill/ })).not.toBeInTheDocument();

    await user.click(within(row).getByRole("button", { name: "Answer fix-updater" }));
    expect(props.onAnswer).toHaveBeenCalledWith(expect.objectContaining({ key: "fix-updater" }));
    expect(props.onOpenSession).not.toHaveBeenCalled();
  });

  it.each([
    ["wide", false],
    ["compact", true],
  ])("gives a blocked command its own full-width row in the %s table, line breaks kept", (_, compact) => {
    const command = `for h in a b; do\n  ssh $h '${"x".repeat(4000)}'\ndone`;
    setup({
      compact,
      sessions: [
        makeLiveSession({
          key: "s1",
          sessionName: "deploy",
          status: "blocked",
          attention: { id: "p", complete: true, tool: "Bash", command, options: [], summary: "s", capturedAt: 0 },
        }),
      ],
    });
    const code = screen.getByText((_text, el) => el?.tagName === "CODE");
    expect(code.textContent).toBe(command);
    expect(code).toHaveClass("whitespace-pre-wrap", "break-all", "line-clamp-6");
    expect(code.closest("tr")).toBe(rowFor("deploy").nextElementSibling);
    expect(code.closest("td")?.colSpan).toBe(screen.getAllByRole("columnheader").length);
  });

  describe("a blocked command's row", () => {
    const blocked = (attention: Partial<NonNullable<LiveSession["attention"]>>) =>
      setup({
        sessions: [
          makeLiveSession({
            key: "s1",
            sessionName: "deploy",
            status: "blocked",
            attention: { id: "p", complete: true, tool: "Bash", command: "ls -la", options: [], summary: "s", capturedAt: 0, ...attention },
          }),
        ],
      });
    const NOT_READ = "Atelier did not read all of this prompt. Open the pane to read and answer it.";
    const CUT = "The command is cut here. Open the pane to read all of it.";
    afterEach(() => vi.restoreAllMocks());

    it.each([
      ["says when the text is cut", 200, true],
      ["says nothing when all of it shows", 96, false],
    ])("%s", (_, scrollHeight, cut) => {
      vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(scrollHeight);
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(96);
      blocked({});
      expect(screen.queryByText(CUT) !== null).toBe(cut);
      expect(screen.queryByText(NOT_READ)).not.toBeInTheDocument();
    });

    it.each([["with a command", "ls -la"], ["without a command", undefined]])("says when the prompt was not fully read, %s", (_, command) => {
      blocked({ complete: false, command });
      expect(screen.getByText(NOT_READ)).toBeInTheDocument();
    });

    it("opens the session on click, but not at the end of a text selection, and is no tab stop", () => {
      const props = blocked({});
      const code = screen.getByText("ls -la");
      window.getSelection()!.selectAllChildren(code);
      fireEvent.click(code);
      expect(props.onOpenSession).not.toHaveBeenCalled();
      window.getSelection()!.removeAllRanges();
      fireEvent.click(code);
      expect(props.onOpenSession).toHaveBeenCalledWith(expect.objectContaining({ key: "s1" }));
      expect(code.closest("tr")).not.toHaveAttribute("tabindex");
    });
  });

  it("shows the turn, agent and account, run time and usage of a working session", () => {
    setup();
    const row = rowFor("dashboard-rework");
    expect(within(row).getByText("Working")).toBeInTheDocument();
    expect(within(row).getByText("turn 2m 14s")).toBeInTheDocument();
    expect(within(row).getByText("Claude Code")).toBeInTheDocument();
    expect(within(row).getByText("work")).toBeInTheDocument();
    expect(within(row).getByText("48m 00s")).toBeInTheDocument();
    expect(within(row).getByText("$1.88")).toBeInTheDocument();
    expect(within(row).getByText("5h 41%")).toBeInTheDocument();
  });

  it("says n/a for usage an agent does not report", () => {
    setup();
    expect(within(rowFor("alert-rules")).getByText("n/a")).toBeInTheDocument();
    expect(within(rowFor("alert-rules")).getByText("—")).toBeInTheDocument();
  });

  it("opens a session on click and on Enter", async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.click(rowFor("dashboard-rework"));
    expect(props.onOpenSession).toHaveBeenCalledWith(expect.objectContaining({ key: "dashboard-rework" }));

    fireEvent.keyDown(rowFor("changelog-sync"), { key: "Enter" });
    expect(props.onOpenSession).toHaveBeenLastCalledWith(expect.objectContaining({ key: "changelog-sync" }));
  });

  it("answers, interrupts and kills from the keyboard on the focused row", () => {
    const props = setup();
    fireEvent.keyDown(rowFor("fix-updater"), { key: "a" });
    expect(props.onAnswer).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(rowFor("dashboard-rework"), { key: "i" });
    expect(props.onInterrupt).toHaveBeenCalledWith(expect.objectContaining({ key: "dashboard-rework" }));

    fireEvent.keyDown(rowFor("changelog-sync"), { key: "i" });
    fireEvent.keyDown(rowFor("fix-updater"), { key: "x" });
    fireEvent.keyDown(rowFor("dashboard-rework"), { key: "a", ctrlKey: true });
    expect(props.onInterrupt).toHaveBeenCalledTimes(1);
    expect(props.onAnswer).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(rowFor("changelog-sync"), { key: "x" });
    expect(screen.getByRole("alertdialog", { name: "Kill changelog-sync?" })).toBeInTheDocument();
  });

  it("ignores keys pressed on a button inside the row", () => {
    const props = setup();
    fireEvent.keyDown(within(rowFor("dashboard-rework")).getByRole("button", { name: "Kill dashboard-rework" }), { key: "Enter" });
    expect(props.onOpenSession).not.toHaveBeenCalled();
  });

  it("interrupts only a working session", async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.click(within(rowFor("dashboard-rework")).getByRole("button", { name: "Interrupt dashboard-rework" }));
    expect(props.onInterrupt).toHaveBeenCalledTimes(1);
    expect(props.onOpenSession).not.toHaveBeenCalled();
    expect(within(rowFor("changelog-sync")).queryByRole("button", { name: /Interrupt/ })).not.toBeInTheDocument();
  });

  it("asks before killing, and kills only once confirmed", async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.click(within(rowFor("e2e-nightly")).getByRole("button", { name: "Kill e2e-nightly" }));
    const dialog = screen.getByRole("alertdialog", { name: "Kill e2e-nightly?" });
    expect(within(dialog).getByText("The agent process stops and its pane closes. Its transcript stays on disk.")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(props.onKill).not.toHaveBeenCalled();

    await user.click(within(rowFor("e2e-nightly")).getByRole("button", { name: "Kill e2e-nightly" }));
    await user.click(screen.getByRole("button", { name: "Kill session" }));
    expect(props.onKill).toHaveBeenCalledWith(expect.objectContaining({ key: "e2e-nightly" }));
  });

  it("filters by machine and falls back to all when the machine leaves", async () => {
    const user = userEvent.setup();
    const sessions = sortLiveSessions(SAMPLE_LIVE_SESSIONS);
    const props = setup({ sessions });
    const filter = screen.getByRole("group", { name: "Machine" });
    expect(within(filter).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "All 8",
      "This machine 3",
      "forge 3",
      "studio-mac 2",
    ]);

    await user.click(within(filter).getByRole("button", { name: "forge 3" }));
    expect(rowNames()).toEqual(["fix-updater", "ingest-retry", "e2e-nightly"]);
    expect(props.onOpenSession).not.toHaveBeenCalled();
  });

  it("hides the machine filter with a single machine", () => {
    setup({ sessions: [makeLiveSession()] });
    expect(screen.queryByRole("group", { name: "Machine" })).not.toBeInTheDocument();
  });

  it("opens the Attention queue from the header", async () => {
    const user = userEvent.setup();
    const props = setup();
    await user.click(screen.getByRole("button", { name: "Attention queue" }));
    expect(props.onOpenAttentionQueue).toHaveBeenCalledTimes(1);
  });

  it("says what to do when nothing runs", () => {
    setup({ sessions: [] });
    expect(screen.getByText("0 sessions")).toBeInTheDocument();
    expect(screen.getByText("Nothing running.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("says all idle and mutes every row when nothing works", () => {
    setup({ sessions: [makeLiveSession({ key: "a", status: "idle" }), makeLiveSession({ key: "b", status: "idle", machine: "forge" })] });
    expect(screen.getByText("2 sessions · all idle")).toBeInTheDocument();
    expect(screen.getAllByText("Waiting for a prompt")).toHaveLength(2);
  });

  it("folds idle sessions above the threshold and shows them on request", async () => {
    const user = userEvent.setup();
    const sessions: LiveSession[] = Array.from({ length: IDLE_FOLD_THRESHOLD + 2 }, (_, i) =>
      makeLiveSession({ key: `s${i}`, sessionName: `s${i}`, status: i < 4 ? "working" : "idle" }),
    );
    setup({ sessions });
    expect(rowNames()).toHaveLength(4 + 1);

    await user.click(screen.getByRole("button", { name: "Show 10 idle sessions" }));
    expect(rowNames()).toHaveLength(sessions.length + 1);

    await user.click(screen.getByRole("button", { name: "Hide idle sessions" }));
    expect(rowNames()).toHaveLength(5);
  });

  it("names an unreachable machine with Retry and Open Machines", async () => {
    const user = userEvent.setup();
    const props = setup({ unreachable: [{ host: "nas", reason: "SSH timed out" }] });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("nas is unreachable");
    expect(alert).toHaveTextContent("SSH timed out");
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(props.onRetryMachine).toHaveBeenCalledWith("nas");
    await user.click(within(alert).getByRole("button", { name: "Open Machines" }));
    expect(props.onOpenMachines).toHaveBeenCalledTimes(1);
  });

  it("disables Retry while the previous probe of that machine still runs", () => {
    setup({ unreachable: [{ host: "nas", reason: "SSH timed out" }], probing: ["nas"] });
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "Still checking…" })).toBeDisabled();
  });

  describe("compact", () => {
    it("drops the status, agent and running columns and moves actions into a menu", async () => {
      const user = userEvent.setup();
      const props = setup({ compact: true });
      expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
        "Session",
        "Activity",
        "Machine",
        "Usage",
        "Actions",
      ]);
      expect(screen.getByRole("combobox", { name: "Machine" })).toBeInTheDocument();
      expect(rowFor("dashboard-rework")).toHaveAttribute("title", "Claude Code · work");

      await user.click(within(rowFor("dashboard-rework")).getByRole("button", { name: "More actions for dashboard-rework" }));
      await user.click(screen.getByRole("menuitem", { name: "Interrupt" }));
      expect(props.onInterrupt).toHaveBeenCalledWith(expect.objectContaining({ key: "dashboard-rework" }));
      expect(props.onOpenSession).not.toHaveBeenCalled();

      await user.click(within(rowFor("changelog-sync")).getByRole("button", { name: "More actions for changelog-sync" }));
      expect(screen.queryByRole("menuitem", { name: "Interrupt" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("menuitem", { name: "Kill session…" }));
      expect(screen.getByRole("alertdialog", { name: "Kill changelog-sync?" })).toBeInTheDocument();
    });
  });
});
