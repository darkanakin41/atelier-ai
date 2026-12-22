import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { LiveSessionActivity } from "./LiveSessionActivity";
import { makeLiveSession } from "@/test/liveSessionFixtures";

function renderFor(overrides: Parameters<typeof makeLiveSession>[0]) {
  return render(<LiveSessionActivity session={makeLiveSession(overrides)} />);
}

describe("LiveSessionActivity", () => {
  it("shows the tool, its subject and the wait of a blocked session", () => {
    renderFor({ status: "blocked", attention: { id: "prompt-1", complete: true, tool: "Edit", command: "values.yaml", options: [], summary: "s", capturedAt: 0 }, waitingMs: 38_000 });
    expect(screen.getByText("Allow Edit", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("values.yaml")).toBeInTheDocument();
    expect(screen.getByText("waiting 38s")).toBeInTheDocument();
  });

  it("falls back on the summary, then on a generic request, without a wait", () => {
    const { unmount } = renderFor({ status: "blocked", attention: { id: "prompt-1", complete: true, options: [], summary: "Plan ready", capturedAt: 0 }, waitingMs: null });
    expect(screen.getByText("Plan ready")).toBeInTheDocument();
    expect(screen.queryByText(/waiting/)).not.toBeInTheDocument();
    unmount();
    renderFor({ status: "blocked", attention: undefined, waitingMs: null });
    expect(screen.getByText("Waiting for your answer")).toBeInTheDocument();
  });

  it("shows the current turn of a working session, or Working before the first read", () => {
    const { unmount } = renderFor({ status: "working", turnMs: 134_000 });
    expect(screen.getByText("turn 2m 14s")).toBeInTheDocument();
    unmount();
    renderFor({ status: "working", turnMs: null });
    expect(screen.getByText("Working")).toBeInTheDocument();
  });

  it("shows a finished session with its last turn when known", () => {
    const { unmount } = renderFor({ status: "done", lastTurnMs: 214_000 });
    expect(screen.getByText("Finished")).toBeInTheDocument();
    expect(screen.getByText("last turn 3m 34s")).toBeInTheDocument();
    unmount();
    renderFor({ status: "done", lastTurnMs: null });
    expect(screen.queryByText(/last turn/)).not.toBeInTheDocument();
  });

  it("shows background work and a schedule beside an idle session", () => {
    renderFor({ status: "idle", background: ["monitor", "shell"], scheduled: true });
    expect(screen.getByText("Waiting for a prompt")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Background shell, Monitoring" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Scheduled to resume" })).toBeInTheDocument();
  });
});
