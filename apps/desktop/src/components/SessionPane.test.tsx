import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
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
  return { sessionId: "s1", kind: "agent", status: "running", ...overrides };
}

const baseProps = {
  index: 0,
  isActive: false,
  workspaceId: "ws-1",
  command: "claude",
  args: [],
  onFocus: vi.fn(),
  onClose: vi.fn(),
  onExit: vi.fn(),
  onShortcut: vi.fn(() => false as boolean),
};

describe("SessionPane waiting banner", () => {
  it("is hidden when status is running", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "running" })} />);
    expect(screen.queryByText(/waiting for input/i)).not.toBeInTheDocument();
  });

  it("is hidden when status is exited", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "exited" })} />);
    expect(screen.queryByText(/waiting for input/i)).not.toBeInTheDocument();
  });

  it("is shown when status is waiting", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "waiting" })} />);
    expect(screen.getByText(/waiting for input/i)).toBeInTheDocument();
  });
});
