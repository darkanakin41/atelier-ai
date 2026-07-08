import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";

const WORKSPACE = {
  id: "w1",
  name: "demo",
  folder: "/tmp",
  agentId: "claude",
  remoteHost: null,
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};
const SESSION = {
  id: "s1",
  workspaceId: "w1",
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: "2024-01-01T01:00:00.000Z",
  exitCode: 0,
};

vi.mock("./components/WorkspaceList", () => ({
  WorkspaceList: ({ onSelect }: { onSelect: (w: typeof WORKSPACE) => void }) => (
    <button onClick={() => onSelect(WORKSPACE)}>select-workspace</button>
  ),
}));
vi.mock("./components/SessionList", () => ({
  SessionList: ({ onSelect, onBack }: { onSelect: (s: typeof SESSION) => void; onBack: () => void }) => (
    <div>
      <button onClick={() => onSelect(SESSION)}>select-session</button>
      <button onClick={onBack}>back-to-workspaces</button>
    </div>
  ),
}));
vi.mock("./components/SessionView", () => ({
  SessionView: ({ onBack }: { onBack: () => void }) => <button onClick={onBack}>back-to-sessions</button>,
}));

describe("App", () => {
  it("starts on the workspace list", () => {
    render(<App />);
    expect(screen.getByText("select-workspace")).toBeInTheDocument();
  });

  it("navigates workspaces → sessions → session and back", async () => {
    render(<App />);
    await userEvent.click(screen.getByText("select-workspace"));
    expect(screen.getByText("select-session")).toBeInTheDocument();

    await userEvent.click(screen.getByText("select-session"));
    expect(screen.getByText("back-to-sessions")).toBeInTheDocument();

    await userEvent.click(screen.getByText("back-to-sessions"));
    expect(screen.getByText("select-session")).toBeInTheDocument();

    await userEvent.click(screen.getByText("back-to-workspaces"));
    expect(screen.getByText("select-workspace")).toBeInTheDocument();
  });
});
