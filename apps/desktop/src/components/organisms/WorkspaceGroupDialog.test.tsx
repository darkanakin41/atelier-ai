import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { Workspace } from "@/store/workspaces";

const { mockSetProject } = vi.hoisted(() => ({
  mockSetProject: vi.fn(),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { setProject: typeof mockSetProject }) => unknown) =>
    sel({ setProject: mockSetProject }),
}));

type MockProject = { id: string; name: string };
const { mockCreateProject } = vi.hoisted(() => ({
  mockCreateProject: vi.fn(),
}));
let mockProjects: MockProject[] = [];

vi.mock("@/store/projects", () => ({
  useProjects: (sel: (s: { projects: MockProject[]; create: typeof mockCreateProject }) => unknown) =>
    sel({ projects: mockProjects, create: mockCreateProject }),
}));

import { WorkspaceGroupDialog } from "./WorkspaceGroupDialog";

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws-1",
    type: "workbench",
    name: "Test Workspace",
    folder: "/home/user/project",
    agentId: "claude",
    projectId: "p1",
    createdAt: Date.now(),
    sessionCount: 0,
    ...overrides,
  };
}

beforeEach(() => {
  mockSetProject.mockClear();
  mockCreateProject.mockClear();
  mockCreateProject.mockResolvedValue("p-new");
  mockProjects = [
    { id: "p1", name: "Atelier" },
    { id: "p2", name: "Personal" },
  ];
});

describe("WorkspaceGroupDialog", () => {
  it("does not render dialog content when closed", () => {
    render(<WorkspaceGroupDialog workspace={makeWorkspace()} open={false} onOpenChange={vi.fn()} />);
    expect(screen.queryByText("Move to project")).not.toBeInTheDocument();
  });

  it("lists existing projects", () => {
    render(<WorkspaceGroupDialog workspace={makeWorkspace()} open={true} onOpenChange={vi.fn()} />);
    expect(screen.getByText("Atelier")).toBeInTheDocument();
    expect(screen.getByText("Personal")).toBeInTheDocument();
  });

  it("preselects the workspace's current project", () => {
    render(<WorkspaceGroupDialog workspace={makeWorkspace({ projectId: "p2" })} open={true} onOpenChange={vi.fn()} />);
    expect(screen.getByText("Personal")).toHaveClass("bg-muted");
  });

  it("selecting a different project and clicking Save calls setProject with its id", async () => {
    const onOpenChange = vi.fn();
    render(<WorkspaceGroupDialog workspace={makeWorkspace({ projectId: "p1" })} open={true} onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByText("Personal"));
    fireEvent.click(screen.getByText("Save"));
    await Promise.resolve();
    expect(mockSetProject).toHaveBeenCalledWith("ws-1", "p2");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('clicking "New project…" reveals a name input, and creating selects it', async () => {
    render(<WorkspaceGroupDialog workspace={makeWorkspace()} open={true} onOpenChange={vi.fn()} />);
    fireEvent.click(screen.getByText("New project…"));
    fireEvent.change(screen.getByLabelText("New project name"), { target: { value: "New One" } });
    fireEvent.click(screen.getByText("Create"));
    await Promise.resolve();
    expect(mockCreateProject).toHaveBeenCalledWith({ name: "New One", host: undefined, defaultAgentId: "claude" });
  });
});
