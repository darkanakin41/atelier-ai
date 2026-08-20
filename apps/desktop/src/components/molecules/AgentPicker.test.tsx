import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ContextMenu, ContextMenuTrigger, ContextMenuContent } from "@/components/ui/context-menu";
import { Select, SelectContent, SelectTrigger, SelectValue } from "@/components/ui/select";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

import { AgentPicker } from "./AgentPicker";
import { useAgentAvailability } from "@/store/agentAvailability";
import type { AgentId } from "@/lib/agents";

beforeEach(() => {
  useAgentAvailability.setState({ availability: {}, checked: false });
});

function renderSelectVariant(onValueChange: (id: AgentId) => void, selectedId: AgentId = "claude") {
  render(
    <Select value={selectedId} onValueChange={(v) => onValueChange(v as AgentId)}>
      <SelectTrigger>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <AgentPicker selectedId={selectedId} />
      </SelectContent>
    </Select>,
  );
}

function renderMenuVariant(onSelect: (id: AgentId) => void, selectedId: AgentId = "claude") {
  render(
    <ContextMenu>
      <ContextMenuTrigger data-testid="trigger">right-click me</ContextMenuTrigger>
      <ContextMenuContent>
        <AgentPicker variant="menu" selectedId={selectedId} onSelect={onSelect} />
      </ContextMenuContent>
    </ContextMenu>,
  );
  fireEvent.contextMenu(screen.getByTestId("trigger"));
}

describe("AgentPicker", () => {
  describe("select variant (default)", () => {
    it("lists every AGENTS entry as a selectable option", async () => {
      const user = userEvent.setup();
      renderSelectVariant(vi.fn());
      await user.click(screen.getByRole("combobox"));

      expect(await screen.findAllByRole("option")).toHaveLength(4);
      expect(screen.getByText("OpenCode")).toBeInTheDocument();
      expect(screen.getByText("Codex")).toBeInTheDocument();
      expect(screen.getByText("Pi Coding Agent")).toBeInTheDocument();
    });

    it("grays out an agent whose binary isn't installed", async () => {
      useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
      const user = userEvent.setup();
      renderSelectVariant(vi.fn());
      await user.click(screen.getByRole("combobox"));

      const opencodeItem = await screen.findByText("OpenCode (not installed)");
      expect(opencodeItem.closest("[role='option']")).toHaveAttribute("data-disabled");
    });

    it("reports the clicked agent id via the parent Select's onValueChange", async () => {
      const onValueChange = vi.fn();
      const user = userEvent.setup();
      renderSelectVariant(onValueChange);
      await user.click(screen.getByRole("combobox"));
      await user.click(await screen.findByText("OpenCode"));

      expect(onValueChange).toHaveBeenCalledWith("opencode");
    });
  });

  describe("menu variant", () => {
    it("lists every AGENTS entry as a selectable option", async () => {
      renderMenuVariant(vi.fn());
      expect(await screen.findByText("Claude Code")).toBeInTheDocument();
      expect(screen.getByText("OpenCode")).toBeInTheDocument();
    });

    it("shows a Check icon next to the selected agent only", async () => {
      renderMenuVariant(vi.fn(), "opencode");
      const opencodeItem = (await screen.findByText("OpenCode")).closest("[role='menuitem']");
      const claudeItem = screen.getByText("Claude Code").closest("[role='menuitem']");

      expect(opencodeItem?.querySelector("svg")).toBeInTheDocument();
      expect(claudeItem?.querySelector("svg")).not.toBeInTheDocument();
    });

    it("grays out an agent whose binary isn't installed", async () => {
      useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
      renderMenuVariant(vi.fn());

      const opencodeItem = await screen.findByText("OpenCode (not installed)");
      expect(opencodeItem.closest("[role='menuitem']")).toHaveAttribute("aria-disabled", "true");
    });

    it("calls onSelect when clicking an available agent", async () => {
      const onSelect = vi.fn();
      renderMenuVariant(onSelect);
      fireEvent.click(await screen.findByText("OpenCode"));

      expect(onSelect).toHaveBeenCalledWith("opencode");
    });

    it("does not call onSelect when clicking a disabled agent", async () => {
      useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
      const onSelect = vi.fn();
      renderMenuVariant(onSelect);

      fireEvent.click(await screen.findByText("OpenCode (not installed)"));
      expect(onSelect).not.toHaveBeenCalled();
    });
  });

  describe("grid variant", () => {
    function renderGridVariant(onSelect: (id: AgentId) => void, selectedId: AgentId = "claude") {
      render(<AgentPicker variant="grid" selectedId={selectedId} onSelect={onSelect} />);
    }

    it("lists every AGENTS entry as a button", () => {
      renderGridVariant(vi.fn());
      expect(screen.getByRole("button", { name: "Claude Code" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "OpenCode" })).toBeInTheDocument();
    });

    it("disables an agent whose binary isn't installed", () => {
      useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
      renderGridVariant(vi.fn());

      expect(screen.getByRole("button", { name: /OpenCode \(not installed\)/i })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Claude Code" })).not.toBeDisabled();
    });

    it("calls onSelect when clicking an available agent", async () => {
      const onSelect = vi.fn();
      renderGridVariant(onSelect);
      fireEvent.click(screen.getByRole("button", { name: "OpenCode" }));

      expect(onSelect).toHaveBeenCalledWith("opencode");
    });

    it("does not call onSelect when clicking a disabled agent", () => {
      useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
      const onSelect = vi.fn();
      renderGridVariant(onSelect);

      fireEvent.click(screen.getByRole("button", { name: /OpenCode \(not installed\)/i }));
      expect(onSelect).not.toHaveBeenCalled();
    });
  });
});
