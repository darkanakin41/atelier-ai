import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const openUrl = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));

import { MachineDriftCard } from "./MachineDriftCard";
import type { DriftItem } from "@/lib/profileDrift";

const ITEMS: DriftItem[] = [
  { kind: "version", agentId: "claude", rule: { kind: "pinned", version: "2.1.40" }, installed: "2.1.31", manual: false },
  { kind: "missing", agentId: "opencode", rule: { kind: "latest" }, manual: true },
  { kind: "extra", agentId: "codex", version: "0.46.0" },
];

function setup(props: Partial<Parameters<typeof MachineDriftCard>[0]> = {}) {
  const handlers = { onSyncItem: vi.fn(), onAddToProfile: vi.fn(), onRecheck: vi.fn() };
  render(
    <MachineDriftCard
      machineName="forge"
      profileName="Workstation"
      status="ready"
      items={ITEMS}
      syncBusy={false}
      {...handlers}
      {...props}
    />,
  );
  return { ...handlers, user: userEvent.setup() };
}

describe("MachineDriftCard", () => {
  it("lists each difference with the action that fixes it", async () => {
    const { onSyncItem, onAddToProfile, user } = setup();
    expect(screen.getByRole("region", { name: /Differences from Workstation/ })).toHaveTextContent("3");
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("2.1.31 → 2.1.40");

    await user.click(within(rows[0]).getByRole("button", { name: "Sync Claude Code" }));
    expect(onSyncItem).toHaveBeenCalledWith(ITEMS[0]);

    await user.click(within(rows[1]).getByRole("button", { name: "Install guide" }));
    expect(openUrl).toHaveBeenCalledWith("https://opencode.ai/docs");

    await user.click(within(rows[2]).getByRole("button", { name: "Add to profile" }));
    expect(onAddToProfile).toHaveBeenCalledWith(ITEMS[2]);
    expect(screen.getByText(/Sync installs or updates the 1 item Atelier can fix/)).toBeInTheDocument();
  });

  it("disables per-item sync while a sync runs", () => {
    setup({ syncBusy: true });
    expect(screen.getByRole("button", { name: "Sync Claude Code" })).toBeDisabled();
  });

  it("says when the machine matches, is being checked, or could not be checked", () => {
    const { rerender } = render(
      <MachineDriftCard machineName="forge" profileName="Workstation" status="ready" items={[]} syncBusy={false} onSyncItem={vi.fn()} onAddToProfile={vi.fn()} onRecheck={vi.fn()} />,
    );
    expect(screen.getByText("forge matches Workstation.")).toBeInTheDocument();
    rerender(
      <MachineDriftCard machineName="forge" profileName="Workstation" status="loading" items={[]} syncBusy={false} onSyncItem={vi.fn()} onAddToProfile={vi.fn()} onRecheck={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: "Checking…" })).toBeDisabled();
    rerender(
      <MachineDriftCard machineName="forge" profileName="Workstation" status="error" items={[]} syncBusy={false} onSyncItem={vi.fn()} onAddToProfile={vi.fn()} onRecheck={vi.fn()} />,
    );
    expect(screen.getByText(/Couldn't check forge/)).toBeInTheDocument();
  });

  it("invites picking a profile when the machine has none", () => {
    setup({ profileName: undefined });
    expect(screen.getByText(/forge has no profile/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check again" })).not.toBeInTheDocument();
  });

  it("says nothing here can be fixed by Atelier when only manual items remain", () => {
    setup({ items: [ITEMS[1]] });
    expect(screen.getByText(/Atelier can't fix these here/)).toBeInTheDocument();
  });
});
