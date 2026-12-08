import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { MachineProfilesView } from "./MachineProfilesView";
import { useMachineProfiles } from "@/store/machineProfiles";
import type { MachineProfile } from "@/lib/machineProfiles";
import { emptyConnector } from "@/lib/connectors";

const WORKSTATION: MachineProfile = { id: "p1", name: "Workstation", description: "", agents: [], connectors: [] };
const RUNNER: MachineProfile = {
  id: "p2",
  name: "Runner",
  description: "",
  agents: [{ agentId: "claude", rule: { kind: "stable" } }],
  connectors: [],
};
const MACHINES = [
  { key: "local", name: "This machine" },
  { key: "forge", name: "forge" },
];

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  vi.clearAllMocks();
  useMachineProfiles.setState({
    profiles: [WORKSTATION, RUNNER],
    assignments: { local: "p1", forge: "p1" },
    autoUpdater: {},
    connectors: [],
  });
});

describe("MachineProfilesView", () => {
  it("lists the profiles with their machines and moves between them with the arrow keys", async () => {
    const user = userEvent.setup();
    render(<MachineProfilesView machines={MACHINES} />);
    const list = screen.getByRole("listbox", { name: "Profiles" });
    expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual([
      expect.stringContaining("2 machines"),
      expect.stringContaining("0 machines"),
    ]);
    expect(screen.getByRole("heading", { name: "Workstation" })).toBeInTheDocument();

    within(list).getByRole("option", { selected: true }).focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("heading", { name: "Runner" })).toBeInTheDocument();
    expect(within(list).getByRole("option", { selected: true })).toHaveFocus();
  });

  it("saves the edited profile and confirms it", async () => {
    const user = userEvent.setup();
    render(<MachineProfilesView machines={MACHINES} />);
    await user.type(screen.getByLabelText("Description"), "Daily driver");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(useMachineProfiles.getState().profiles[0].description).toBe("Daily driver"));
    expect(toast.success).toHaveBeenCalledWith("Profile saved");
  });

  it("deletes a profile after a confirm that names the machines losing it", async () => {
    const user = userEvent.setup();
    render(<MachineProfilesView machines={MACHINES} />);
    await user.click(screen.getByRole("button", { name: "More actions for Workstation" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete profile" }));

    const dialog = screen.getByRole("alertdialog", { name: "Delete Workstation?" });
    expect(dialog).toHaveTextContent("This machine and forge lose their profile. Nothing is uninstalled.");
    await user.click(within(dialog).getByRole("button", { name: "Delete profile" }));

    await waitFor(() => expect(useMachineProfiles.getState().profiles).toEqual([RUNNER]));
    expect(useMachineProfiles.getState().assignments).toEqual({});
    expect(screen.getByRole("heading", { name: "Runner" })).toBeInTheDocument();
  });

  it("offers to create the first profile", async () => {
    useMachineProfiles.setState({ profiles: [], assignments: {} });
    const user = userEvent.setup();
    render(<MachineProfilesView machines={MACHINES} />);
    expect(screen.queryByRole("listbox", { name: "Profiles" })).not.toBeInTheDocument();
    const [, emptyStateAction] = screen.getAllByRole("button", { name: "New profile" });
    await user.click(emptyStateAction);
    expect(await screen.findByRole("heading", { name: "New profile" })).toBeInTheDocument();
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("New profile");
  });

  it("saves a new connector to the catalog, then stores its secret for it", async () => {
    let catalogWhenStored: unknown;
    invoke.mockImplementation(async () => {
      catalogWhenStored = useMachineProfiles.getState().connectors;
    });
    const user = userEvent.setup();
    render(<MachineProfilesView machines={MACHINES} />);
    await user.click(screen.getByRole("button", { name: "Add from catalog" }));
    await user.click(screen.getByRole("menuitem", { name: "New connector…" }));
    const dialog = screen.getByRole("dialog", { name: "New connector" });
    await user.type(within(dialog).getByLabelText("Name"), "linear");
    await user.type(within(dialog).getByLabelText("Command"), "npx");
    await user.click(within(dialog).getByRole("combobox", { name: "Auth" }));
    await user.click(screen.getByRole("option", { name: "Secrets" }));
    await user.type(within(dialog).getByLabelText("Variable name"), "LINEAR_KEY");
    await user.type(within(dialog).getByLabelText("Value of LINEAR_KEY"), "lin_secret");
    await user.click(within(dialog).getByRole("button", { name: "Add connector" }));

    const linear = { ...emptyConnector(), name: "linear", command: "npx", envVars: ["LINEAR_KEY"], auth: "secret" };
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("set_connector_secret", { connector: linear, key: "LINEAR_KEY", value: "lin_secret" }),
    );
    expect(useMachineProfiles.getState().connectors).toEqual([linear]);
    expect(catalogWhenStored).toEqual([linear]);
  });
});
