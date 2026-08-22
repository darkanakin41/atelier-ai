import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatusBar } from "./StatusBar";

describe("StatusBar", () => {
  it("renders '0 sessions' correctly", () => {
    render(<StatusBar sessionCount={0} />);
    expect(screen.getByText("0 sessions")).toBeDefined();
  });

  it("renders '1 session' in the singular", () => {
    render(<StatusBar sessionCount={1} />);
    expect(screen.getByText("1 session")).toBeDefined();
  });

  it("renders '3 sessions' in the plural", () => {
    render(<StatusBar sessionCount={3} />);
    expect(screen.getByText("3 sessions")).toBeDefined();
  });

  it("renders model name when provided", () => {
    render(<StatusBar sessionCount={0} activeModel="claude-opus-4" />);
    expect(screen.getByText("model: claude-opus-4")).toBeDefined();
  });

  it("omits model section when not provided", () => {
    render(<StatusBar sessionCount={0} />);
    expect(screen.queryByText(/model:/)).toBeNull();
  });

  it("renders the active identity chip when provided", () => {
    render(<StatusBar sessionCount={0} activeIdentity="Work@local" />);
    expect(screen.getByText("Work@local")).toBeDefined();
  });

  it("omits the identity chip when not provided", () => {
    render(<StatusBar sessionCount={0} />);
    expect(screen.queryByText(/@/)).toBeNull();
  });

  it("omits the blocked chip when blockedCount is 0 or omitted", () => {
    render(<StatusBar sessionCount={0} />);
    expect(screen.queryByText(/need you/)).toBeNull();
  });

  it("shows the blocked chip in the singular for 1", () => {
    render(<StatusBar sessionCount={0} blockedCount={1} />);
    expect(screen.getByText("1 needs you")).toBeDefined();
  });

  it("shows the blocked chip in the plural for >1", () => {
    render(<StatusBar sessionCount={0} blockedCount={3} />);
    expect(screen.getByText("3 need you")).toBeDefined();
  });
});
