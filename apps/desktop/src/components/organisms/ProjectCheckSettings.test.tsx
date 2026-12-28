import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { makeCheckResult } from "@/test/checkFixtures";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/plugin-store", () => ({ LazyStore: class { get = vi.fn(); set = vi.fn(async () => {}); save = vi.fn(async () => {}); } }));

import { checkKey, type ProjectCheck } from "@/lib/projectCheck";
import { useProjectChecks } from "@/store/projectChecks";
import { useProjects, type Project } from "@/store/projects";
import { ProjectCheckSettings } from "./ProjectCheckSettings";

const savedCheck = () => useProjects.getState().projects[0].check;
const command = () => screen.getByRole("textbox", { name: "Command" });

function Settings() {
  return <ProjectCheckSettings project={useProjects((s) => s.projects[0])} />;
}
async function show(check?: ProjectCheck, extra: Partial<Project> = {}) {
  useProjects.setState({ projects: [{ id: "p1", name: "store", folders: ["/a"], defaultAgentId: "claude", createdAt: 0, env: { A: "1" }, check, ...extra }] });
  render(<Settings />);
  await act(async () => {});
}

beforeEach(() => {
  mocks.invoke.mockReset().mockImplementation((cmd: string) =>
    cmd === "read_npm_scripts"
      ? Promise.resolve({ package_manager: "pnpm", scripts: [{ name: "dev", command: "" }, { name: "test", command: "" }, { name: "check", command: "" }] })
      : new Promise(() => {}),
  );
  useProjectChecks.setState({ runs: [], results: {}, workStates: {} });
});

describe("ProjectCheckSettings", () => {
  it("is off until a command is typed, and never automatic by itself", async () => {
    await show();
    expect(screen.getByRole("radio", { name: "Each time an agent finishes" })).toBeDisabled();
    expect(screen.getByText(/runs code that the agent has just written/)).toBeInTheDocument();
    await userEvent.type(command(), "make check");
    expect(savedCheck()).toBeUndefined();
    await userEvent.tab();
    expect(savedCheck()).toEqual({ command: "make check", automatic: false, timeoutMinutes: 10 });
  });

  it("fills the command with a suggestion, and runs nothing", async () => {
    await show();
    expect(screen.queryByRole("button", { name: "Use pnpm run dev" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Use pnpm run check" }));
    expect(command()).toHaveValue("pnpm run check");
    expect(savedCheck()?.command).toBe("pnpm run check");
    expect(mocks.invoke).not.toHaveBeenCalledWith("run_project_check", expect.anything());
  });

  it("saves when to run it and for how long, within limits", async () => {
    await show({ command: "make", automatic: false, timeoutMinutes: 10 });
    await userEvent.click(screen.getByRole("radio", { name: "Each time an agent finishes" }));
    expect(savedCheck()?.automatic).toBe(true);
    const limit = screen.getByRole("spinbutton", { name: "Stop after" });
    await userEvent.clear(limit);
    await userEvent.type(limit, "9999");
    await userEvent.tab();
    expect(savedCheck()?.timeoutMinutes).toBe(240);
    await userEvent.clear(limit);
    await userEvent.tab();
    expect(limit).toHaveValue(240);
  });

  it("turns everything off with the command", async () => {
    await show({ command: "make", automatic: true, timeoutMinutes: 5 });
    await userEvent.clear(command());
    await userEvent.tab();
    expect(savedCheck()).toBeUndefined();
  });

  it("takes back what was typed with Escape", async () => {
    await show({ command: "make", automatic: false, timeoutMinutes: 5 });
    await userEvent.type(command(), " all{Escape}");
    expect(command()).toHaveValue("make");
    expect(savedCheck()?.command).toBe("make");
  });

  it("tries the typed command in the project's folder, one at a time", async () => {
    await show();
    await userEvent.type(command(), "make");
    await userEvent.click(screen.getByRole("button", { name: "Try it now" }));
    expect(mocks.invoke).toHaveBeenCalledWith("run_project_check", expect.objectContaining({ folder: "/a", command: "make", env: { A: "1" } }));
    expect(screen.getByRole("button", { name: "Try it now" })).toBeDisabled();
    expect(screen.getByText(/^Checking… /)).toBeInTheDocument();
  });

  it("does not show the result of an earlier command", async () => {
    useProjectChecks.setState({ results: { [checkKey({ folder: "/a" })]: makeCheckResult({ command: "make" }) } });
    await show({ command: "make", automatic: false, timeoutMinutes: 5 });
    expect(screen.getByText("Check passed")).toBeInTheDocument();
    await userEvent.type(command(), " all");
    expect(screen.queryByText("Check passed")).not.toBeInTheDocument();
  });

  it("cannot try a command without a folder", async () => {
    await show({ command: "make", automatic: false, timeoutMinutes: 5 }, { folders: [] });
    expect(screen.getByRole("button", { name: "Try it now" })).toBeDisabled();
    expect(screen.getByText("Add a folder to the project first")).toBeInTheDocument();
  });
});
