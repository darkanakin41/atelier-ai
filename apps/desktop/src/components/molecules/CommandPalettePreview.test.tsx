import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CommandPalettePreview } from "./CommandPalettePreview";

describe("CommandPalettePreview", () => {
  it("previews a workspace with folder and machine", () => {
    render(<CommandPalettePreview item={{ kind: "workspace", name: "atelier-ai", folder: "/repo", remoteHost: "buildbox", status: "blocked" }} />);
    expect(screen.getByRole("heading", { name: "atelier-ai" })).toBeInTheDocument();
    expect(screen.getByText("/repo")).toBeInTheDocument();
    expect(screen.getByText("buildbox")).toBeInTheDocument();
    expect(screen.getByText("Needs you")).toBeInTheDocument();
  });

  it("says that every session of a workspace has exited", () => {
    render(<CommandPalettePreview item={{ kind: "workspace", name: "atelier-ai", folder: "/repo", status: "exited" }} />);
    expect(screen.getByText("Exited")).toBeInTheDocument();
  });

  it("previews a session", () => {
    render(<CommandPalettePreview item={{ kind: "mru", workspaceName: "api", sessionName: "Claude", sessionKind: "agent", sessionId: "s1", workspaceId: "w1" }} />);
    expect(screen.getByRole("heading", { name: "Claude" })).toBeInTheDocument();
    expect(screen.getByText("api")).toBeInTheDocument();
  });

  it("previews an action", () => {
    render(<CommandPalettePreview item={{ kind: "action", label: "Open Settings", hint: "Ctrl+," }} />);
    expect(screen.getByRole("heading", { name: "Open Settings" })).toBeInTheDocument();
    expect(screen.getByText("Ctrl+,")).toBeInTheDocument();
  });

  it("renders a prompt when nothing is selected", () => {
    render(<CommandPalettePreview />);
    expect(screen.getByText("Select a row to preview it.")).toBeInTheDocument();
  });
});
