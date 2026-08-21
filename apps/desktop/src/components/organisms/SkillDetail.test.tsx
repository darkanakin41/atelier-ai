import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SkillDetail } from "./SkillDetail";

const base = {
  name: "pdf-tools",
  description: "PDF",
  server: { present: true, hash: "h1" },
  user: undefined,
  project: { present: true, hash: "h2" },
  badge: "update" as const,
};
const handlers = { serverAvailable: true, onBack: vi.fn(), onInstall: vi.fn(), onUpdate: vi.fn(), onUpload: vi.fn() };

describe("SkillDetail", () => {
  it("shows Install to user when user-level is absent", () => {
    render(<SkillDetail skill={base} {...handlers} />);
    fireEvent.click(screen.getByRole("button", { name: "Install to user" }));
    expect(handlers.onInstall).toHaveBeenCalledWith("user");
  });
  it("renders the skill name as an h2", () => {
    render(<SkillDetail skill={base} {...handlers} />);
    expect(screen.getByRole("heading", { level: 2, name: "pdf-tools" })).toBeInTheDocument();
  });
  it("shows Update for a differing project location", () => {
    render(<SkillDetail skill={base} {...handlers} />);
    fireEvent.click(screen.getByRole("button", { name: "Update project" }));
    expect(handlers.onUpdate).toHaveBeenCalledWith("project");
  });
  it("disables Upload when already on the server", () => {
    render(<SkillDetail skill={base} {...handlers} />);
    expect(screen.getByRole("button", { name: /upload to server/i })).toBeDisabled();
  });
  it("enables Upload for a local-only skill", () => {
    const localOnly = { name: "x", description: "", server: undefined, user: { present: true, hash: "h" }, project: undefined, badge: "local" as const };
    render(<SkillDetail skill={localOnly} {...handlers} />);
    const btn = screen.getByRole("button", { name: /upload to server/i });
    expect(btn).toBeEnabled();
    fireEvent.click(btn);
    expect(handlers.onUpload).toHaveBeenCalledWith("user");
  });
  it("calls onBack", () => {
    render(<SkillDetail skill={base} {...handlers} />);
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(handlers.onBack).toHaveBeenCalled();
  });
  it("hides the Server row and Upload button when the backend is unavailable", () => {
    const localOnly = { name: "x", description: "", server: undefined, user: { present: true, hash: "h" }, project: undefined, badge: "local" as const };
    render(<SkillDetail skill={localOnly} {...handlers} serverAvailable={false} />);
    expect(screen.queryByText("Server")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /upload to server/i })).not.toBeInTheDocument();
  });
});
