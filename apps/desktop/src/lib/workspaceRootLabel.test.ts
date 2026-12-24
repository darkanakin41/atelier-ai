import { describe, expect, it, vi } from "vitest";

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: { getState: () => ({ workspaces: [{ id: "ws-1", name: "Billing", folder: "/src/billing-api" }] }) },
}));

import { workspaceRootLabel } from "./workspaceRootLabel";

describe("workspaceRootLabel", () => {
  it.each([
    ["ws-1", "/src/billing-api", "Billing"],
    ["ws-1", "/src/billing-web", "Billing · billing-web"],
    ["deleted", "/src/billing-api", "billing-api"],
  ])("names %s at %s as %s", (workspaceId, root, label) => {
    expect(workspaceRootLabel(workspaceId, root)).toBe(label);
  });
});
