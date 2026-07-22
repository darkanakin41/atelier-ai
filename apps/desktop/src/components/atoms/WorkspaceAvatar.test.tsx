import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkspaceAvatar } from "./WorkspaceAvatar";

describe("WorkspaceAvatar", () => {
  it("renders the first letter of the name uppercased", () => {
    render(<WorkspaceAvatar name="atelier" />);
    expect(screen.getByText("A")).toBeInTheDocument();
  });

  it("uppercases the initial even when name starts lowercase", () => {
    render(<WorkspaceAvatar name="my-project" />);
    expect(screen.getByText("M")).toBeInTheDocument();
  });

  it("falls back to ? when name is empty", () => {
    render(<WorkspaceAvatar name="" />);
    expect(screen.getByText("?")).toBeInTheDocument();
  });

  it("shows the working dot when status=working", () => {
    const { container } = render(<WorkspaceAvatar name="test" status="working" />);
    const dot = container.querySelector(".bg-emerald-400");
    expect(dot).toBeInTheDocument();
  });

  it("does not show any dot by default (idle)", () => {
    const { container } = render(<WorkspaceAvatar name="test" />);
    expect(container.querySelector(".bg-emerald-400")).not.toBeInTheDocument();
    expect(container.querySelector(".pulse-running")).not.toBeInTheDocument();
    expect(container.querySelector(".bg-sky-400")).not.toBeInTheDocument();
  });

  it("shows a primary-accent pulsing dot when status=blocked", () => {
    const { container } = render(<WorkspaceAvatar name="test" status="blocked" />);
    expect(container.querySelector(".pulse-running")).toBeInTheDocument();
    expect(container.querySelector(".bg-emerald-400")).not.toBeInTheDocument();
  });

  it("shows only one dot regardless of status", () => {
    const { container } = render(<WorkspaceAvatar name="test" status="blocked" />);
    const dots = container.querySelectorAll(".absolute.-bottom-0\\.5");
    expect(dots).toHaveLength(1);
  });

  it("shows sky-400 dot when status=done", () => {
    const { container } = render(<WorkspaceAvatar name="test" status="done" />);
    expect(container.querySelector(".bg-sky-400")).toBeInTheDocument();
  });

  it("applies sm size classes by default", () => {
    const { container } = render(<WorkspaceAvatar name="test" />);
    const avatar = container.querySelector(".size-5");
    expect(avatar).toBeInTheDocument();
  });

  it("applies md size classes when size=md", () => {
    const { container } = render(<WorkspaceAvatar name="test" size="md" />);
    const avatar = container.querySelector(".size-6");
    expect(avatar).toBeInTheDocument();
  });
});
