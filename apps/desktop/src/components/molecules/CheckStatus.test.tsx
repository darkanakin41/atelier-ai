import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { makeCheckResult } from "@/test/checkFixtures";
import type { CheckView } from "@/lib/projectCheck";
import { CheckStatus } from "./CheckStatus";

function show(view: CheckView, { automatic = false, sharedWith = [] as string[] } = {}) {
  const handlers = { onRun: vi.fn(), onStop: vi.fn(), onSetUp: vi.fn(), onSeeOutput: vi.fn() };
  const ui = (next: CheckView) => <CheckStatus view={next} automatic={automatic} sessionName="fix" sharedWith={sharedWith} {...handlers} />;
  const { rerender } = render(ui(view));
  return { ...handlers, change: (next: CheckView) => rerender(ui(next)) };
}
const result = (overrides = {}, outOfDate = false): CheckView => ({ kind: "result", result: makeCheckResult(overrides), outOfDate });

describe("CheckStatus", () => {
  it.each([
    [{ kind: "unset" }, "No check set", "Set up fix", "onSetUp"],
    [{ kind: "none" }, "Only when you ask", "Run check fix", "onRun"],
    [{ kind: "waiting", command: "make", after: "search" }, "After search", "Stop fix", "onStop"],
    [result({ result: "failed" }), "Check failed", "See output fix", "onSeeOutput"],
    [result({ result: "timedOut" }), "Stopped after 10 minutes", "See output fix", "onSeeOutput"],
    [result({}, true), "Passed, but files changed since", "Run again fix", "onRun"],
    [result({ result: "notStarted", message: "pnpm not found", output: "" }), "Could not start: pnpm not found", "Set up fix", "onSetUp"],
  ] as [CheckView, string, string, "onRun" | "onStop" | "onSetUp" | "onSeeOutput"][])("%o", async (view, text, button, handler) => {
    const handlers = show(view);
    expect(screen.getByText(text)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: button }));
    expect(handlers[handler]).toHaveBeenCalledTimes(1);
  });

  it("names the command, the time and who shares the result", () => {
    show(result(), { sharedWith: ["tests"] });
    expect(screen.getByText("Check passed")).toBeInTheDocument();
    expect(screen.getByText("pnpm check · 1m 52s, shared with tests")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("counts the time of a run on another machine, and cannot stop it twice", () => {
    const running = { kind: "running", command: "make", host: "buildbox", startedAt: Date.now() - 63_000 } as const;
    const { change } = show({ ...running, stopping: false });
    expect(screen.getByText(/^Checking on buildbox… 1m 03s$/)).toBeInTheDocument();
    change({ ...running, stopping: true });
    expect(screen.getByText("Stopping…")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("tells an automatic check that did not run from one that waits for the user", () => {
    show({ kind: "none" }, { automatic: true });
    expect(screen.getByText("Not checked")).toBeInTheDocument();
    expect(screen.queryByText("Only when you ask")).not.toBeInTheDocument();
  });

  it("keeps the focus in place, and off the action that comes next", async () => {
    const { onRun, onStop, change } = show({ kind: "none" });
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    change({ kind: "running", command: "make", startedAt: Date.now(), stopping: false });
    expect(screen.getByRole("group", { name: "Check of fix" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(onStop).not.toHaveBeenCalled();
  });
});
