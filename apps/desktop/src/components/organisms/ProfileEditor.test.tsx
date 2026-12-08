import { describe, it, expect, vi, beforeAll } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { ProfileEditor } from "./ProfileEditor";
import type { MachineProfile } from "@/lib/machineProfiles";

const WORKSTATION: MachineProfile = {
  id: "p1",
  name: "Workstation",
  description: "Daily driver",
  agents: [{ agentId: "claude", rule: { kind: "latest" } }],
};

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

function setup(props: Partial<Parameters<typeof ProfileEditor>[0]> = {}) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onDelete = vi.fn();
  render(
    <ProfileEditor
      profile={WORKSTATION}
      others={[WORKSTATION]}
      machineNames={["This machine", "forge"]}
      onSave={onSave}
      onDelete={onDelete}
      {...props}
    />,
  );
  return { onSave, onDelete, user: userEvent.setup() };
}

describe("ProfileEditor", () => {
  it("shows the profile, who uses it and the command each agent installs with", () => {
    setup();
    expect(screen.getByRole("heading", { name: "Workstation" })).toBeInTheDocument();
    expect(screen.getByText("Used by This machine and forge")).toBeInTheDocument();
    const claude = screen.getByRole("row", { name: /Claude Code/ });
    expect(within(claude).getByText("curl -fsSL https://claude.ai/install.sh | bash")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save profile" })).not.toBeInTheDocument();
  });

  it("pins an agent, marks the change and saves it", async () => {
    const { onSave, user } = setup();
    await user.click(screen.getByRole("combobox", { name: "Claude Code version rule" }));
    await user.click(screen.getByRole("option", { name: "Pinned" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Pin Claude Code to a version such as 2.1.40");
    expect(screen.getByRole("button", { name: "Save profile" })).toBeDisabled();

    await user.type(screen.getByLabelText("Claude Code pinned version"), "2.1.40");
    expect(screen.getByText("changed")).toBeInTheDocument();
    expect(screen.getByText(/1 unsaved change\. Saving changes what This machine and forge should have/)).toBeInTheDocument();
    expect(screen.getByText(/turns off its auto-updater/)).toBeInTheDocument();
    expect(screen.getByText("curl -fsSL https://claude.ai/install.sh | bash -s 2.1.40")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(onSave).toHaveBeenCalledWith({
      ...WORKSTATION,
      agents: [{ agentId: "claude", rule: { kind: "pinned", version: "2.1.40" } }],
    });
  });

  it("marks an agent without a recipe as a manual install", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Add agent" }));
    await user.click(screen.getByRole("menuitem", { name: "Codex" }));
    expect(within(screen.getByRole("row", { name: /Codex/ })).getByText("Manual: npm install -g @openai/codex")).toBeInTheDocument();
  });

  it("adds and removes agents, and discards the draft", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Add agent" }));
    await user.click(screen.getByRole("menuitem", { name: "OpenCode" }));
    expect(screen.getByRole("row", { name: /OpenCode/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove Claude Code" }));
    expect(screen.queryByRole("row", { name: /Claude Code/ })).not.toBeInTheDocument();
    expect(screen.getByText(/2 unsaved changes/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByRole("row", { name: /Claude Code/ })).toBeInTheDocument();
    expect(screen.queryByRole("row", { name: /OpenCode/ })).not.toBeInTheDocument();
  });

  it("refuses a name another profile has", async () => {
    const { user } = setup({ others: [WORKSTATION, { ...WORKSTATION, id: "p2", name: "Runner" }] });
    const name = screen.getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "runner");
    expect(screen.getByRole("alert")).toHaveTextContent("Another profile is already called runner");
  });

  it("offers to delete the profile", async () => {
    const { onDelete, user } = setup();
    await user.click(screen.getByRole("button", { name: "More actions for Workstation" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete profile" }));
    expect(onDelete).toHaveBeenCalled();
  });
});
