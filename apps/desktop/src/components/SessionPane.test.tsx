import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SessionPane } from "./SessionPane";
import type { Session } from "@/store/workspaces";

vi.mock("@dnd-kit/sortable", () => ({
  useSortable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: vi.fn(),
    transform: null,
    transition: undefined,
    isDragging: false,
  }),
}));
vi.mock("@dnd-kit/utilities", () => ({
  CSS: { Transform: { toString: () => "" } },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("@/components/Terminal", () => ({ Terminal: vi.fn(() => null) }));

function makeSession(overrides?: Partial<Session>): Session {
  return { sessionId: "s1", kind: "agent", status: "working", ...overrides };
}

const baseProps = {
  index: 0,
  isActive: false,
  workspaceId: "ws-1",
  ptyId: "s1:0",
  command: "claude",
  args: [],
  onFocus: vi.fn(),
  onClose: vi.fn(),
  onExit: vi.fn(),
  onShortcut: vi.fn(() => false as boolean),
  onReset: vi.fn(),
  onToggleFullscreen: vi.fn(),
  isFullscreen: false,
  hidden: false,
  visible: true,
};

describe("SessionPane waiting banner", () => {
  it("is hidden when status is working", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "working" })} />);
    expect(screen.queryByText(/waiting for input/i)).not.toBeInTheDocument();
  });

  it("is hidden when status is exited", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "exited" })} />);
    expect(screen.queryByText(/waiting for input/i)).not.toBeInTheDocument();
  });

  it("is shown when status is blocked", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    expect(screen.getByText(/waiting for input/i)).toBeInTheDocument();
  });
});

describe("SessionPane status ring", () => {
  it("rings the pane amber when blocked", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    expect(container.querySelector('[data-status-ring="blocked"]')).not.toBeNull();
  });
  it("rings the pane blue when done", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession({ status: "done" })} />);
    expect(container.querySelector('[data-status-ring="done"]')).not.toBeNull();
  });
  it("no ring when working", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession({ status: "working" })} />);
    expect(container.querySelector("[data-status-ring]")).toBeNull();
  });
  it("no ring when idle", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession({ status: "idle" })} />);
    expect(container.querySelector("[data-status-ring]")).toBeNull();
  });
  it("no ring when exited", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession({ status: "exited" })} />);
    expect(container.querySelector("[data-status-ring]")).toBeNull();
  });
});

describe("SessionPane header controls", () => {
  it("fullscreen toggle calls onToggleFullscreen", () => {
    const onToggleFullscreen = vi.fn();
    render(
      <SessionPane {...baseProps} onToggleFullscreen={onToggleFullscreen} session={makeSession()} />,
    );
    fireEvent.click(screen.getByTitle("Fullscreen"));
    expect(onToggleFullscreen).toHaveBeenCalledOnce();
  });

  it("shows an exit-fullscreen control when fullscreen", () => {
    render(<SessionPane {...baseProps} isFullscreen session={makeSession()} />);
    expect(screen.getByTitle("Exit fullscreen")).toBeInTheDocument();
    expect(screen.queryByTitle("Fullscreen")).not.toBeInTheDocument();
  });

  it("collapses to display:none when hidden but stays mounted", () => {
    const { container } = render(
      <SessionPane {...baseProps} hidden session={makeSession({ name: "KEPT" })} />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.classList.contains("hidden")).toBe(true);
    expect(root.classList.contains("flex")).toBe(false);
    // Still rendered (not unmounted) so its terminal/PTY survives.
    expect(screen.getByText("KEPT")).toBeInTheDocument();
  });

  it("reset asks for confirmation before calling onReset", () => {
    const onReset = vi.fn();
    render(<SessionPane {...baseProps} onReset={onReset} session={makeSession()} />);
    fireEvent.click(screen.getByTitle("Reset session"));
    expect(onReset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(onReset).toHaveBeenCalledOnce();
  });
});
