import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatusBar } from "./StatusBar";

describe("StatusBar", () => {
  it("renders '0 sessions' correctly", () => {
    render(<StatusBar sessionCount={0} backendConnected={false} backendConfigured={false} />);
    expect(screen.getByText("0 sessions")).toBeDefined();
  });

  it("renders '1 session' in the singular", () => {
    render(<StatusBar sessionCount={1} backendConnected={false} backendConfigured={false} />);
    expect(screen.getByText("1 session")).toBeDefined();
  });

  it("renders '3 sessions' in the plural", () => {
    render(<StatusBar sessionCount={3} backendConnected={false} backendConfigured={false} />);
    expect(screen.getByText("3 sessions")).toBeDefined();
  });

  it("renders model name when provided", () => {
    render(<StatusBar sessionCount={0} activeModel="claude-opus-4" backendConnected={false} backendConfigured={false} />);
    expect(screen.getByText("model: claude-opus-4")).toBeDefined();
  });

  it("omits model section when not provided", () => {
    render(<StatusBar sessionCount={0} backendConnected={false} backendConfigured={false} />);
    expect(screen.queryByText(/model:/)).toBeNull();
  });

  it("shows 'Connected' when backendConnected is true", () => {
    render(<StatusBar sessionCount={0} backendConnected={true} backendConfigured={true} />);
    expect(screen.getByText("Connected")).toBeDefined();
  });

  it("shows a neutral 'Local' when the backend is not configured and offline", () => {
    render(<StatusBar sessionCount={0} backendConnected={false} backendConfigured={false} />);
    expect(screen.getByText("Local")).toBeDefined();
    expect(screen.queryByText("Disconnected")).toBeNull();
  });

  it("shows red 'Disconnected' only when a configured backend is down", () => {
    render(<StatusBar sessionCount={0} backendConnected={false} backendConfigured={true} />);
    expect(screen.getByText("Disconnected")).toBeDefined();
  });

  it("omits the blocked chip when blockedCount is 0 or omitted", () => {
    render(<StatusBar sessionCount={0} backendConnected={false} backendConfigured={false} />);
    expect(screen.queryByText(/need you/)).toBeNull();
  });

  it("shows the blocked chip in the singular for 1", () => {
    render(<StatusBar sessionCount={0} backendConnected={false} backendConfigured={false} blockedCount={1} />);
    expect(screen.getByText("1 needs you")).toBeDefined();
  });

  it("shows the blocked chip in the plural for >1", () => {
    render(<StatusBar sessionCount={0} backendConnected={false} backendConfigured={false} blockedCount={3} />);
    expect(screen.getByText("3 need you")).toBeDefined();
  });
});
