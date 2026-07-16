import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const { state } = vi.hoisted(() => ({
  state: { online: false, url: "http://localhost:3000" },
}));

vi.mock("@/store/backend", () => ({
  useBackend: (sel: (s: { online: boolean; url: string }) => unknown) => sel(state),
}));

import { BackendStatus } from "./BackendStatus";

beforeEach(() => {
  state.online = false;
  state.url = "http://localhost:3000";
});

describe("BackendStatus", () => {
  it("renders 'Connected' and the host when online", () => {
    state.online = true;
    state.url = "http://localhost:3000";
    render(<BackendStatus collapsed={false} onOpenSettings={vi.fn()} />);
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("localhost:3000")).toBeInTheDocument();
  });

  it("renders 'Disconnected' when offline", () => {
    state.online = false;
    render(<BackendStatus collapsed={false} onOpenSettings={vi.fn()} />);
    expect(screen.getByText("Disconnected")).toBeInTheDocument();
  });

  it("clicking calls onOpenSettings", () => {
    const onOpenSettings = vi.fn();
    render(<BackendStatus collapsed={false} onOpenSettings={onOpenSettings} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("collapsed mode renders the dot and title without the text label", () => {
    state.online = true;
    render(<BackendStatus collapsed onOpenSettings={vi.fn()} />);
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
    expect(
      screen.getByTitle("Backend: Connected (http://localhost:3000)"),
    ).toBeInTheDocument();
  });

  it("collapsed mode exposes the status as the accessible name", () => {
    state.online = true;
    render(<BackendStatus collapsed onOpenSettings={vi.fn()} />);
    expect(
      screen.getByRole("button", { name: "Backend: Connected (http://localhost:3000)" }),
    ).toBeInTheDocument();
  });

  it("falls back to the raw url when host parsing fails", () => {
    state.online = true;
    state.url = "not-a-url";
    render(<BackendStatus collapsed={false} onOpenSettings={vi.fn()} />);
    expect(screen.getByText("not-a-url")).toBeInTheDocument();
  });
});
