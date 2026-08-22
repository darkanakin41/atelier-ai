import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { resolveActiveAccountLabel, useActiveAccountLabel } from "./useActiveAccountLabel";
import type { AccountMeta } from "@/lib/claudeAccounts";

const listLocalAccounts = vi.fn();
const listRemoteAccounts = vi.fn();

vi.mock("@/lib/claudeAccounts", () => ({
  listLocalAccounts: (...args: unknown[]) => listLocalAccounts(...args),
  listRemoteAccounts: (...args: unknown[]) => listRemoteAccounts(...args),
}));

function makeAccount(overrides: Partial<AccountMeta> = {}): AccountMeta {
  return {
    id: "acc-1",
    label: "Work",
    email: null,
    organizationName: null,
    displayName: null,
    createdAt: "2024-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("resolveActiveAccountLabel", () => {
  it("returns undefined when no accountId is given", () => {
    expect(resolveActiveAccountLabel([makeAccount()], undefined)).toBeUndefined();
  });

  it("returns undefined when the accountId isn't in the list", () => {
    expect(resolveActiveAccountLabel([makeAccount({ id: "acc-1" })], "acc-2")).toBeUndefined();
  });

  it("returns the matching account's label", () => {
    expect(resolveActiveAccountLabel([makeAccount({ id: "acc-1", label: "Work" })], "acc-1")).toBe("Work");
  });
});

describe("useActiveAccountLabel", () => {
  it("fetches local accounts when remoteHost is undefined", async () => {
    listLocalAccounts.mockResolvedValue([makeAccount({ id: "acc-1", label: "Work" })]);
    const { result } = renderHook(() => useActiveAccountLabel(undefined, "acc-1"));
    await waitFor(() => expect(result.current).toBe("Work"));
    expect(listLocalAccounts).toHaveBeenCalled();
    expect(listRemoteAccounts).not.toHaveBeenCalled();
  });

  it("fetches remote accounts for a given host", async () => {
    listRemoteAccounts.mockResolvedValue([makeAccount({ id: "acc-2", label: "Prod" })]);
    const { result } = renderHook(() => useActiveAccountLabel("prod-host", "acc-2"));
    await waitFor(() => expect(result.current).toBe("Prod"));
    expect(listRemoteAccounts).toHaveBeenCalledWith("prod-host");
  });

  it("returns undefined while loading or when accountId is missing", async () => {
    listLocalAccounts.mockResolvedValue([makeAccount({ id: "acc-1", label: "Work" })]);
    const { result } = renderHook(() => useActiveAccountLabel(undefined, undefined));
    await waitFor(() => expect(listLocalAccounts).toHaveBeenCalled());
    expect(result.current).toBeUndefined();
  });

  it("returns undefined rather than throwing when the account list fetch rejects", async () => {
    listLocalAccounts.mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useActiveAccountLabel(undefined, "acc-1"));
    await waitFor(() => expect(listLocalAccounts).toHaveBeenCalled());
    expect(result.current).toBeUndefined();
  });

  it("re-fetches when accountId changes, picking up an account activated after mount", async () => {
    listLocalAccounts.mockResolvedValue([]);
    const { result, rerender } = renderHook<string | undefined, { accountId: string | undefined }>(
      ({ accountId }) => useActiveAccountLabel(undefined, accountId),
      { initialProps: { accountId: undefined } },
    );
    await waitFor(() => expect(listLocalAccounts).toHaveBeenCalled());
    const callsBeforeRerender = listLocalAccounts.mock.calls.length;

    listLocalAccounts.mockResolvedValue([makeAccount({ id: "acc-2", label: "New" })]);
    rerender({ accountId: "acc-2" });
    await waitFor(() => expect(listLocalAccounts.mock.calls.length).toBeGreaterThan(callsBeforeRerender));
    await waitFor(() => expect(result.current).toBe("New"));
  });
});
