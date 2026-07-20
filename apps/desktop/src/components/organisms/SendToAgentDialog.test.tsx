import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Ticket } from "@atelier/shared";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const mockOpen = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mockOpen }));

const mockStore = vi.hoisted(() => ({
  state: {
    workspaces: [] as Array<{ id: string; type: string; name: string; remoteHost?: string }>,
    sendTicketToAgent: vi.fn(),
  },
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockStore.state) => unknown) => sel(mockStore.state),
    { getState: () => mockStore.state },
  ),
}));

import { SendToAgentDialog } from "./SendToAgentDialog";
import { useAgentAvailability } from "@/store/agentAvailability";

const ticket: Ticket = {
  id: "1/2",
  key: "g#2",
  title: "A ticket",
  description: "desc",
  status: "opened",
  url: "https://x/2",
  assignee: null,
  labels: [],
  parent: undefined,
  children: [],
  comments: [],
};

beforeEach(() => {
  mockOpen.mockReset();
  mockStore.state.sendTicketToAgent.mockReset().mockResolvedValue(undefined);
  mockStore.state.workspaces = [
    { id: "wb1", type: "workbench", name: "Local A" },
    { id: "wb2", type: "workbench", name: "Local B" },
    { id: "remote", type: "workbench", name: "Remote X", remoteHost: "ssh-host" },
    { id: "board1", type: "board", name: "A board" },
  ];
  useAgentAvailability.setState({ availability: {}, checked: false });
});

function renderDialog() {
  return render(
    <SendToAgentDialog ticket={ticket} connectionId="conn1" provider="gitlab" open onOpenChange={() => {}} />,
  );
}

describe("SendToAgentDialog", () => {
  it("shows the ticket key + title in the header", () => {
    renderDialog();
    expect(screen.getByText(/g#2/)).toBeInTheDocument();
    expect(screen.getByText(/A ticket/)).toBeInTheDocument();
  });

  it("lists local workbenches as selectable targets, excludes non-workbench types", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("combobox"));
    expect(screen.getByRole("option", { name: "Local A" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Local B" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "A board" })).not.toBeInTheDocument();
  });

  it("shows remote workbenches as disabled with an explanatory title", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("combobox"));
    const remoteOption = screen.getByRole("option", { name: "Remote X" });
    expect(remoteOption).toBeInTheDocument();
    expect(remoteOption).toHaveAttribute("aria-disabled", "true");
    expect(remoteOption).toHaveAttribute("title", "Send-to-agent isn't supported for remote workbenches yet");
  });

  it("clicking a disabled remote workbench does not select it", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("combobox"));
    const remoteOption = screen.getByRole("option", { name: "Remote X" });
    await user.click(remoteOption);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /send/i }));
    expect(mockStore.state.sendTicketToAgent).not.toHaveBeenCalled();
  });

  it("Send is disabled until a target is chosen", () => {
    renderDialog();
    expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
  });

  it("choosing an existing workbench and clicking Send calls sendTicketToAgent", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <SendToAgentDialog ticket={ticket} connectionId="conn1" provider="gitlab" open onOpenChange={onOpenChange} />,
    );
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Local B" }));
    await user.click(screen.getByRole("button", { name: /send/i }));
    expect(mockStore.state.sendTicketToAgent).toHaveBeenCalledWith({
      ticket,
      target: { kind: "existing", workspaceId: "wb2" },
      connectionId: "conn1",
      provider: "gitlab",
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("New workbench flow: filling name + folder + Send calls with kind:new", async () => {
    const user = userEvent.setup();
    mockOpen.mockResolvedValue("C:/work/new");
    renderDialog();
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: /new workbench/i }));

    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: "Fresh" } });
    fireEvent.click(screen.getByRole("button", { name: /pick folder/i }));
    // wait for the async folder pick to resolve
    await screen.findByText("C:/work/new");

    await user.click(screen.getByRole("button", { name: /send/i }));
    expect(mockStore.state.sendTicketToAgent).toHaveBeenCalledWith({
      ticket,
      target: { kind: "new", name: "Fresh", folder: "C:/work/new", agentId: "claude" },
      connectionId: "conn1",
      provider: "gitlab",
    });
  });

  it("New workbench: Send disabled until name and folder are set", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: /new workbench/i }));
    expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: "Fresh" } });
    expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
  });

  it("grays out an agent whose binary isn't installed in the new-workbench agent picker", async () => {
    useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: /new workbench/i }));

    const agentSelect = screen.getAllByRole("combobox")[1];
    await user.click(agentSelect);
    const opencodeOption = await screen.findByRole("option", { name: /OpenCode \(not installed\)/i });
    expect(opencodeOption).toHaveAttribute("aria-disabled", "true");
  });

  it("clicking a grayed-out agent option does not change the selected agent", async () => {
    useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
    mockOpen.mockResolvedValue("C:/work/new");
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: /new workbench/i }));

    const agentSelect = screen.getAllByRole("combobox")[1];
    await user.click(agentSelect);
    const opencodeOption = await screen.findByRole("option", { name: /OpenCode \(not installed\)/i });
    await user.click(opencodeOption);
    // Radix leaves a disabled item's popover open (no selection made) — close it explicitly.
    await user.keyboard("{Escape}");

    fireEvent.change(screen.getByLabelText(/name/i), { target: { value: "Fresh" } });
    fireEvent.click(screen.getByRole("button", { name: /pick folder/i }));
    await screen.findByText("C:/work/new");
    await user.click(screen.getByRole("button", { name: /send/i }));
    expect(mockStore.state.sendTicketToAgent).toHaveBeenCalledWith({
      ticket,
      target: { kind: "new", name: "Fresh", folder: "C:/work/new", agentId: "claude" },
      connectionId: "conn1",
      provider: "gitlab",
    });
  });

  it("New workbench: Send disabled with a folder but no name", async () => {
    const user = userEvent.setup();
    mockOpen.mockResolvedValue("C:/work/new");
    renderDialog();
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: /new workbench/i }));
    fireEvent.click(screen.getByRole("button", { name: /pick folder/i }));
    await screen.findByText("C:/work/new");
    expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
  });
});
