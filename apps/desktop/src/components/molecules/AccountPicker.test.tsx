import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const mockProfiles = vi.hoisted(() => ({ byHost: {} as Record<string, { id: string; label: string; configDir: string }[]> }));
vi.mock("@/store/claudeAccounts", () => ({
  useHostProfiles: (remoteHost?: string) => mockProfiles.byHost[remoteHost ?? "local"] ?? [],
}));

import { AccountPicker } from "./AccountPicker";

const WORK = { id: "p-1", label: "Work", configDir: "C:\\Users\\u\\.claude-work" };
const SOCIOS = { id: "p-2", label: "Socios", configDir: "/home/u/.claude-socios" };

beforeEach(() => {
  mockProfiles.byHost = { local: [WORK], prod: [SOCIOS] };
});

describe("AccountPicker", () => {
  it("renders nothing when the machine has no Claude accounts", () => {
    mockProfiles.byHost = {};
    const { container } = render(<AccountPicker onChange={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists this machine's accounts by default, with the config folder as a secondary line", async () => {
    const user = userEvent.setup();
    render(<AccountPicker onChange={vi.fn()} />);
    await user.click(screen.getByRole("combobox", { name: "Claude account" }));
    expect(await screen.findByRole("option", { name: `Work ${WORK.configDir}` })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Socios/ })).not.toBeInTheDocument();
  });

  it("lists the remote host's accounts for a remote workspace", async () => {
    const user = userEvent.setup();
    render(<AccountPicker remoteHost="prod" onChange={vi.fn()} />);
    await user.click(screen.getByRole("combobox"));
    expect(await screen.findByRole("option", { name: `Socios ${SOCIOS.configDir}` })).toBeInTheDocument();
  });

  it("shows the selected account", () => {
    render(<AccountPicker value="p-1" onChange={vi.fn()} />);
    expect(screen.getByRole("combobox")).toHaveTextContent("Work");
  });

  it("shows 'Host default' for no value, the explicit default, and a removed account", () => {
    const { rerender } = render(<AccountPicker onChange={vi.fn()} />);
    expect(screen.getByRole("combobox")).toHaveTextContent("Host default");
    rerender(<AccountPicker value="" onChange={vi.fn()} />);
    expect(screen.getByRole("combobox")).toHaveTextContent("Host default");
    rerender(<AccountPicker value="gone" onChange={vi.fn()} />);
    expect(screen.getByRole("combobox")).toHaveTextContent("Host default");
  });

  it("reports the picked account id", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<AccountPicker onChange={onChange} />);
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByText("Work"));
    expect(onChange).toHaveBeenCalledWith("p-1");
  });

  it("reports '' when the host default is picked", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<AccountPicker value="p-1" onChange={onChange} />);
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Host default" }));
    expect(onChange).toHaveBeenCalledWith("");
  });
});
